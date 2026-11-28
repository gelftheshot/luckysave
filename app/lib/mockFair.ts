/**
 * Demo-mode Fair Grants (NEXT_PUBLIC_PROGRAM_ID / NEXT_PUBLIC_POOL_ID
 * missing): a few grant draws kept in the browser and clearly labelled as
 * samples in the UI. They are built with the real algorithm (lib/verifyFair.ts),
 * so "Verify" turns green on them and the tamper test turns red, and the demo
 * crank follows the program's own steps (lib/fair.ts nextFairStep): the lock
 * offers only the grants the vault can pay (lockWinners), removals end at the
 * deadline, and closing follows fairCloseState. One draw closes a couple of
 * minutes after the page loads, so the live pick can be watched without devnet.
 */
import { sha256 } from "@noble/hashes/sha2";
import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import { config } from "./config";
import { DRAW_DELAY_SLOTS, LEADER_GAP_SLOTS, USDC_UNIT } from "./constants";
import {
  checkCriteria,
  checkFairName,
  entryProblem,
  FAIR_VIA_RELAYER,
  FAIR_VIA_SELF,
  fairCloseState,
  fairStage,
  findFairDrawPda,
  findFairVaultAta,
  lockWinners,
  MAX_FAIR_REMOVED,
  nextFairStep,
  randomDrawId,
  type FairDrawView,
} from "./fair";
import { toGrantSummary, type CrankReply, type GrantSummary } from "./fairView";
import { DEMO_RELAYER, DEMO_USER, demoSlot } from "./mock";
import { computeFairRandom, computeListHash, pickFairWinners } from "./verifyFair";

const enc = new TextEncoder();
const fakeKey = (seed: string) => new PublicKey(sha256(enc.encode(seed))).toBase58();
const fakeSig = (seed: string) => bs58.encode(new Uint8Array([...sha256(enc.encode(seed)), ...sha256(enc.encode(`${seed}!`))]));
const usd = (dollars: number) => BigInt(Math.round(dollars * 100)) * (USDC_UNIT / BigInt(100));
const ZERO = BigInt(0);
const DAY = 86_400;
/** Roughly how many slots devnet makes per second (one every ~420 ms). */
const SLOTS_PER_SEC = 2.4;
/** Recipients paid per demo crank step, like the server crank. */
const PAY_BATCH = 4;
const ZERO32 = () => new Uint8Array(32);

/** The demo organizer of the sample draws (not the visitor). */
export const DEMO_FAIR_ORGANIZER = fakeKey("luckysave-demo-fair-organizer");

type Entry = { draw: FairDrawView; vault: bigint };
type Store = { draws: Map<string, Entry>; startedAt: number };

let store: Store | null = null;

function applicants(label: string, count: number, firstVia = FAIR_VIA_SELF) {
  return Array.from({ length: count }, (_, i) => ({
    wallet: fakeKey(`luckysave-demo-fair-${label}-applicant-${i}`),
    via: i % 2 === 0 ? firstVia : firstVia === FAIR_VIA_SELF ? FAIR_VIA_RELAYER : FAIR_VIA_SELF,
  }));
}

function baseDraw(p: {
  label: string;
  organizer?: string;
  name: string;
  criteria: string;
  amount: bigint;
  wanted: number;
  createdAt: number;
  closesAt: number;
  entrants: FairDrawView["entrants"];
  removed?: string[];
}): FairDrawView {
  const organizer = p.organizer ?? DEMO_FAIR_ORGANIZER;
  const drawId = BigInt(`0x${Array.from(sha256(enc.encode(p.label)).slice(0, 7), (b) => b.toString(16).padStart(2, "0")).join("")}`);
  const address = findFairDrawPda(new PublicKey(organizer), drawId);
  const mint = new PublicKey(config.usdcMint);
  return {
    address: address.toBase58(),
    organizer,
    drawId,
    relayer: DEMO_RELAYER,
    mint: mint.toBase58(),
    vault: findFairVaultAta(address, mint).toBase58(),
    status: "open",
    amountPerWinner: p.amount,
    winnersWanted: p.wanted,
    closesAt: p.closesAt,
    createdAt: p.createdAt,
    committedAt: 0,
    revealedAt: 0,
    listHash: ZERO32(),
    targetSlot: ZERO,
    hashSlotA: ZERO,
    slotHashA: ZERO32(),
    hashSlotB: ZERO,
    slotHashB: ZERO32(),
    random: ZERO32(),
    rearms: 0,
    name: p.name,
    criteria: p.criteria,
    entrants: p.entrants,
    winners: [],
    paid: [],
    removed: p.removed ?? [],
  };
}

/**
 * commit_fair_draw: the list's fingerprint is fixed and the target slot set, before any random number exists,
 * and only the grants the vault can pay stay on offer.
 */
function commit(d: FairDrawView, at: number, slot: bigint, vault: bigint) {
  d.status = "committed";
  d.committedAt = at;
  d.winnersWanted = lockWinners(d, vault);
  d.listHash = computeListHash(d.entrants.map((e) => e.wallet));
  d.targetSlot = slot + BigInt(DRAW_DELAY_SLOTS);
}

/** reveal_fair_draw: blocks A and B (one slot after the target and after target + 8), then the picks. */
function reveal(d: FairDrawView, at: number) {
  d.status = "revealed";
  d.revealedAt = at;
  d.hashSlotA = d.targetSlot + BigInt(1);
  d.hashSlotB = d.targetSlot + BigInt(LEADER_GAP_SLOTS + 1);
  d.slotHashA = sha256(enc.encode(`demo-fair-slot-hash-a-${d.address}-${d.hashSlotA}`));
  d.slotHashB = sha256(enc.encode(`demo-fair-slot-hash-b-${d.address}-${d.hashSlotB}`));
  d.random = computeFairRandom(d.slotHashA, d.slotHashB, d.address, d.listHash);
  d.winners = pickFairWinners(d.random, d.entrants.length, d.winnersWanted).winners;
  d.paid = d.winners.map(() => false);
}

function slotAt(unixSecs: number, s: Store): bigint {
  const now = demoSlot();
  return now - BigInt(Math.max(0, Math.round((s.startedAt / 1000 - unixSecs) * SLOTS_PER_SEC)));
}

function seed(): Store {
  const startedAt = Date.now();
  const now = Math.floor(startedAt / 1000);
  const s: Store = { draws: new Map(), startedAt };
  const add = (draw: FairDrawView, vault: bigint) => s.draws.set(draw.address, { draw, vault });

  // 1. Finished: 3 study grants of $50 among 12 applicants, all paid (the "verify it" example).
  const study = baseDraw({
    label: "study-grants",
    name: "Study grants",
    criteria: "First-year students in a science or tech course. One application per person; duplicates are removed before the deadline.",
    amount: usd(50),
    wanted: 3,
    createdAt: now - 3 * DAY,
    closesAt: now - 2 * DAY,
    entrants: applicants("study", 12),
    removed: [fakeKey("luckysave-demo-fair-study-duplicate")],
  });
  commit(study, study.closesAt + 6, slotAt(study.closesAt + 6, s), usd(150));
  reveal(study, study.closesAt + 14);
  study.paid = study.winners.map(() => true);
  add(study, ZERO);

  // 2. Closes a couple of minutes after the page loads: watch the list lock and the recipients get picked.
  add(
    baseDraw({
      label: "garden-grants",
      name: "Garden starter grants",
      criteria: "Neighbours starting a shared vegetable garden on our street. Seeds and tools, $25 each.",
      amount: usd(25),
      wanted: 2,
      createdAt: now - 2 * 3600,
      closesAt: now + 150,
      entrants: applicants("garden", 7, FAIR_VIA_RELAYER),
    }),
    usd(50),
  );

  // 3. Open, only part-funded so far (2 of 4 grants): a sponsor can still add the rest before the deadline.
  add(
    baseDraw({
      label: "rent-help",
      name: "Emergency rent help",
      criteria: "Members of the tenants' association behind on this month's rent. The committee checks eligibility before the deadline.",
      amount: usd(100),
      wanted: 4,
      createdAt: now - 5 * 3600,
      closesAt: now + 6 * 3600,
      entrants: applicants("rent", 9),
    }),
    usd(250),
  );

  // 4. Allocation only: places, no money (school seats, housing units, turn order).
  add(
    baseDraw({
      label: "bootcamp-seats",
      name: "Coding bootcamp seats",
      criteria: "Ages 16 to 25, living in the city. Seats only: no money changes hands, the draw decides who gets one.",
      amount: ZERO,
      wanted: 5,
      createdAt: now - DAY,
      closesAt: now + 3 * DAY,
      entrants: applicants("bootcamp", 23, FAIR_VIA_RELAYER),
    }),
    ZERO,
  );
  return s;
}

function demoFairStore(): Store {
  if (!store) store = seed();
  return store;
}

/** A deep enough copy that SWR sees a new object after every change (byte arrays are never mutated in place). */
function copy(d: FairDrawView): FairDrawView {
  return { ...d, entrants: [...d.entrants], winners: [...d.winners], paid: [...d.paid], removed: [...d.removed] };
}

function entry(address: string): Entry {
  const e = demoFairStore().draws.get(address);
  if (!e) throw new Error("That grant draw doesn't exist.");
  return e;
}

const nowSecs = () => Math.floor(Date.now() / 1000);

// ---------- reads ----------

export async function demoFairDraws(): Promise<FairDrawView[]> {
  return [...demoFairStore().draws.values()].map((e) => copy(e.draw));
}

/** The list, as GET /api/fair/list would return it: open draws first (soonest deadline), then newest. */
export async function demoFairSummaries(): Promise<GrantSummary[]> {
  const now = nowSecs();
  const draws = await demoFairDraws();
  draws.sort((a, b) => {
    const openA = a.status === "open" ? 0 : 1;
    const openB = b.status === "open" ? 0 : 1;
    if (openA !== openB) return openA - openB;
    return openA === 0 ? a.closesAt - b.closesAt : b.createdAt - a.createdAt;
  });
  return draws.map((d) => toGrantSummary(d, now, DEMO_RELAYER));
}

export async function demoFairDraw(address: string): Promise<FairDrawView | null> {
  const e = demoFairStore().draws.get(address);
  return e ? copy(e.draw) : null;
}

export async function demoFairVault(address: string): Promise<bigint> {
  return demoFairStore().draws.get(address)?.vault ?? ZERO;
}

/** The sample draw that closes soon after the page loads (for tests and the demo). */
export function demoFairLiveAddress(): string {
  return [...demoFairStore().draws.values()].find((e) => e.draw.name === "Garden starter grants")!.draw.address;
}

// ---------- writes (each returns a fake signature) ----------

export async function demoFairApply(address: string, wallet: string, via: number): Promise<string> {
  const { draw } = entry(address);
  const problem = entryProblem(draw, wallet, nowSecs());
  if (problem) throw new Error(problem.message);
  draw.entrants = [...draw.entrants, { wallet, via }];
  return fakeSig(`apply-${address}-${wallet}`);
}

export async function demoFairCreate(p: {
  organizer: string;
  name: string;
  criteria: string;
  amountPerWinner: bigint;
  winnersWanted: number;
  closesAt: number;
  fund: bigint;
}): Promise<{ address: string; signature: string }> {
  const name = checkFairName(p.name);
  if (!name.ok) throw new Error(name.error);
  const criteria = checkCriteria(p.criteria);
  if (!criteria.ok) throw new Error(criteria.error);
  const now = nowSecs();
  const draw = baseDraw({
    label: `created-${randomDrawId()}`,
    organizer: p.organizer,
    name: name.value,
    criteria: criteria.value,
    amount: p.amountPerWinner,
    wanted: p.winnersWanted,
    createdAt: now,
    closesAt: p.closesAt,
    entrants: [],
  });
  demoFairStore().draws.set(draw.address, { draw, vault: p.fund });
  return { address: draw.address, signature: fakeSig(`create-${draw.address}`) };
}

export async function demoFairFund(address: string, amount: bigint): Promise<string> {
  const e = entry(address);
  if (e.draw.status !== "open") throw new Error("Funding closes when the applicant list is locked.");
  if (e.draw.amountPerWinner === ZERO) throw new Error("This draw hands out places, not money, so there is nothing to fund.");
  e.vault += amount;
  return fakeSig(`fund-${address}-${e.vault}`);
}

export async function demoFairRemove(address: string, wallet: string): Promise<string> {
  const { draw } = entry(address);
  if (draw.status !== "open" || nowSecs() >= draw.closesAt) throw new Error("Applicants can only be removed until the deadline.");
  if (!draw.entrants.some((e) => e.wallet === wallet)) throw new Error("That wallet isn't on the applicant list.");
  draw.entrants = draw.entrants.filter((e) => e.wallet !== wallet);
  // Like the program: the first MAX_FAIR_REMOVED removed wallets are remembered.
  if (draw.removed.length < MAX_FAIR_REMOVED) draw.removed = [...draw.removed, wallet];
  return fakeSig(`remove-${address}-${wallet}`);
}

export async function demoFairClose(address: string): Promise<string> {
  const e = entry(address);
  if (!fairCloseState(e.draw, nowSecs()).allowed) {
    throw new Error(
      "A draw can be closed once every recipient is paid, or 30 days after the pick, or after the deadline if nobody is on the list.",
    );
  }
  e.draw.status = "closed";
  e.vault = ZERO;
  return fakeSig(`close-${address}`);
}

/** One step of the demo crank, answered like POST /api/fair/crank. */
export async function demoFairCrank(address: string): Promise<CrankReply> {
  const e = demoFairStore().draws.get(address);
  if (!e) return { ok: false, error: "That grant draw doesn't exist.", code: "NOT_FOUND" };
  const { draw } = e;
  const now = nowSecs();
  const slot = demoSlot();
  const step = nextFairStep(draw, now, slot);
  const base = { ok: true, mock: true as const, stage: fairStage(draw, now) };
  switch (step.kind) {
    case "commit":
      commit(draw, now, slot, e.vault);
      return { ...base, action: "commit", stage: "picking", signature: fakeSig(`commit-${address}`), message: "The applicant list is locked." };
    case "reveal":
    case "rearm": {
      reveal(draw, now);
      const stage = draw.amountPerWinner > ZERO && draw.winners.length > 0 ? "paying" : "complete";
      return { ...base, action: "reveal", stage, signature: fakeSig(`reveal-${address}`), message: "The recipients are picked." };
    }
    case "pay": {
      const batch = step.winnerIndexes.slice(0, PAY_BATCH);
      batch.forEach((i) => {
        draw.paid[i] = true;
      });
      draw.paid = [...draw.paid];
      e.vault -= draw.amountPerWinner * BigInt(batch.length);
      const remaining = step.winnerIndexes.length - batch.length;
      return {
        ...base,
        action: "pay",
        stage: remaining > 0 ? "paying" : "complete",
        paid: batch,
        remaining,
        signature: fakeSig(`pay-${address}-${batch.join(",")}`),
        message: `Paid ${batch.length} recipient${batch.length === 1 ? "" : "s"}.`,
      };
    }
    default:
      return { ...base, action: "none", wait: step.wait, ...(step.wait === "waiting_for_blocks" ? { retryAfterSec: 2 } : {}) };
  }
}

/** The demo user, for the apply button in demo mode. */
export const DEMO_FAIR_APPLICANT = DEMO_USER;

/** Forget every change (tests). */
export function resetDemoFair(): void {
  store = null;
}

/**
 * Demo mode data (used when NEXT_PUBLIC_PROGRAM_ID / NEXT_PUBLIC_POOL_ID are
 * missing). Everything is generated in the browser and clearly labelled in the
 * UI. Draw records are produced with the real verification algorithm, so
 * "Verify this draw" works on them too.
 *
 * The demo has several prize circles (the featured one plus two samples, and
 * any the visitor creates) and follows the program's rules: the 1-dollar
 * minimum, fresh money that counts from the draw after next (except before the
 * first draw), the remainder rule on withdrawals and the 64-saver cap.
 */
import { PublicKey } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha2";
import bs58 from "bs58";
import { checkCircleName, drawWeight, isValidInterval, randomPoolId, totalDrawWeight } from "./circles";
import {
  DRAW_DELAY_SLOTS,
  LEADER_GAP_SLOTS,
  MAX_SAVERS,
  MIN_DEPOSIT,
  USDC_UNIT,
  VIA_DEPOSIT_BOX,
  VIA_WALLET,
} from "./constants";
import { findPoolPda } from "./pda";
import {
  drawRecordAddress,
  POOL_ADDRESS,
  POOL_ID,
  PROGRAM_ID,
  type ActivityItem,
  type DrawRecordView,
  type PoolView,
  type SaverView,
} from "./program";
import { computeRandom, computeTicket, walkSavers } from "./verifyDraw";

const enc = new TextEncoder();
const fakeKey = (seed: string) => new PublicKey(sha256(enc.encode(seed))).toBase58();
const fakeSig = (seed: string) => bs58.encode(new Uint8Array([...sha256(enc.encode(seed)), ...sha256(enc.encode(`${seed}!`))]));
const usd = (dollars: number) => BigInt(Math.round(dollars * 100)) * (USDC_UNIT / BigInt(100));
const ZERO = BigInt(0);

export const DEMO_USER = fakeKey("luckysave-demo-user");
/** The demo deployment's relayer: circles that use it accept Google sign-in savers. */
export const DEMO_RELAYER = fakeKey("luckysave-demo-relayer");
const OTHER_RELAYER = fakeKey("luckysave-demo-someone-elses-relayer");
const MINT = fakeKey("luckysave-demo-mint");
const WEEK = 7 * 86_400;
const BASE_SLOT = 312_400_000;
const SLOT_MS = 420;

type DemoCircle = { pool: PoolView; draws: DrawRecordView[]; activity: ActivityItem[]; weekly: boolean };

type DemoStore = {
  circles: Map<string, DemoCircle>;
  walletBalance: bigint;
  startedAt: number;
};

let store: DemoStore | null = null;
const listeners = new Set<() => void>();

/** The demo chain's current slot (advances in real time). */
export function demoSlot(): bigint {
  const s = demoStore();
  return BigInt(BASE_SLOT + Math.floor((Date.now() - s.startedAt) / SLOT_MS));
}

function nextSundayEvening(nowSec: number): number {
  const d = new Date(nowSec * 1000);
  const daysUntilSunday = (7 - d.getUTCDay()) % 7 || 7;
  const target = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + daysUntilSunday, 16, 0, 0);
  return Math.floor(target / 1000);
}

/**
 * A DrawRecord exactly as the program would write it, from two demo block
 * hashes: A just after the target slot and B just after target + 8.
 * `savers` holds draw weights.
 */
function makeDraw(
  pool: string,
  round: number,
  savers: { owner: string; balance: bigint }[],
  prize: bigint,
  drawnAt: number,
  targetSlot: bigint,
): DrawRecordView {
  const slotHashA = sha256(enc.encode(`demo-slot-hash-a-${pool}-${round}-${drawnAt}`));
  const slotHashB = sha256(enc.encode(`demo-slot-hash-b-${pool}-${round}-${drawnAt}`));
  const random = computeRandom(slotHashA, slotHashB, pool, round);
  const snapshotTotal = savers.reduce((a, s) => a + s.balance, ZERO);
  const ticket = computeTicket(random, snapshotTotal);
  const winnerIndex = walkSavers(savers, ticket).winnerIndex ?? 0;
  return {
    address: drawRecordAddress(round, new PublicKey(pool)).toBase58(),
    pool,
    round,
    targetSlot,
    hashSlotA: targetSlot + BigInt(1),
    slotHashA,
    hashSlotB: targetSlot + BigInt(LEADER_GAP_SLOTS + 1),
    slotHashB,
    random,
    snapshotTotal,
    ticket,
    winnerIndex,
    winner: savers[winnerIndex].owner,
    prize,
    drawnAt,
    savers,
  };
}

type CircleSpec = {
  poolId: bigint;
  name: string;
  creator: string;
  relayer: string;
  interval: number;
  nextDrawAt: number;
  /** Dollars per saver; the second number (optional) is how much of it is fresh. */
  balances: [number, number?][];
  /** Prizes of the draws already held, oldest first. */
  prizes: number[];
  prizePot: number;
  weekly?: boolean;
};

function makeCircle(spec: CircleSpec, now: number): DemoCircle {
  const address = (spec.poolId === POOL_ID ? POOL_ADDRESS : findPoolPda(PROGRAM_ID, spec.poolId)).toBase58();
  const savers: SaverView[] = spec.balances.map(([b], i) => ({
    owner: fakeKey(`demo-saver-${spec.poolId}-${i}`),
    balance: usd(b),
    totalWon: ZERO,
    fresh: ZERO,
    managed: i % 3 === 0,
  }));

  const draws = spec.prizes.map((dollars, i) => {
    const round = i + 1;
    const count = Math.max(1, savers.length - (spec.prizes.length - round));
    const snapshot = savers.slice(0, count).map((s, j) => ({ owner: s.owner, balance: (s.balance * BigInt(80 + i * 3 + j)) / BigInt(100) }));
    const targetSlot = BigInt(BASE_SLOT - (spec.prizes.length + 1 - round) * Math.round(spec.interval / 0.4));
    return makeDraw(address, round, snapshot, usd(dollars), spec.nextDrawAt - (spec.prizes.length - i) * spec.interval, targetSlot);
  });
  for (const d of draws) {
    const winner = savers.find((s) => s.owner === d.winner);
    if (winner) winner.totalWon += d.prize;
  }
  // Money added since the last draw is fresh (none before the first draw).
  if (draws.length > 0) {
    spec.balances.forEach(([, fresh], i) => {
      savers[i].fresh = fresh ? usd(fresh) : ZERO;
    });
  }

  const last = draws[draws.length - 1];
  const pool: PoolView = {
    address,
    poolId: spec.poolId,
    authority: spec.creator,
    relayer: spec.relayer,
    mint: MINT,
    vault: fakeKey(`luckysave-demo-vault-${spec.poolId}`),
    totalPrincipal: savers.reduce((a, s) => a + s.balance, ZERO),
    prizePot: usd(spec.prizePot),
    drawIntervalSecs: spec.interval,
    nextDrawAt: spec.nextDrawAt,
    status: "open",
    targetSlot: ZERO,
    snapshotTotal: ZERO,
    round: draws.length,
    lastWinner: last?.winner ?? PublicKey.default.toBase58(),
    lastPrize: last?.prize ?? ZERO,
    creator: spec.creator,
    name: spec.name,
    savers,
  };

  const activity: ActivityItem[] = savers.length
    ? [
        { kind: "deposit", owner: savers[savers.length - 1].owner, amount: usd(50), via: VIA_DEPOSIT_BOX, ago: 3_600 },
        { kind: "prize_funded", owner: spec.creator, amount: usd(6.2), ago: 7_200 },
        { kind: "withdraw", owner: savers[0].owner, amount: usd(20), by: savers[0].owner, ago: 20_000 },
      ].map((a, i) => ({ ...a, id: `demo-${spec.poolId}-${i}`, signature: fakeSig(`demo-activity-${spec.poolId}-${i}`), blockTime: now - a.ago }) as ActivityItem)
    : [];

  return { pool, draws, activity, weekly: spec.weekly ?? false };
}

function build(): DemoStore {
  const now = Math.floor(Date.now() / 1000);
  const specs: CircleSpec[] = [
    {
      poolId: POOL_ID,
      name: "LuckySave Global",
      creator: DEMO_RELAYER,
      relayer: DEMO_RELAYER,
      interval: WEEK,
      nextDrawAt: nextSundayEvening(now),
      balances: [[1250], [860.5], [2400], [125, 125], [3100], [75.25], [540], [980, 200], [410], [1820, 300], [260]],
      prizes: [12.1, 15.84, 19.02, 22.47, 27.9, 31.15],
      prizePot: 38.42,
      weekly: true,
    },
    {
      poolId: BigInt(7),
      name: "Family Circle",
      creator: fakeKey("demo-creator-amina"),
      relayer: DEMO_RELAYER,
      interval: 86_400,
      nextDrawAt: now + 5 * 3_600 + 12 * 60,
      balances: [[120], [75, 25], [40], [210], [15]],
      prizes: [1.9, 2.35],
      prizePot: 6.4,
    },
    {
      poolId: BigInt(42),
      name: "Nairobi Book Club",
      creator: fakeKey("demo-creator-juma"),
      relayer: OTHER_RELAYER,
      interval: WEEK,
      nextDrawAt: now + 3 * 86_400 + 2 * 3_600,
      balances: [[50], [35], [100]],
      prizes: [],
      prizePot: 12,
    },
  ];
  const circles = new Map<string, DemoCircle>();
  for (const spec of specs) {
    const circle = makeCircle(spec, now);
    // A sample whose id is the featured one (NEXT_PUBLIC_POOL_ID) is skipped.
    if (!circles.has(circle.pool.address)) circles.set(circle.pool.address, circle);
  }
  return { circles, walletBalance: ZERO, startedAt: Date.now() };
}

export function demoStore(): DemoStore {
  if (!store) store = build();
  return store;
}

function emit() {
  listeners.forEach((l) => l());
}

export function subscribeDemo(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function clonePool(p: PoolView): PoolView {
  return { ...p, savers: p.savers.map((s) => ({ ...s })) };
}

function circleAt(address: string): DemoCircle {
  const circle = demoStore().circles.get(address);
  if (!circle) throw new Error("This demo circle doesn't exist.");
  return circle;
}

/** Completes a demo draw once both of its blocks exist (past target + 8), like the program's `draw`. */
function settleDrawIfDue(circle: DemoCircle): boolean {
  const p = circle.pool;
  if (p.status !== "drawing" || demoSlot() <= p.targetSlot + BigInt(LEADER_GAP_SLOTS)) return false;
  const now = Math.floor(Date.now() / 1000);
  const round = p.round + 1;
  const snapshot = p.savers.map((x) => ({ owner: x.owner, balance: drawWeight(x, p.round) }));
  const record = makeDraw(p.address, round, snapshot, p.prizePot, now, p.targetSlot);
  const winner = p.savers[record.winnerIndex];
  winner.balance += record.prize;
  winner.totalWon += record.prize;
  p.totalPrincipal += record.prize;
  for (const s of p.savers) s.fresh = ZERO;
  p.lastWinner = winner.owner;
  p.lastPrize = record.prize;
  p.prizePot = circle.weekly ? usd(4.75) : ZERO; // the next round's interest starts accruing
  p.round = round;
  p.status = "open";
  p.nextDrawAt = circle.weekly ? nextSundayEvening(now) : now + p.drawIntervalSecs;
  circle.draws.push(record);
  circle.activity.unshift({
    id: `demo-draw-${p.address}-${round}`,
    signature: fakeSig(`demo-draw-${p.address}-${round}`),
    blockTime: record.drawnAt,
    kind: "draw_completed",
    round,
    winner: winner.owner,
    prize: record.prize,
  });
  return true;
}

function settleAll() {
  let changed = false;
  for (const circle of demoStore().circles.values()) changed = settleDrawIfDue(circle) || changed;
  if (changed) emit();
}

export async function demoCircles(): Promise<PoolView[]> {
  settleAll();
  return [...demoStore().circles.values()].map((c) => clonePool(c.pool));
}

/** The featured demo circle (always exists). */
export async function demoPool(): Promise<PoolView> {
  settleAll();
  return clonePool(circleAt(POOL_ADDRESS.toBase58()).pool);
}

/** Any demo circle by address; null when there is none. */
export async function demoPoolAt(address: string): Promise<PoolView | null> {
  settleAll();
  const circle = demoStore().circles.get(address);
  return circle ? clonePool(circle.pool) : null;
}

export async function demoDraws(address: string = POOL_ADDRESS.toBase58()): Promise<DrawRecordView[]> {
  settleAll();
  return [...(demoStore().circles.get(address)?.draws ?? [])].reverse();
}

export async function demoDraw(round: number, address: string = POOL_ADDRESS.toBase58()): Promise<DrawRecordView | null> {
  settleAll();
  return demoStore().circles.get(address)?.draws.find((d) => d.round === round) ?? null;
}

/** Demo validators for a demo draw's two blocks (each producer makes 4 blocks in a row, so these differ). */
export async function demoBlockProducers(draw: Pick<DrawRecordView, "hashSlotA" | "hashSlotB">): Promise<{ a: string; b: string }> {
  const leader = (slot: bigint) => fakeKey(`demo-validator-${slot / BigInt(4)}`);
  return { a: leader(draw.hashSlotA), b: leader(draw.hashSlotB) };
}

export async function demoActivity(address: string = POOL_ADDRESS.toBase58()): Promise<ActivityItem[]> {
  return [...(demoStore().circles.get(address)?.activity ?? [])];
}

/** The demo credits Google deposits straight away, so nothing ever waits in a demo deposit box. */
export async function demoDepositBox(): Promise<bigint> {
  return ZERO;
}

export async function demoWalletBalance(): Promise<bigint> {
  return demoStore().walletBalance;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

export async function demoFaucet(): Promise<bigint> {
  await pause(700);
  const s = demoStore();
  s.walletBalance += usd(10);
  emit();
  return usd(10);
}

function takeFromWallet(amount: bigint) {
  const s = demoStore();
  if (amount > s.walletBalance) throw new Error("You don't have enough test dollars. Tap “Get test dollars” first.");
  s.walletBalance -= amount;
}

export async function demoDeposit(address: string, owner: string, amount: bigint, via: number): Promise<string> {
  await pause(900);
  settleAll();
  const p = circleAt(address).pool;
  if (p.status === "drawing") throw new Error("Error Code: DrawInProgress");
  if (amount < MIN_DEPOSIT) throw new Error("Error Code: AmountTooSmall");
  const saver = p.savers.find((x) => x.owner === owner);
  if (!saver && p.savers.length >= MAX_SAVERS) throw new Error("Error Code: PoolFull");
  takeFromWallet(amount);
  // Before the first draw nothing is fresh; afterwards new money waits one draw.
  const fresh = p.round === 0 ? ZERO : amount;
  if (saver) {
    saver.balance += amount;
    saver.fresh += fresh;
    if (via === VIA_WALLET) saver.managed = false;
  } else {
    // Like the program: an entry nobody signed for (a Google saver's) is managed.
    p.savers.push({ owner, balance: amount, totalWon: ZERO, fresh, managed: via !== VIA_WALLET });
  }
  p.totalPrincipal += amount;
  const signature = fakeSig(`demo-deposit-${Date.now()}`);
  circleAt(address).activity.unshift({ id: signature, signature, blockTime: now(), kind: "deposit", owner, amount, via });
  emit();
  return signature;
}

export async function demoWithdraw(address: string, owner: string, amount: bigint | "all"): Promise<{ signature: string; amount: bigint }> {
  await pause(900);
  settleAll();
  const circle = circleAt(address);
  const p = circle.pool;
  if (p.status === "drawing") throw new Error("Error Code: DrawInProgress");
  const idx = p.savers.findIndex((x) => x.owner === owner);
  if (idx < 0) throw new Error("Error Code: SaverNotFound");
  const saver = p.savers[idx];
  const value = amount === "all" ? saver.balance : amount;
  if (value > saver.balance) throw new Error("Error Code: InsufficientBalance");
  const rest = saver.balance - value;
  if (rest > ZERO && rest < MIN_DEPOSIT) throw new Error("Error Code: RemainderTooSmall");
  saver.balance = rest;
  saver.fresh = saver.fresh > value ? saver.fresh - value : ZERO; // fresh money goes first
  p.totalPrincipal -= value;
  demoStore().walletBalance += value;
  if (rest === ZERO) {
    // swap_remove, like the program
    p.savers[idx] = p.savers[p.savers.length - 1];
    p.savers.pop();
  }
  const signature = fakeSig(`demo-withdraw-${Date.now()}`);
  circle.activity.unshift({ id: signature, signature, blockTime: now(), kind: "withdraw", owner, amount: value, by: owner });
  emit();
  return { signature, amount: value };
}

export async function demoFundPrize(address: string, funder: string, amount: bigint): Promise<string> {
  await pause(800);
  settleAll();
  const circle = circleAt(address);
  if (amount <= ZERO) throw new Error("Error Code: AmountTooSmall");
  takeFromWallet(amount);
  circle.pool.prizePot += amount;
  const signature = fakeSig(`demo-fund-${Date.now()}`);
  circle.activity.unshift({ id: signature, signature, blockTime: now(), kind: "prize_funded", owner: funder, amount });
  emit();
  return signature;
}

export type DemoStartResult = "started" | "postponed" | "drawing";

/**
 * Starts a demo draw now (any time, for the demo): freezes the weights and
 * targets a slot 8 ahead, so it completes about 7 seconds later, like devnet. Like the program, it postpones instead when
 * no money was held through the last draw. Tops up an empty prize pot.
 */
export async function demoStartDraw(address: string = POOL_ADDRESS.toBase58()): Promise<DemoStartResult> {
  settleAll();
  const p = circleAt(address).pool;
  if (p.status === "drawing") return "drawing";
  if (p.totalPrincipal === ZERO) throw new Error("Error Code: NoSavers");
  if (p.prizePot === ZERO) p.prizePot = usd(12.5);
  const total = totalDrawWeight(p);
  if (total === ZERO) {
    for (const s of p.savers) s.fresh = ZERO;
    p.nextDrawAt = now() + p.drawIntervalSecs;
    emit();
    return "postponed";
  }
  p.status = "drawing";
  p.snapshotTotal = total;
  p.targetSlot = demoSlot() + BigInt(DRAW_DELAY_SLOTS);
  emit();
  return "started";
}

/** Creates a demo circle the way `initialize_pool` (plus an optional `fund_prize`) would. */
export async function demoCreateCircle(p: {
  creator: string;
  name: string;
  intervalSecs: number;
  prize: bigint;
}): Promise<{ poolId: bigint; address: string; signature: string }> {
  await pause(1100);
  const name = checkCircleName(p.name);
  if (!name.ok) throw new Error("Error Code: InvalidName");
  if (!isValidInterval(p.intervalSecs)) throw new Error("Error Code: InvalidDrawInterval");
  takeFromWallet(p.prize);
  const s = demoStore();
  let poolId = randomPoolId();
  while (s.circles.has(findPoolPda(PROGRAM_ID, poolId).toBase58())) poolId = randomPoolId();
  const address = findPoolPda(PROGRAM_ID, poolId).toBase58();
  const signature = fakeSig(`demo-create-${poolId}`);
  const pool: PoolView = {
    address,
    poolId,
    authority: p.creator,
    relayer: DEMO_RELAYER,
    mint: MINT,
    vault: fakeKey(`luckysave-demo-vault-${poolId}`),
    totalPrincipal: ZERO,
    prizePot: p.prize,
    drawIntervalSecs: p.intervalSecs,
    nextDrawAt: now() + p.intervalSecs,
    status: "open",
    targetSlot: ZERO,
    snapshotTotal: ZERO,
    round: 0,
    lastWinner: PublicKey.default.toBase58(),
    lastPrize: ZERO,
    creator: p.creator,
    name: name.name,
    savers: [],
  };
  const activity: ActivityItem[] =
    p.prize > ZERO
      ? [{ id: signature, signature, blockTime: now(), kind: "prize_funded", owner: p.creator, amount: p.prize }]
      : [];
  s.circles.set(address, { pool, draws: [], activity, weekly: false });
  emit();
  return { poolId, address, signature };
}

/**
 * Demo mode data (used when NEXT_PUBLIC_PROGRAM_ID / NEXT_PUBLIC_POOL_ID are
 * missing). Everything is generated in the browser and clearly labelled in the
 * UI. Draw records are produced with the real verification algorithm, so
 * "Verify this draw" works on them too.
 */
import { PublicKey } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha2";
import bs58 from "bs58";
import { USDC_UNIT, VIA_CREDIT, VIA_WALLET } from "./constants";
import { drawRecordAddress, POOL_ADDRESS, type ActivityItem, type DrawRecordView, type PoolView } from "./program";
import { computeRandom, computeTicket, walkSavers } from "./verifyDraw";

const enc = new TextEncoder();
const fakeKey = (seed: string) => new PublicKey(sha256(enc.encode(seed))).toBase58();
const fakeSig = (seed: string) => bs58.encode(new Uint8Array([...sha256(enc.encode(seed)), ...sha256(enc.encode(`${seed}!`))]));
const usd = (dollars: number) => BigInt(Math.round(dollars * 100)) * (USDC_UNIT / BigInt(100));

export const DEMO_USER = fakeKey("luckysave-demo-user");
const DEMO_RELAYER = fakeKey("luckysave-demo-relayer");
const MINT = fakeKey("luckysave-demo-mint");
const WEEK = 7 * 86_400;
const BASE_SLOT = 312_400_000;
const SLOT_MS = 420;

type DemoStore = {
  pool: PoolView;
  draws: DrawRecordView[];
  activity: ActivityItem[];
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

function makeDraw(round: number, savers: { owner: string; balance: bigint }[], prize: bigint, drawnAt: number): DrawRecordView {
  const slotHash = sha256(enc.encode(`demo-slot-hash-${round}-${drawnAt}`));
  const random = computeRandom(slotHash, POOL_ADDRESS.toBase58(), round);
  const snapshotTotal = savers.reduce((a, s) => a + s.balance, BigInt(0));
  const ticket = computeTicket(random, snapshotTotal);
  const winnerIndex = walkSavers(savers, ticket).winnerIndex ?? 0;
  const targetSlot = BigInt(BASE_SLOT - (40 - round) * 1_440_000);
  return {
    address: drawRecordAddress(round).toBase58(),
    pool: POOL_ADDRESS.toBase58(),
    round,
    targetSlot,
    hashSlot: targetSlot + BigInt(1),
    slotHash,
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

function build(): DemoStore {
  const now = Math.floor(Date.now() / 1000);
  const nextDrawAt = nextSundayEvening(now);
  const balances = [1250, 860.5, 2400, 125, 3100, 75.25, 540, 980, 410, 1820, 260];
  const savers = balances.map((b, i) => ({ owner: fakeKey(`demo-saver-${i}`), balance: usd(b), totalWon: BigInt(0) }));

  const prizes = [12.1, 15.84, 19.02, 22.47, 27.9, 31.15].map(usd);
  const draws: DrawRecordView[] = prizes.map((prize, i) => {
    const round = i + 1;
    const snapshot = savers.slice(0, 5 + i).map((s, j) => ({ owner: s.owner, balance: (s.balance * BigInt(80 + i * 3 + j)) / BigInt(100) }));
    return makeDraw(round, snapshot, prize, nextDrawAt - (prizes.length - i) * WEEK);
  });
  for (const d of draws) {
    const winner = savers.find((s) => s.owner === d.winner);
    if (winner) winner.totalWon += d.prize;
  }

  const last = draws[draws.length - 1];
  const totalPrincipal = savers.reduce((a, s) => a + s.balance, BigInt(0));
  const pool: PoolView = {
    address: POOL_ADDRESS.toBase58(),
    poolId: BigInt(1),
    authority: DEMO_RELAYER,
    relayer: DEMO_RELAYER,
    mint: MINT,
    vault: fakeKey("luckysave-demo-vault"),
    totalPrincipal,
    prizePot: usd(38.42),
    drawIntervalSecs: WEEK,
    nextDrawAt,
    status: "open",
    targetSlot: BigInt(0),
    snapshotTotal: BigInt(0),
    round: draws.length,
    lastWinner: last.winner,
    lastPrize: last.prize,
    savers,
  };

  const activity: ActivityItem[] = [
    { kind: "deposit", owner: savers[4].owner, amount: usd(500), via: VIA_CREDIT, ago: 3_600 },
    { kind: "prize_funded", owner: DEMO_RELAYER, amount: usd(6.2), ago: 7_200 },
    { kind: "withdraw", owner: savers[2].owner, amount: usd(100), by: savers[2].owner, ago: 20_000 },
    { kind: "deposit", owner: savers[9].owner, amount: usd(250), via: VIA_WALLET, ago: 50_000 },
  ].map((a, i) => ({ ...a, id: `demo-${i}`, signature: fakeSig(`demo-activity-${i}`), blockTime: now - a.ago }) as ActivityItem);

  return { pool, draws, activity, walletBalance: BigInt(0), startedAt: Date.now() };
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

function settleDrawIfDue() {
  const s = demoStore();
  if (s.pool.status !== "drawing" || demoSlot() <= s.pool.targetSlot) return;
  const round = s.pool.round + 1;
  const snapshot = s.pool.savers.map((x) => ({ owner: x.owner, balance: x.balance }));
  const record = makeDraw(round, snapshot, s.pool.prizePot, Math.floor(Date.now() / 1000));
  record.targetSlot = s.pool.targetSlot;
  record.hashSlot = s.pool.targetSlot + BigInt(1);
  const winner = s.pool.savers[record.winnerIndex];
  winner.balance += record.prize;
  winner.totalWon += record.prize;
  s.pool.totalPrincipal += record.prize;
  s.pool.lastWinner = winner.owner;
  s.pool.lastPrize = record.prize;
  s.pool.prizePot = usd(4.75); // next week's interest starts accruing
  s.pool.round = round;
  s.pool.status = "open";
  s.pool.nextDrawAt = nextSundayEvening(Math.floor(Date.now() / 1000));
  s.draws.push(record);
  s.activity.unshift({
    id: `demo-draw-${round}`,
    signature: fakeSig(`demo-draw-${round}`),
    blockTime: record.drawnAt,
    kind: "draw_completed",
    round,
    winner: winner.owner,
    prize: record.prize,
  });
  emit();
}

export async function demoPool(): Promise<PoolView> {
  settleDrawIfDue();
  return clonePool(demoStore().pool);
}

export async function demoDraws(): Promise<DrawRecordView[]> {
  settleDrawIfDue();
  return [...demoStore().draws].reverse();
}

export async function demoDraw(round: number): Promise<DrawRecordView | null> {
  settleDrawIfDue();
  return demoStore().draws.find((d) => d.round === round) ?? null;
}

export async function demoActivity(): Promise<ActivityItem[]> {
  return [...demoStore().activity];
}

export async function demoWalletBalance(): Promise<bigint> {
  return demoStore().walletBalance;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function demoFaucet(): Promise<bigint> {
  await pause(700);
  const s = demoStore();
  s.walletBalance += usd(10);
  emit();
  return usd(10);
}

export async function demoDeposit(owner: string, amount: bigint, via: number): Promise<string> {
  await pause(900);
  const s = demoStore();
  if (s.pool.status === "drawing") throw new Error("Error Code: DrawInProgress");
  if (amount > s.walletBalance) throw new Error("You don't have enough test dollars. Tap “Get test dollars” first.");
  s.walletBalance -= amount;
  const saver = s.pool.savers.find((x) => x.owner === owner);
  if (saver) saver.balance += amount;
  else s.pool.savers.push({ owner, balance: amount, totalWon: BigInt(0) });
  s.pool.totalPrincipal += amount;
  const signature = fakeSig(`demo-deposit-${Date.now()}`);
  s.activity.unshift({ id: signature, signature, blockTime: Math.floor(Date.now() / 1000), kind: "deposit", owner, amount, via });
  emit();
  return signature;
}

export async function demoWithdraw(owner: string, amount: bigint | "all"): Promise<{ signature: string; amount: bigint }> {
  await pause(900);
  const s = demoStore();
  if (s.pool.status === "drawing") throw new Error("Error Code: DrawInProgress");
  const idx = s.pool.savers.findIndex((x) => x.owner === owner);
  if (idx < 0) throw new Error("Error Code: SaverNotFound");
  const saver = s.pool.savers[idx];
  const value = amount === "all" ? saver.balance : amount;
  if (value > saver.balance) throw new Error("Error Code: InsufficientBalance");
  saver.balance -= value;
  s.pool.totalPrincipal -= value;
  s.walletBalance += value;
  if (saver.balance === BigInt(0)) {
    // swap_remove, like the program
    s.pool.savers[idx] = s.pool.savers[s.pool.savers.length - 1];
    s.pool.savers.pop();
  }
  const signature = fakeSig(`demo-withdraw-${Date.now()}`);
  s.activity.unshift({ id: signature, signature, blockTime: Math.floor(Date.now() / 1000), kind: "withdraw", owner, amount: value, by: owner });
  emit();
  return { signature, amount: value };
}

/** Starts a demo draw now: freezes the pool and targets a slot ~3 seconds ahead. */
export async function demoStartDraw(): Promise<void> {
  const s = demoStore();
  if (s.pool.status === "drawing") return;
  if (s.pool.prizePot === BigInt(0)) s.pool.prizePot = usd(12.5);
  s.pool.status = "drawing";
  s.pool.snapshotTotal = s.pool.totalPrincipal;
  s.pool.targetSlot = demoSlot() + BigInt(8);
  emit();
}

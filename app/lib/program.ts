/**
 * LuckySave program client (Anchor 1.x TS client, @anchor-lang/core).
 * Shared by the browser and the API routes.
 *
 * lib/idl/luckysave.json is copied from ../target/idl by `npm run sync-idl`
 * (synced from the program build; it matched the spec-derived placeholder).
 * After changing the program, run `anchor build`, `npm run sync-idl` and
 * `npm run check-idl`: the tests build every instruction below against the
 * IDL and round-trip the Pool and DrawRecord layouts.
 */
import { AnchorProvider, BN, EventParser, Program, type AccountClient, type Idl } from "@anchor-lang/core";
import {
  Connection,
  PublicKey,
  SystemProgram,
  SYSVAR_SLOT_HASHES_PUBKEY,
  type Transaction,
  type TransactionInstruction,
  type VersionedTransaction,
} from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import idlJson from "./idl/luckysave.json";
import { config } from "./config";
import { REARM_AFTER_SLOTS } from "./constants";
import { findDrawRecordPda, findPoolPda, findReceiptPda } from "./pda";

export const PROGRAM_ID = new PublicKey(config.programId);
export const POOL_ID = config.poolId;
export const POOL_ADDRESS = findPoolPda(PROGRAM_ID, POOL_ID);
/** Mint from env; the pool account's own `mint` field wins once it is loaded. */
export const ENV_USDC_MINT = new PublicKey(config.usdcMint);

export const IDL: Idl = { ...(idlJson as unknown as Idl), address: PROGRAM_ID.toBase58() };
export const IDL_IS_PLACEHOLDER = String(
  (idlJson as { metadata?: { description?: string } }).metadata?.description ?? "",
).startsWith("PLACEHOLDER");

// ---------- program factory ----------

/** The provider's wallet interface (the root `Wallet` export is Node's keypair wallet class). */
export type AnchorWallet = ConstructorParameters<typeof AnchorProvider>[1];

const readOnlyWallet: AnchorWallet = {
  publicKey: PublicKey.default,
  signTransaction: async <T extends Transaction | VersionedTransaction>(): Promise<T> => {
    throw new Error("read-only provider cannot sign");
  },
  signAllTransactions: async <T extends Transaction | VersionedTransaction>(): Promise<T[]> => {
    throw new Error("read-only provider cannot sign");
  },
};

const readPrograms = new WeakMap<Connection, Program>();

/** A Program bound to a connection. Instruction building never needs a real signer. */
export function getProgram(connection: Connection, wallet: AnchorWallet = readOnlyWallet): Program {
  if (wallet === readOnlyWallet) {
    const cached = readPrograms.get(connection);
    if (cached) return cached;
  }
  const program = new Program(IDL, new AnchorProvider(connection, wallet, { commitment: "confirmed" }));
  if (wallet === readOnlyWallet) readPrograms.set(connection, program);
  return program;
}

// ---------- plain views of on-chain accounts ----------

export type PoolStatus = "open" | "drawing";

export type SaverView = { owner: string; balance: bigint; totalWon: bigint };

export type PoolView = {
  address: string;
  poolId: bigint;
  authority: string;
  relayer: string;
  mint: string;
  vault: string;
  totalPrincipal: bigint;
  prizePot: bigint;
  drawIntervalSecs: number;
  nextDrawAt: number;
  status: PoolStatus;
  targetSlot: bigint;
  snapshotTotal: bigint;
  round: number;
  lastWinner: string;
  lastPrize: bigint;
  savers: SaverView[];
};

export type DrawRecordView = {
  address: string;
  pool: string;
  round: number;
  targetSlot: bigint;
  hashSlot: bigint;
  slotHash: Uint8Array;
  random: Uint8Array;
  snapshotTotal: bigint;
  ticket: bigint;
  winnerIndex: number;
  winner: string;
  prize: bigint;
  drawnAt: number;
  savers: { owner: string; balance: bigint }[];
};

type Numeric = { toString(): string } | number | bigint;
type RawPool = {
  poolId: Numeric;
  authority: PublicKey;
  relayer: PublicKey;
  mint: PublicKey;
  vault: PublicKey;
  totalPrincipal: Numeric;
  prizePot: Numeric;
  drawIntervalSecs: Numeric;
  nextDrawAt: Numeric;
  status: Record<string, unknown>;
  targetSlot: Numeric;
  snapshotTotal: Numeric;
  round: Numeric;
  lastWinner: PublicKey;
  lastPrize: Numeric;
  savers: { owner: PublicKey; balance: Numeric; totalWon: Numeric }[];
};
type RawDrawRecord = {
  pool: PublicKey;
  round: Numeric;
  targetSlot: Numeric;
  hashSlot: Numeric;
  slotHash: number[] | Uint8Array;
  random: number[] | Uint8Array;
  snapshotTotal: Numeric;
  ticket: Numeric;
  winnerIndex: Numeric;
  winner: PublicKey;
  prize: Numeric;
  drawnAt: Numeric;
  savers: { owner: PublicKey; balance: Numeric }[];
};

const big = (v: Numeric) => BigInt(v.toString());
const num = (v: Numeric) => Number(v.toString());
const bn = (v: bigint) => new BN(v.toString());

function statusOf(raw: Record<string, unknown>): PoolStatus {
  const key = Object.keys(raw ?? {})[0]?.toLowerCase();
  return key === "drawing" ? "drawing" : "open";
}

export function toPoolView(address: PublicKey, raw: RawPool): PoolView {
  return {
    address: address.toBase58(),
    poolId: big(raw.poolId),
    authority: raw.authority.toBase58(),
    relayer: raw.relayer.toBase58(),
    mint: raw.mint.toBase58(),
    vault: raw.vault.toBase58(),
    totalPrincipal: big(raw.totalPrincipal),
    prizePot: big(raw.prizePot),
    drawIntervalSecs: num(raw.drawIntervalSecs),
    nextDrawAt: num(raw.nextDrawAt),
    status: statusOf(raw.status),
    targetSlot: big(raw.targetSlot),
    snapshotTotal: big(raw.snapshotTotal),
    round: num(raw.round),
    lastWinner: raw.lastWinner.toBase58(),
    lastPrize: big(raw.lastPrize),
    savers: raw.savers.map((s) => ({ owner: s.owner.toBase58(), balance: big(s.balance), totalWon: big(s.totalWon) })),
  };
}

export function toDrawRecordView(address: PublicKey, raw: RawDrawRecord): DrawRecordView {
  return {
    address: address.toBase58(),
    pool: raw.pool.toBase58(),
    round: num(raw.round),
    targetSlot: big(raw.targetSlot),
    hashSlot: big(raw.hashSlot),
    slotHash: Uint8Array.from(raw.slotHash),
    random: Uint8Array.from(raw.random),
    snapshotTotal: big(raw.snapshotTotal),
    ticket: big(raw.ticket),
    winnerIndex: num(raw.winnerIndex),
    winner: raw.winner.toBase58(),
    prize: big(raw.prize),
    drawnAt: num(raw.drawnAt),
    savers: raw.savers.map((s) => ({ owner: s.owner.toBase58(), balance: big(s.balance) })),
  };
}

// ---------- fetchers ----------

/** Untyped access to an account client (the IDL is loaded as a plain `Idl`). */
function accountClient(connection: Connection, name: "pool" | "drawRecord" | "creditReceipt"): AccountClient {
  return (getProgram(connection).account as unknown as Record<string, AccountClient>)[name];
}

export async function fetchPool(connection: Connection, address: PublicKey = POOL_ADDRESS): Promise<PoolView | null> {
  const raw = await accountClient(connection, "pool").fetchNullable(address);
  return raw ? toPoolView(address, raw as unknown as RawPool) : null;
}

export function drawRecordAddress(round: number, pool: PublicKey = POOL_ADDRESS): PublicKey {
  return findDrawRecordPda(PROGRAM_ID, pool, round);
}

export async function fetchDrawRecord(connection: Connection, round: number): Promise<DrawRecordView | null> {
  const address = drawRecordAddress(round);
  const raw = await accountClient(connection, "drawRecord").fetchNullable(address);
  return raw ? toDrawRecordView(address, raw as unknown as RawDrawRecord) : null;
}

/** Fetches the given rounds in one getMultipleAccounts call (missing rounds are skipped). */
export async function fetchDrawRecords(connection: Connection, rounds: number[]): Promise<DrawRecordView[]> {
  if (rounds.length === 0) return [];
  const addresses = rounds.map((r) => drawRecordAddress(r));
  const raws = await accountClient(connection, "drawRecord").fetchMultiple(addresses);
  return raws.flatMap((raw, i) => (raw ? [toDrawRecordView(addresses[i], raw as unknown as RawDrawRecord)] : []));
}

export async function receiptExists(connection: Connection, paymentId: Uint8Array): Promise<boolean> {
  const info = await connection.getAccountInfo(findReceiptPda(PROGRAM_ID, POOL_ADDRESS, paymentId), "confirmed");
  return info !== null;
}

/** USDC (base units) held by `owner`'s associated token account; 0 when it does not exist. */
export async function fetchTokenBalance(connection: Connection, owner: PublicKey, mint: PublicKey): Promise<bigint> {
  const ata = getAssociatedTokenAddressSync(mint, owner, true);
  try {
    const res = await connection.getTokenAccountBalance(ata, "confirmed");
    return BigInt(res.value.amount);
  } catch {
    return BigInt(0);
  }
}

/** The transaction that created a DrawRecord (its oldest signature). */
export async function findDrawSignature(connection: Connection, round: number): Promise<string | null> {
  const sigs = await connection.getSignaturesForAddress(drawRecordAddress(round), { limit: 10 }, "confirmed");
  return sigs.length ? sigs[sigs.length - 1].signature : null;
}

// ---------- events / activity ----------

export type ActivityKind = "deposit" | "withdraw" | "prize_funded" | "draw_started" | "draw_completed";

export type ActivityItem = {
  id: string;
  signature: string;
  blockTime: number | null;
  kind: ActivityKind;
  owner?: string;
  amount?: bigint;
  via?: number;
  by?: string;
  round?: number;
  winner?: string;
  prize?: bigint;
};

type EventData = Record<string, unknown>;
const pk = (v: unknown) => (v instanceof PublicKey ? v.toBase58() : String(v ?? ""));

function toActivity(name: string, data: EventData, signature: string, blockTime: number | null, i: number) {
  const base = { id: `${signature}:${i}`, signature, blockTime };
  switch (name.toLowerCase()) {
    case "deposited":
      return { ...base, kind: "deposit" as const, owner: pk(data.owner), amount: big(data.amount as Numeric), via: num(data.via as Numeric) };
    case "withdrawn":
      return { ...base, kind: "withdraw" as const, owner: pk(data.owner), amount: big(data.amount as Numeric), by: pk(data.by) };
    case "prizefunded":
      return { ...base, kind: "prize_funded" as const, owner: pk(data.funder), amount: big(data.amount as Numeric) };
    case "drawstarted":
      return { ...base, kind: "draw_started" as const, round: num(data.roundNext as Numeric) };
    case "drawcompleted":
      return {
        ...base,
        kind: "draw_completed" as const,
        round: num(data.round as Numeric),
        winner: pk(data.winner),
        prize: big(data.prize as Numeric),
      };
    default:
      return null;
  }
}

/** Recent pool activity, decoded from the program's events in transaction logs. */
export async function fetchActivity(connection: Connection, limit = 25): Promise<ActivityItem[]> {
  const sigs = await connection.getSignaturesForAddress(POOL_ADDRESS, { limit }, "confirmed");
  const ok = sigs.filter((s) => !s.err);
  if (ok.length === 0) return [];
  const txs = await connection.getTransactions(
    ok.map((s) => s.signature),
    { maxSupportedTransactionVersion: 0, commitment: "confirmed" },
  );
  const parser = new EventParser(PROGRAM_ID, getProgram(connection).coder);
  const items: ActivityItem[] = [];
  txs.forEach((tx, idx) => {
    const logs = tx?.meta?.logMessages;
    if (!logs) return;
    let i = 0;
    try {
      for (const event of parser.parseLogs(logs)) {
        const item = toActivity(event.name, event.data as EventData, ok[idx].signature, tx?.blockTime ?? null, i++);
        if (item) items.push(item);
      }
    } catch {
      // A log line we cannot decode (e.g. IDL mismatch) should not hide the rest.
    }
  });
  return items;
}

// ---------- instruction builders ----------
// Account names follow docs/SPEC.md. accountsPartial lets Anchor resolve the
// program/sysvar accounts; extra keys that the IDL does not know are ignored,
// which is how the permissionless instructions tolerate either signer name.

export async function buildDepositIx(program: Program, p: { owner: PublicKey; pool: PoolView; amount: bigint }) {
  const mint = new PublicKey(p.pool.mint);
  return program.methods
    .deposit(bn(p.amount))
    .accountsPartial({
      owner: p.owner,
      pool: new PublicKey(p.pool.address),
      mint,
      vault: new PublicKey(p.pool.vault),
      ownerTokenAccount: getAssociatedTokenAddressSync(mint, p.owner),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();
}

/** `signer` is the saver (Phantom) or the relayer (Pollar savers). Funds always go to ATA(owner). */
export async function buildWithdrawIx(
  program: Program,
  p: { signer: PublicKey; owner: PublicKey; pool: PoolView; amount: bigint },
) {
  const mint = new PublicKey(p.pool.mint);
  return program.methods
    .withdraw(bn(p.amount))
    .accountsPartial({
      authoritySigner: p.signer,
      saverOwner: p.owner,
      pool: new PublicKey(p.pool.address),
      mint,
      vault: new PublicKey(p.pool.vault),
      ownerTokenAccount: getAssociatedTokenAddressSync(mint, p.owner, true),
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
}

export async function buildCreditDepositIx(
  program: Program,
  p: { relayer: PublicKey; pool: PoolView; owner: PublicKey; amount: bigint; paymentId: Uint8Array },
) {
  const pool = new PublicKey(p.pool.address);
  return program.methods
    .creditDeposit(p.owner, bn(p.amount), Array.from(p.paymentId))
    .accountsPartial({
      relayer: p.relayer,
      pool,
      vault: new PublicKey(p.pool.vault),
      receipt: findReceiptPda(PROGRAM_ID, pool, p.paymentId),
      systemProgram: SystemProgram.programId,
    })
    .instruction();
}

export async function buildFundPrizeIx(program: Program, p: { funder: PublicKey; pool: PoolView; amount: bigint }) {
  const mint = new PublicKey(p.pool.mint);
  return program.methods
    .fundPrize(bn(p.amount))
    .accountsPartial({
      funder: p.funder,
      funderTokenAccount: getAssociatedTokenAddressSync(mint, p.funder),
      pool: new PublicKey(p.pool.address),
      mint,
      vault: new PublicKey(p.pool.vault),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();
}

const signerAliases = (key: PublicKey) => ({ payer: key, caller: key, signer: key, cranker: key, user: key });

export async function buildStartDrawIx(program: Program, p: { caller: PublicKey; pool: PoolView }) {
  return program.methods
    .startDraw()
    .accountsPartial({ ...signerAliases(p.caller), pool: new PublicKey(p.pool.address) })
    .instruction();
}

/** Creates DrawRecord(round + 1); the caller pays its rent. */
export async function buildDrawIx(program: Program, p: { caller: PublicKey; pool: PoolView }) {
  const pool = new PublicKey(p.pool.address);
  return program.methods
    .draw()
    .accountsPartial({
      ...signerAliases(p.caller),
      pool,
      drawRecord: findDrawRecordPda(PROGRAM_ID, pool, p.pool.round + 1),
      slotHashes: SYSVAR_SLOT_HASHES_PUBKEY,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
}

export async function buildRearmDrawIx(program: Program, p: { caller: PublicKey; pool: PoolView }) {
  return program.methods
    .rearmDraw()
    .accountsPartial({ ...signerAliases(p.caller), pool: new PublicKey(p.pool.address) })
    .instruction();
}

export type CrankStep = "start_draw" | "draw" | null;

/**
 * What the permissionless crank should do next. Once the target slot has
 * passed it is always "draw"; callers fall back to rearm_draw when the program
 * answers DrawExpired (the slot left the SlotHashes window).
 */
export function nextCrankStep(pool: PoolView, nowSecs: number, slot: bigint): CrankStep {
  if (pool.status === "open") {
    const due = nowSecs >= pool.nextDrawAt && pool.prizePot > BigInt(0) && pool.totalPrincipal > BigInt(0);
    return due ? "start_draw" : null;
  }
  return slot > pool.targetSlot ? "draw" : null;
}

export function canRearm(pool: PoolView, slot: bigint): boolean {
  return pool.status === "drawing" && slot > pool.targetSlot + BigInt(REARM_AFTER_SLOTS);
}

export type { TransactionInstruction };

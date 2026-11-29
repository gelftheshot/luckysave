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
  type GetProgramAccountsFilter,
  type Transaction,
  type TransactionInstruction,
  type VersionedTransaction,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import bs58 from "bs58";
import idlJson from "./idl/luckysave.json";
import { config } from "./config";
import { LEADER_GAP_SLOTS } from "./constants";
import {
  findDepositBoxAta,
  findDepositBoxPda,
  findDrawRecordPda,
  findPoolPda,
  findReceiptPda,
  findVaultAta,
} from "./pda";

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

export type SaverView = {
  owner: string;
  /** What the saver can withdraw: deposits plus prizes won. */
  balance: bigint;
  totalWon: bigint;
  /** The part of `balance` added since the last completed draw; it does not count in the next draw. */
  fresh: bigint;
  /**
   * Created by `sweep_deposit` or `credit_deposit` (a Google-login saver, who
   * cannot sign): the relayer may withdraw for it, only to the owner's account.
   */
  managed: boolean;
};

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
  /** Sum of the savers' draw weights, frozen by `start_draw`. */
  snapshotTotal: bigint;
  round: number;
  lastWinner: string;
  lastPrize: bigint;
  /** The wallet that created the circle. */
  creator: string;
  /**
   * The circle's name exactly as stored on chain: chosen by its creator, not
   * unique and not verified. Show it as plain text through `circleTitle()`.
   */
  name: string;
  savers: SaverView[];
};

export type DrawRecordView = {
  address: string;
  pool: string;
  round: number;
  targetSlot: bigint;
  /** Block A: the first block at or after `targetSlot`, and its hash. */
  hashSlotA: bigint;
  slotHashA: Uint8Array;
  /** Block B: the first block at or after `targetSlot + LEADER_GAP_SLOTS`, and its hash. */
  hashSlotB: bigint;
  slotHashB: Uint8Array;
  /** sha256(slotHashA || slotHashB || pool || u32_le(round)). */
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
  creator?: PublicKey;
  name?: string;
  savers: { owner: PublicKey; balance: Numeric; totalWon: Numeric; fresh?: Numeric; managed?: boolean }[];
};
type RawDrawRecord = {
  pool: PublicKey;
  round: Numeric;
  targetSlot: Numeric;
  hashSlotA: Numeric;
  slotHashA: number[] | Uint8Array;
  hashSlotB: Numeric;
  slotHashB: number[] | Uint8Array;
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
    creator: (raw.creator ?? raw.authority).toBase58(),
    name: typeof raw.name === "string" ? raw.name : "",
    savers: raw.savers.map((s) => ({
      owner: s.owner.toBase58(),
      balance: big(s.balance),
      totalWon: big(s.totalWon),
      fresh: big(s.fresh ?? 0),
      managed: s.managed === true,
    })),
  };
}

export function toDrawRecordView(address: PublicKey, raw: RawDrawRecord): DrawRecordView {
  return {
    address: address.toBase58(),
    pool: raw.pool.toBase58(),
    round: num(raw.round),
    targetSlot: big(raw.targetSlot),
    hashSlotA: big(raw.hashSlotA),
    slotHashA: Uint8Array.from(raw.slotHashA),
    hashSlotB: big(raw.hashSlotB),
    slotHashB: Uint8Array.from(raw.slotHashB),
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

/** Byte offset of `Pool.creator`, counting the 8-byte discriminator (docs/SPEC.md "Prize circles"). */
export const POOL_CREATOR_OFFSET = 238;

/** The Pool account discriminator, from the synced IDL. */
export const POOL_DISCRIMINATOR = Uint8Array.from(
  (IDL.accounts ?? []).find((a) => a.name.toLowerCase() === "pool")?.discriminator ?? [],
);

/** getProgramAccounts filters for Pool accounts, optionally only those `creator` made. */
export function circleFilters(creator?: PublicKey): GetProgramAccountsFilter[] {
  const filters: GetProgramAccountsFilter[] = [{ memcmp: { offset: 0, bytes: bs58.encode(POOL_DISCRIMINATOR) } }];
  if (creator) filters.push({ memcmp: { offset: POOL_CREATOR_OFFSET, bytes: creator.toBase58() } });
  return filters;
}

/**
 * Every prize circle (Pool account) of the program, in no particular order.
 * Accounts that do not decode with this IDL (for example one written by an
 * older program build) are skipped instead of failing the whole list.
 */
export async function fetchCircles(connection: Connection, opts: { creator?: PublicKey } = {}): Promise<PoolView[]> {
  const accounts = await connection.getProgramAccounts(PROGRAM_ID, {
    commitment: "confirmed",
    filters: circleFilters(opts.creator),
  });
  const coder = getProgram(connection).coder.accounts;
  return accounts.flatMap(({ pubkey, account }) => {
    try {
      return [toPoolView(pubkey, coder.decode("pool", account.data) as RawPool)];
    } catch {
      return [];
    }
  });
}

export function drawRecordAddress(round: number, pool: PublicKey = POOL_ADDRESS): PublicKey {
  return findDrawRecordPda(PROGRAM_ID, pool, round);
}

export async function fetchDrawRecord(
  connection: Connection,
  round: number,
  pool: PublicKey = POOL_ADDRESS,
): Promise<DrawRecordView | null> {
  const address = drawRecordAddress(round, pool);
  const raw = await accountClient(connection, "drawRecord").fetchNullable(address);
  return raw ? toDrawRecordView(address, raw as unknown as RawDrawRecord) : null;
}

/** Fetches the given rounds in one getMultipleAccounts call (missing rounds are skipped). */
export async function fetchDrawRecords(
  connection: Connection,
  rounds: number[],
  pool: PublicKey = POOL_ADDRESS,
): Promise<DrawRecordView[]> {
  if (rounds.length === 0) return [];
  const addresses = rounds.map((r) => drawRecordAddress(r, pool));
  const raws = await accountClient(connection, "drawRecord").fetchMultiple(addresses);
  return raws.flatMap((raw, i) => (raw ? [toDrawRecordView(addresses[i], raw as unknown as RawDrawRecord)] : []));
}

export async function receiptExists(
  connection: Connection,
  paymentId: Uint8Array,
  pool: PublicKey = POOL_ADDRESS,
): Promise<boolean> {
  const info = await connection.getAccountInfo(findReceiptPda(PROGRAM_ID, pool, paymentId), "confirmed");
  return info !== null;
}

/** USDC (base units) held by `owner`'s associated token account; 0 when it does not exist. */
export async function fetchTokenBalance(connection: Connection, owner: PublicKey, mint: PublicKey): Promise<bigint> {
  return fetchTokenAccountAmount(connection, getAssociatedTokenAddressSync(mint, owner, true));
}

/** Base units in a token account; 0 when it does not exist (yet). */
export async function fetchTokenAccountAmount(connection: Connection, tokenAccount: PublicKey): Promise<bigint> {
  try {
    const res = await connection.getTokenAccountBalance(tokenAccount, "confirmed");
    return BigInt(res.value.amount);
  } catch {
    return BigInt(0);
  }
}

/** A saver's deposit box in a circle: its address (where Pollar pays) and its USDC account. */
export function depositBoxFor(pool: Pick<PoolView, "address" | "mint">, owner: PublicKey) {
  const address = findDepositBoxPda(PROGRAM_ID, new PublicKey(pool.address), owner);
  return { address, tokenAccount: findDepositBoxAta(address, new PublicKey(pool.mint)) };
}

/** USDC waiting in `owner`'s deposit box, not swept into savings yet (0 when the box is empty or unused). */
export async function fetchDepositBoxBalance(
  connection: Connection,
  pool: Pick<PoolView, "address" | "mint">,
  owner: PublicKey,
): Promise<bigint> {
  return fetchTokenAccountAmount(connection, depositBoxFor(pool, owner).tokenAccount);
}

/** The transaction that created a DrawRecord (its oldest signature). */
export async function findDrawSignature(
  connection: Connection,
  round: number,
  pool: PublicKey = POOL_ADDRESS,
): Promise<string | null> {
  const sigs = await connection.getSignaturesForAddress(drawRecordAddress(round, pool), { limit: 10 }, "confirmed");
  return sigs.length ? sigs[sigs.length - 1].signature : null;
}

/** Who produced blocks A and B of a draw (base58 validator identities), or null when unknown. */
export type BlockProducers = { a: string | null; b: string | null };

/**
 * The validator scheduled to lead `slot`. For a slot that has a block (the
 * draw's blocks A and B do: they are in SlotHashes), that leader produced it.
 * Best effort: RPC nodes keep the leader schedule of recent epochs only, so
 * this is null for old draws or when the RPC refuses.
 */
export async function fetchSlotLeader(connection: Connection, slot: bigint): Promise<string | null> {
  try {
    const [leader] = await connection.getSlotLeaders(Number(slot), 1);
    return leader ? leader.toBase58() : null;
  } catch {
    return null;
  }
}

export async function fetchBlockProducers(
  connection: Connection,
  draw: Pick<DrawRecordView, "hashSlotA" | "hashSlotB">,
): Promise<BlockProducers> {
  const [a, b] = await Promise.all([fetchSlotLeader(connection, draw.hashSlotA), fetchSlotLeader(connection, draw.hashSlotB)]);
  return { a, b };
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

/**
 * Pairs each signature with its own transaction, in the order of `signatures`.
 *
 * Matched by the transaction's first signature, never by position: the RPC may
 * answer a batch in any order (JSON-RPC matches answers by id, and web3.js
 * returns them as they come), so answer i is not always signatures[i].
 * Signatures the RPC did not return are left out.
 */
export function matchTransactions<T extends { transaction: { signatures: readonly string[] } }>(
  signatures: readonly string[],
  txs: readonly (T | null)[],
): { signature: string; tx: T }[] {
  const bySignature = new Map<string, T>();
  for (const tx of txs) {
    const signature = tx?.transaction.signatures[0];
    if (tx && signature) bySignature.set(signature, tx);
  }
  return signatures.flatMap((signature) => {
    const tx = bySignature.get(signature);
    return tx ? [{ signature, tx }] : [];
  });
}

/**
 * Fetch transactions one at a time, a few in parallel, with short retries.
 * `connection.getTransactions` sends a single JSON-RPC batch, and the public
 * devnet RPC refuses batches with 429; single requests get through. The result
 * keeps the input order, with null for anything that could not be loaded, so a
 * busy RPC shortens the list instead of failing it.
 */
export async function getTransactionsGently(
  connection: Connection,
  signatures: readonly string[],
  concurrency = 3,
  retries = 2,
): Promise<(VersionedTransactionResponse | null)[]> {
  const out: (VersionedTransactionResponse | null)[] = signatures.map(() => null);
  let next = 0;
  const worker = async () => {
    while (next < signatures.length) {
      const i = next++;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          out[i] = await connection.getTransaction(signatures[i], { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
          break;
        } catch {
          if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, signatures.length) }, worker));
  return out;
}

/** Recent activity of one circle, newest first, decoded from the program's events in transaction logs. */
export async function fetchActivity(
  connection: Connection,
  limit = 25,
  pool: PublicKey = POOL_ADDRESS,
): Promise<ActivityItem[]> {
  const sigs = await connection.getSignaturesForAddress(pool, { limit }, "confirmed");
  const ok = sigs.filter((s) => !s.err).map((s) => s.signature);
  if (ok.length === 0) return [];
  const txs = await getTransactionsGently(connection, ok);
  const parser = new EventParser(PROGRAM_ID, getProgram(connection).coder);
  const items: ActivityItem[] = [];
  for (const { signature, tx } of matchTransactions(ok, txs)) {
    const logs = tx.meta?.logMessages;
    if (!logs) continue;
    let i = 0;
    try {
      for (const event of parser.parseLogs(logs)) {
        const item = toActivity(event.name, event.data as EventData, signature, tx.blockTime ?? null, i++);
        if (item) items.push(item);
      }
    } catch {
      // A log line we cannot decode (e.g. IDL mismatch) should not hide the rest.
    }
  }
  return items;
}

/**
 * One saver's recent deposits and withdrawals in a circle, found through their
 * own token accounts (their wallet's and their deposit box's), so they stay
 * visible however busy the circle is. Only transactions that touch this
 * circle's pool account count.
 */
export async function fetchSaverActivity(
  connection: Connection,
  pool: Pick<PoolView, "address" | "mint">,
  owner: PublicKey,
  limit = 20,
): Promise<ActivityItem[]> {
  const mint = new PublicKey(pool.mint);
  const accounts = [getAssociatedTokenAddressSync(mint, owner, true), depositBoxFor(pool, owner).tokenAccount];
  const lists = await Promise.all(
    accounts.map((a) => connection.getSignaturesForAddress(a, { limit }, "confirmed").catch(() => [])),
  );
  const seen = new Set<string>();
  const sigs = [];
  for (const s of lists.flat().sort((a, b) => b.slot - a.slot)) {
    if (s.err || seen.has(s.signature)) continue;
    seen.add(s.signature);
    sigs.push(s);
  }
  if (sigs.length === 0) return [];
  const picked = sigs.slice(0, limit).map((s) => s.signature);
  const txs = await getTransactionsGently(connection, picked);
  const parser = new EventParser(PROGRAM_ID, getProgram(connection).coder);
  const me = owner.toBase58();
  const items: ActivityItem[] = [];
  for (const { signature, tx } of matchTransactions(picked, txs)) {
    const logs = tx.meta?.logMessages;
    if (!logs) continue;
    const loaded = tx.meta?.loadedAddresses;
    const keys = [...tx.transaction.message.staticAccountKeys, ...(loaded?.writable ?? []), ...(loaded?.readonly ?? [])];
    if (!keys.some((k) => k.toBase58() === pool.address)) continue;
    let i = 0;
    try {
      for (const event of parser.parseLogs(logs)) {
        const item = toActivity(event.name, event.data as EventData, signature, tx.blockTime ?? null, i++);
        if (item && (item.kind === "deposit" || item.kind === "withdraw") && item.owner === me) items.push(item);
      }
    } catch {
      // A log line we cannot decode should not hide the rest.
    }
  }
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

/**
 * `sweep_deposit(owner)`: moves everything in `owner`'s deposit box into the
 * circle's vault and credits it to `owner`. Permissionless: `payer` only pays
 * the fee, and the box's address decides who is credited. The box's token
 * account has no address in the IDL, so it is passed explicitly.
 */
export async function buildSweepDepositIx(
  program: Program,
  p: { payer: PublicKey; pool: Pick<PoolView, "address" | "mint" | "vault">; owner: PublicKey },
) {
  const box = depositBoxFor(p.pool, p.owner);
  return program.methods
    .sweepDeposit(p.owner)
    .accountsPartial({
      payer: p.payer,
      pool: new PublicKey(p.pool.address),
      mint: new PublicKey(p.pool.mint),
      vault: new PublicKey(p.pool.vault),
      depositBox: box.address,
      depositTokenAccount: box.tokenAccount,
      tokenProgram: TOKEN_PROGRAM_ID,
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

/**
 * Creates a prize circle (docs/SPEC.md `initialize_pool`): the pool PDA and its
 * vault ATA. The signer pays the rent and becomes the circle's creator and
 * authority. Args go in IDL order: pool_id, name, draw_interval_secs, relayer.
 */
export async function buildInitializePoolIx(
  program: Program,
  p: { authority: PublicKey; poolId: bigint; name: string; drawIntervalSecs: number; relayer: PublicKey; mint: PublicKey },
) {
  const pool = findPoolPda(PROGRAM_ID, p.poolId);
  return program.methods
    .initializePool(bn(p.poolId), p.name, new BN(p.drawIntervalSecs), p.relayer)
    .accountsPartial({
      authority: p.authority,
      pool,
      mint: p.mint,
      vault: findVaultAta(pool, p.mint),
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
}

/** Anyone can add to a circle's prize pot. Only needs the pool's address, mint and vault (it may not exist yet). */
export async function buildFundPrizeIx(
  program: Program,
  p: { funder: PublicKey; pool: Pick<PoolView, "address" | "mint" | "vault">; amount: bigint },
) {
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
 * The last slot before a draw can run: `draw` needs both block hashes, so the
 * clock must be past target_slot + LEADER_GAP_SLOTS (17 slots, about 7 seconds,
 * after `start_draw`).
 */
export function drawReadyAfterSlot(pool: Pick<PoolView, "targetSlot">): bigint {
  return pool.targetSlot + BigInt(LEADER_GAP_SLOTS);
}

/**
 * What the permissionless crank should do next. Once the slot is past
 * target_slot + LEADER_GAP_SLOTS it is always "draw"; callers fall back to
 * rearm_draw when the program answers DrawExpired (block A left the
 * SlotHashes window).
 */
export function nextCrankStep(pool: PoolView, nowSecs: number, slot: bigint): CrankStep {
  if (pool.status === "open") {
    const due = nowSecs >= pool.nextDrawAt && pool.prizePot > BigInt(0) && pool.totalPrincipal > BigInt(0);
    return due ? "start_draw" : null;
  }
  return slot > drawReadyAfterSlot(pool) ? "draw" : null;
}

/**
 * Whether rearm_draw is worth sending. The program allows it exactly when
 * `draw` fails with DrawExpired, so callers send it only after that answer;
 * this guard only rules out a pool that is not drawing or a draw not due yet.
 */
export function canRearm(pool: PoolView, slot: bigint): boolean {
  return pool.status === "drawing" && slot > drawReadyAfterSlot(pool);
}

export type { TransactionInstruction };

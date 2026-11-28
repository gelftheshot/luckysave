/**
 * The public numbers on the stats strip (GET /api/stats), read straight from
 * the program's accounts: savers, prize circles, completed draws, dollars
 * saved and prizes paid. Browser-safe: no web3.js or Anchor at runtime.
 *
 * Two getProgramAccounts calls cover the whole program, however many circles
 * there are:
 * - every Pool account that uses the app's mint (discriminator, size and mint
 *   filters). The savers list sits after the variable-length name, so pools
 *   are read whole (about 4 KB each);
 * - every DrawRecord (discriminator and size filters) as a 222-byte slice, its
 *   pool through its prize and time, instead of about 2.8 KB each.
 * The size filters keep out accounts written with another layout.
 *
 * Only the app's own test dollars count. Anyone can create a circle with a
 * token they mint themselves and save a million of it; the numbers are shown
 * as dollars, so such circles, and their draws, are left out.
 *
 * Amounts stay bigint base units (USDC, 6 decimals) until they are shown, and
 * travel as decimal strings in JSON.
 */
import bs58 from "bs58";
import type { Connection, GetProgramAccountsFilter, PublicKey } from "@solana/web3.js";
import { MAX_NAME_LEN, MAX_SAVERS, POOL_ACCOUNT_SPACE } from "./constants";

const ZERO = BigInt(0);

// ---------- account layouts (docs/SPEC.md "Accounts"; offsets count the 8-byte discriminator) ----------

/** Fixed-offset Pool fields: pool_id, authority, relayer, mint, vault, bump, then these. */
export const POOL_OFFSETS = { poolId: 8, mint: 80, totalPrincipal: 145, prizePot: 153, round: 194, name: 270 } as const;
/** One `Saver` entry: owner (32), balance, total_won, fresh (u64 each), managed (bool). */
export const SAVER_BYTES = 57;
/** Bytes of a DrawRecord: 8 + DrawRecord::INIT_SPACE (room for 64 savers of 40 bytes). */
export const DRAW_RECORD_SPACE = 2794;
/**
 * The DrawRecord slice read for the stats: from `pool` (offset 8) through
 * `prize` (u64, offset 214) and `drawn_at` (i64, offset 222).
 */
export const DRAW_STATS_SLICE = { offset: 8, length: 222 } as const;
/** Where pool, prize and drawn_at sit inside DRAW_STATS_SLICE. */
export const DRAW_STATS_FIELDS = { pool: 0, prize: 206, drawnAt: 214 } as const;

export type PoolStatsRow = {
  /** The Pool account (filled in by the fetcher; empty when decoded alone). */
  address: string;
  poolId: bigint;
  /** The circle's name exactly as stored: chosen by its creator, not verified. */
  name: string;
  /** Sum of the savers' balances: deposits plus prizes won. */
  totalPrincipal: bigint;
  prizePot: bigint;
  /** Completed draws. */
  round: number;
  /** The savers' wallets (base58). */
  owners: string[];
};

export type DrawStatsRow = {
  /** The draw's circle (Pool address, base58). */
  pool: string;
  prize: bigint;
  drawnAt: number;
};

const utf8 = new TextDecoder("utf-8", { fatal: false });

function view(data: Uint8Array): DataView {
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

/**
 * The parts of a Pool account the stats need, or null when the bytes do not
 * hold a well-formed pool (a name over 32 bytes, more than 64 savers, or a
 * savers list that runs past the end).
 */
export function decodePoolStats(data: Uint8Array, address = ""): PoolStatsRow | null {
  if (data.length < POOL_OFFSETS.name + 4) return null;
  const v = view(data);
  const nameLen = v.getUint32(POOL_OFFSETS.name, true);
  if (nameLen > MAX_NAME_LEN) return null;
  const saversAt = POOL_OFFSETS.name + 4 + nameLen;
  if (data.length < saversAt + 4) return null;
  const count = v.getUint32(saversAt, true);
  if (count > MAX_SAVERS || data.length < saversAt + 4 + count * SAVER_BYTES) return null;
  const owners: string[] = [];
  for (let i = 0; i < count; i++) {
    const at = saversAt + 4 + i * SAVER_BYTES;
    owners.push(bs58.encode(data.subarray(at, at + 32)));
  }
  return {
    address,
    poolId: v.getBigUint64(POOL_OFFSETS.poolId, true),
    name: utf8.decode(data.subarray(POOL_OFFSETS.name + 4, saversAt)),
    totalPrincipal: v.getBigUint64(POOL_OFFSETS.totalPrincipal, true),
    prizePot: v.getBigUint64(POOL_OFFSETS.prizePot, true),
    round: v.getUint32(POOL_OFFSETS.round, true),
    owners,
  };
}

/** Circle, prize and time from a DrawRecord's DRAW_STATS_SLICE (or null when the slice is short). */
export function decodeDrawStats(slice: Uint8Array): DrawStatsRow | null {
  if (slice.length < DRAW_STATS_SLICE.length) return null;
  const v = view(slice);
  return {
    pool: bs58.encode(slice.subarray(DRAW_STATS_FIELDS.pool, DRAW_STATS_FIELDS.pool + 32)),
    prize: v.getBigUint64(DRAW_STATS_FIELDS.prize, true),
    drawnAt: Number(v.getBigInt64(DRAW_STATS_FIELDS.drawnAt, true)),
  };
}

// ---------- aggregation ----------

/** Every number covers only the circles that use the app's test dollars (its mint). */
export type ProgramStats = {
  /** Wallets saving right now, counted once however many circles they save in. */
  savers: number;
  circles: number;
  /** Completed draws: every one left a DrawRecord anyone can verify. */
  draws: number;
  /** Savings held right now across every circle (base units). */
  saved: bigint;
  /** Every prize paid out so far, added to winners' savings (base units). */
  prizesPaid: bigint;
  /** Unix seconds of the latest draw; null before the first one. */
  lastDrawAt: number | null;
  /** Unix seconds when these numbers were read. */
  updatedAt: number;
};

/** The stats of `pools`: their savers and savings, and only the draws of those circles. */
export function aggregateStats(pools: readonly PoolStatsRow[], draws: readonly DrawStatsRow[], nowSecs: number): ProgramStats {
  const savers = new Set<string>();
  const circles = new Set<string>();
  let saved = ZERO;
  for (const pool of pools) {
    circles.add(pool.address);
    saved += pool.totalPrincipal;
    for (const owner of pool.owners) savers.add(owner);
  }
  let count = 0;
  let prizesPaid = ZERO;
  let lastDrawAt: number | null = null;
  for (const draw of draws) {
    if (!circles.has(draw.pool)) continue;
    count++;
    prizesPaid += draw.prize;
    if (lastDrawAt === null || draw.drawnAt > lastDrawAt) lastDrawAt = draw.drawnAt;
  }
  return { savers: savers.size, circles: pools.length, draws: count, saved, prizesPaid, lastDrawAt, updatedAt: nowSecs };
}

// ---------- JSON (bigint as decimal strings) ----------

export type StatsJson = {
  savers: number;
  circles: number;
  draws: number;
  saved: string;
  prizesPaid: string;
  lastDrawAt: number | null;
  updatedAt: number;
};

export function statsToJson(s: ProgramStats): StatsJson {
  return { ...s, saved: s.saved.toString(), prizesPaid: s.prizesPaid.toString() };
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isAmount = (v: unknown): v is string => typeof v === "string" && /^\d{1,30}$/.test(v);

/** The stats from an API answer, or null when it is missing or malformed (the strip then shows dashes). */
export function statsFromJson(raw: unknown): ProgramStats | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  if (!isCount(s.savers) || !isCount(s.circles) || !isCount(s.draws) || !isCount(s.updatedAt)) return null;
  if (!isAmount(s.saved) || !isAmount(s.prizesPaid)) return null;
  if (s.lastDrawAt !== null && !isCount(s.lastDrawAt)) return null;
  return {
    savers: s.savers,
    circles: s.circles,
    draws: s.draws,
    saved: BigInt(s.saved),
    prizesPaid: BigInt(s.prizesPaid),
    lastDrawAt: s.lastDrawAt as number | null,
    updatedAt: s.updatedAt,
  };
}

// ---------- reading the chain ----------

export type StatsAccounts = {
  programId: PublicKey;
  /** The Pool and DrawRecord account discriminators, from the synced IDL. */
  poolDiscriminator: Uint8Array;
  drawRecordDiscriminator: Uint8Array;
  /** The app's test-dollar mint (NEXT_PUBLIC_USDC_MINT): circles with any other mint are left out. */
  mint: PublicKey;
};

type ProgramAccountsReader = Pick<Connection, "getProgramAccounts">;

function filters(discriminator: Uint8Array, size: number): GetProgramAccountsFilter[] {
  if (discriminator.length !== 8) throw new Error("account discriminator missing from the IDL");
  return [{ memcmp: { offset: 0, bytes: bs58.encode(discriminator) } }, { dataSize: size }];
}

/**
 * The stats row of every prize circle that uses `accounts.mint`: one
 * getProgramAccounts call. Malformed accounts are skipped.
 */
export async function fetchPoolStatsRows(
  connection: ProgramAccountsReader,
  accounts: Pick<StatsAccounts, "programId" | "poolDiscriminator" | "mint">,
): Promise<PoolStatsRow[]> {
  const pools = await connection.getProgramAccounts(accounts.programId, {
    commitment: "confirmed",
    filters: [
      ...filters(accounts.poolDiscriminator, POOL_ACCOUNT_SPACE),
      { memcmp: { offset: POOL_OFFSETS.mint, bytes: accounts.mint.toBase58() } },
    ],
  });
  return pools.flatMap(({ pubkey, account }) => {
    const row = decodePoolStats(account.data, pubkey.toBase58());
    return row ? [row] : [];
  });
}

/**
 * Two getProgramAccounts calls: the app-mint pools, and a slice of every
 * DrawRecord, of which only those pools' draws are counted.
 */
export async function fetchProgramStats(
  connection: ProgramAccountsReader,
  accounts: StatsAccounts,
  nowSecs = Math.floor(Date.now() / 1000),
): Promise<ProgramStats> {
  const [pools, records] = await Promise.all([
    fetchPoolStatsRows(connection, accounts),
    connection.getProgramAccounts(accounts.programId, {
      commitment: "confirmed",
      filters: filters(accounts.drawRecordDiscriminator, DRAW_RECORD_SPACE),
      dataSlice: DRAW_STATS_SLICE,
    }),
  ]);
  const draws = records.flatMap(({ account }) => {
    const row = decodeDrawStats(account.data);
    return row ? [row] : [];
  });
  return aggregateStats(pools, draws, nowSecs);
}

// ---------- a shared, rate-friendly cache ----------

export type Cached<T> = { data: T; at: number; stale: boolean };

/**
 * One value per server instance, refreshed at most once per `ttlMs` however
 * many requests arrive: concurrent callers share one refresh. After a failed
 * refresh the last good value is served (marked stale) and nothing is retried
 * for `retryMs`, so a rate-limited RPC is not hammered; with no good value yet
 * the error is thrown.
 */
export function cachedLoader<T>(
  load: () => Promise<T>,
  opts: { ttlMs: number; retryMs: number; now?: () => number },
): () => Promise<Cached<T>> {
  const now = opts.now ?? Date.now;
  let value: { data: T; at: number } | null = null;
  let inflight: Promise<void> | null = null;
  let failure: { error: unknown; at: number } | null = null;

  return async () => {
    const t = now();
    if (value && t - value.at < opts.ttlMs) return { ...value, stale: false };
    if (failure && t - failure.at < opts.retryMs) {
      if (value) return { ...value, stale: true };
      throw failure.error;
    }
    if (!inflight) {
      inflight = load()
        .then((data) => {
          value = { data, at: now() };
          failure = null;
        })
        .catch((error: unknown) => {
          failure = { error, at: now() };
        })
        .finally(() => {
          inflight = null;
        });
    }
    await inflight;
    if (value && !failure) return { ...value, stale: false };
    if (value) return { ...value, stale: true };
    throw failure?.error ?? new Error("no data");
  };
}

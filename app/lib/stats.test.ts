import { BN } from "@anchor-lang/core";
import { Connection, Keypair, PublicKey, type GetProgramAccountsConfig } from "@solana/web3.js";
import bs58 from "bs58";
import { describe, expect, it, vi } from "vitest";
import { MAX_NAME_LEN, MAX_SAVERS, POOL_ACCOUNT_SPACE } from "./constants";
import { getProgram, IDL, POOL_DISCRIMINATOR, PROGRAM_ID } from "./program";
import {
  aggregateStats,
  cachedLoader,
  decodeDrawStats,
  decodePoolStats,
  DRAW_RECORD_SPACE,
  DRAW_STATS_FIELDS,
  DRAW_STATS_SLICE,
  fetchProgramStats,
  POOL_OFFSETS,
  statsFromJson,
  statsToJson,
  type PoolStatsRow,
} from "./stats";
import { DRAW_OFFSETS, DRAW_RECORD_DISCRIMINATOR } from "./winners";

// No network access: the connection only builds the coder.
const program = getProgram(new Connection("http://127.0.0.1:8899"));
const usd = (dollars: number) => BigInt(Math.round(dollars * 1_000_000));

/** The coder's own encode() uses a 1000-byte buffer, too small for a full pool or draw record. */
function encodeAccount(name: string, value: unknown, space: number): Buffer {
  const coder = program.coder.accounts as unknown as {
    accountLayouts: Map<string, { layout: { encode(src: unknown, b: Buffer): number } }>;
    accountDiscriminator(name: string): Buffer;
  };
  const buffer = Buffer.alloc(16_384);
  const length = coder.accountLayouts.get(name)!.layout.encode(value, buffer);
  const data = Buffer.concat([coder.accountDiscriminator(name), buffer.subarray(0, length)]);
  // On chain the account keeps its full size: the unused tail is zeros.
  return Buffer.concat([data, Buffer.alloc(Math.max(0, space - data.length))]);
}

function rawPool(p: { name: string; owners: PublicKey[]; poolId?: string; principal?: string; round?: number; mint?: PublicKey }) {
  const key = Keypair.generate().publicKey;
  return {
    poolId: new BN(p.poolId ?? "14404972323098870850"),
    authority: key,
    relayer: key,
    mint: p.mint ?? key,
    vault: key,
    bump: 254,
    totalPrincipal: new BN(p.principal ?? "3500000"),
    prizePot: new BN(5_000_000),
    drawIntervalSecs: new BN(600),
    nextDrawAt: new BN(1_800_000_000),
    status: { open: {} },
    targetSlot: new BN(0),
    snapshotTotal: new BN(0),
    round: p.round ?? 3,
    lastWinner: key,
    lastPrize: new BN(1_000_000),
    creator: key,
    name: p.name,
    savers: p.owners.map((owner) => ({
      owner,
      balance: new BN(1_750_000),
      totalWon: new BN(0),
      fresh: new BN(0),
      managed: false,
    })),
  };
}

function rawDraw(prize: string, drawnAt: number, savers = 2, pool?: PublicKey) {
  const key = Keypair.generate().publicKey;
  return {
    pool: pool ?? key,
    round: 7,
    targetSlot: new BN(100),
    hashSlotA: new BN(101),
    slotHashA: Array.from({ length: 32 }, (_, i) => i),
    hashSlotB: new BN(109),
    slotHashB: Array.from({ length: 32 }, (_, i) => 200 - i),
    random: Array.from({ length: 32 }, () => 7),
    snapshotTotal: new BN(10),
    ticket: new BN(3),
    winnerIndex: 1,
    winner: key,
    prize: new BN(prize),
    drawnAt: new BN(drawnAt),
    savers: Array.from({ length: savers }, () => ({ owner: Keypair.generate().publicKey, balance: new BN(5) })),
  };
}

const row = (p: Partial<PoolStatsRow>): PoolStatsRow => ({
  address: "",
  poolId: BigInt(1),
  name: "Circle",
  totalPrincipal: BigInt(0),
  prizePot: BigInt(0),
  round: 0,
  owners: [],
  ...p,
});

describe("account layouts against the synced IDL", () => {
  it("a full pool and a full draw record have the sizes the filters ask for", () => {
    const owners = Array.from({ length: MAX_SAVERS }, () => Keypair.generate().publicKey);
    const pool = encodeAccount("pool", rawPool({ name: "x".repeat(MAX_NAME_LEN), owners }), 0);
    expect(pool.length).toBe(POOL_ACCOUNT_SPACE);
    const draw = encodeAccount("drawRecord", rawDraw("1", 1, MAX_SAVERS), 0);
    expect(draw.length).toBe(DRAW_RECORD_SPACE);
  });

  it("reads pool, prize and time at the same offsets as the winners wall", () => {
    expect(DRAW_STATS_SLICE.offset + DRAW_STATS_FIELDS.pool).toBe(DRAW_OFFSETS.pool);
    expect(DRAW_STATS_SLICE.offset + DRAW_STATS_FIELDS.prize).toBe(DRAW_OFFSETS.prize);
    expect(DRAW_STATS_SLICE.offset + DRAW_STATS_FIELDS.drawnAt).toBe(DRAW_OFFSETS.drawnAt);
    // The slice ends with drawn_at, before the saver snapshot.
    expect(DRAW_STATS_SLICE.offset + DRAW_STATS_SLICE.length).toBe(DRAW_OFFSETS.drawnAt + 8);
  });

  it("finds the pool's mint where the mint filter looks for it", () => {
    const mint = Keypair.generate().publicKey;
    const data = encodeAccount("pool", rawPool({ name: "Mint check", owners: [], mint }), POOL_ACCOUNT_SPACE);
    expect(new PublicKey(data.subarray(POOL_OFFSETS.mint, POOL_OFFSETS.mint + 32)).equals(mint)).toBe(true);
  });
});

describe("decodePoolStats", () => {
  it("decodes the totals, round, name and savers of an encoded pool", () => {
    const owners = [Keypair.generate().publicKey, Keypair.generate().publicKey];
    const data = encodeAccount(
      "pool",
      rawPool({ name: "Dev3pack Builders", owners, principal: "18446744073709551615", round: 12 }),
      POOL_ACCOUNT_SPACE,
    );
    const pool = decodePoolStats(data, "PoolAddress");
    expect(pool).toEqual({
      address: "PoolAddress",
      poolId: BigInt("14404972323098870850"),
      name: "Dev3pack Builders",
      totalPrincipal: BigInt("18446744073709551615"),
      prizePot: usd(5),
      round: 12,
      owners: owners.map((o) => o.toBase58()),
    });
  });

  it("decodes a pool with no savers and a multi-byte name", () => {
    const data = encodeAccount("pool", rawPool({ name: "Café 🎉", owners: [] }), POOL_ACCOUNT_SPACE);
    expect(decodePoolStats(data)).toMatchObject({ name: "Café 🎉", owners: [] });
  });

  it("rejects bytes that are not a well-formed pool", () => {
    const good = encodeAccount("pool", rawPool({ name: "Ok", owners: [Keypair.generate().publicKey] }), 0);
    expect(decodePoolStats(good)).not.toBeNull();
    // Cut inside the savers list.
    expect(decodePoolStats(good.subarray(0, good.length - 1))).toBeNull();
    // A name longer than the program allows.
    const longName = Buffer.from(good);
    longName.writeUInt32LE(MAX_NAME_LEN + 1, 270);
    expect(decodePoolStats(longName)).toBeNull();
    // More savers than the program allows.
    const tooMany = Buffer.from(good);
    tooMany.writeUInt32LE(MAX_SAVERS + 1, 270 + 4 + 2);
    expect(decodePoolStats(tooMany)).toBeNull();
    expect(decodePoolStats(new Uint8Array(100))).toBeNull();
  });
});

describe("decodeDrawStats", () => {
  it("reads the circle, prize and time from the record's slice", () => {
    const pool = Keypair.generate().publicKey;
    const data = encodeAccount("drawRecord", rawDraw("2500000", 1_795_870_000, 2, pool), DRAW_RECORD_SPACE);
    const slice = data.subarray(DRAW_STATS_SLICE.offset, DRAW_STATS_SLICE.offset + DRAW_STATS_SLICE.length);
    expect(decodeDrawStats(slice)).toEqual({ pool: pool.toBase58(), prize: usd(2.5), drawnAt: 1_795_870_000 });
  });

  it("returns null for a short slice (an account smaller than the slice)", () => {
    expect(decodeDrawStats(new Uint8Array(0))).toBeNull();
    expect(decodeDrawStats(new Uint8Array(DRAW_STATS_SLICE.length - 1))).toBeNull();
  });
});

describe("aggregateStats", () => {
  it("counts each saver once across circles and adds amounts as exact bigints", () => {
    const [a, b, c] = ["A", "B", "C"];
    // Above 2^53 base units: a Number sum would lose the cents.
    const big = BigInt("9007199254740993");
    const stats = aggregateStats(
      [
        row({ address: "P1", totalPrincipal: big, owners: [a, b] }),
        row({ address: "P2", totalPrincipal: usd(2.01), owners: [b, c] }),
        row({ address: "P3" }),
      ],
      [
        { pool: "P1", prize: usd(1), drawnAt: 100 },
        { pool: "P2", prize: usd(0.5), drawnAt: 300 },
        { pool: "P1", prize: usd(5), drawnAt: 200 },
      ],
      1_000,
    );
    expect(stats).toEqual({
      savers: 3,
      circles: 3,
      draws: 3,
      saved: big + usd(2.01),
      prizesPaid: usd(6.5),
      lastDrawAt: 300,
      updatedAt: 1_000,
    });
  });

  it("counts only the draws of the circles it is given (those with the app's mint)", () => {
    const stats = aggregateStats(
      [row({ address: "Mine", totalPrincipal: usd(3), owners: ["A"] })],
      [
        { pool: "Mine", prize: usd(1), drawnAt: 100 },
        // A circle with a self-minted token: a "$1M" prize must not show as dollars paid.
        { pool: "SelfMinted", prize: usd(1_000_000), drawnAt: 500 },
      ],
      1_000,
    );
    expect(stats).toMatchObject({ circles: 1, draws: 1, saved: usd(3), prizesPaid: usd(1), lastDrawAt: 100 });
  });

  it("is all zeros before anyone saves", () => {
    expect(aggregateStats([], [], 5)).toEqual({
      savers: 0,
      circles: 0,
      draws: 0,
      saved: BigInt(0),
      prizesPaid: BigInt(0),
      lastDrawAt: null,
      updatedAt: 5,
    });
  });
});

describe("stats JSON", () => {
  const stats = aggregateStats(
    [row({ address: "P", totalPrincipal: usd(12.34), owners: ["A"] })],
    [{ pool: "P", prize: usd(1), drawnAt: 9 }],
    10,
  );

  it("round-trips through JSON with amounts as decimal strings", () => {
    const json = JSON.parse(JSON.stringify(statsToJson(stats)));
    expect(json.saved).toBe("12340000");
    expect(json.prizesPaid).toBe("1000000");
    expect(statsFromJson(json)).toEqual(stats);
  });

  it("rejects malformed answers instead of showing wrong numbers", () => {
    const json = statsToJson(stats);
    expect(statsFromJson(null)).toBeNull();
    expect(statsFromJson("nope")).toBeNull();
    expect(statsFromJson({ ...json, saved: "-1" })).toBeNull();
    expect(statsFromJson({ ...json, saved: 12.34 })).toBeNull();
    expect(statsFromJson({ ...json, savers: -1 })).toBeNull();
    expect(statsFromJson({ ...json, draws: 1.5 })).toBeNull();
    expect(statsFromJson({ ...json, lastDrawAt: "soon" })).toBeNull();
    expect(statsFromJson({ ...json, lastDrawAt: null })).toEqual({ ...stats, lastDrawAt: null });
  });
});

/** A fake RPC that answers getProgramAccounts like a node: memcmp and dataSize filters, then the data slice. */
function fakeRpc(accounts: { pubkey: PublicKey; data: Buffer }[], calls: GetProgramAccountsConfig[] = []) {
  return {
    getProgramAccounts: vi.fn(async (programId: PublicKey, config: GetProgramAccountsConfig) => {
      expect(programId.equals(PROGRAM_ID)).toBe(true);
      calls.push(config);
      const matches = accounts.filter(({ data }) =>
        (config.filters ?? []).every((f) => {
          if ("dataSize" in f) return data.length === f.dataSize;
          const want = Buffer.from(bs58.decode(f.memcmp.bytes));
          return data.subarray(f.memcmp.offset, f.memcmp.offset + want.length).equals(want);
        }),
      );
      const slice = config.dataSlice;
      return matches.map(({ pubkey, data }) => ({
        pubkey,
        account: { data: slice ? data.subarray(slice.offset, slice.offset + slice.length) : data },
      }));
    }),
  };
}

describe("fetchProgramStats", () => {
  const APP_MINT = Keypair.generate().publicKey;
  const ACCOUNTS = {
    programId: PROGRAM_ID,
    poolDiscriminator: POOL_DISCRIMINATOR,
    drawRecordDiscriminator: DRAW_RECORD_DISCRIMINATOR,
    mint: APP_MINT,
  };

  it("reads the whole program with two filtered getProgramAccounts calls", async () => {
    const owner = Keypair.generate().publicKey;
    const poolKey = Keypair.generate().publicKey;
    const pool = encodeAccount(
      "pool",
      rawPool({ name: "LuckySave Global", owners: [owner], principal: "4000000", mint: APP_MINT }),
      POOL_ACCOUNT_SPACE,
    );
    const draw = encodeAccount("drawRecord", rawDraw("1000000", 1_795_860_000, 2, poolKey), DRAW_RECORD_SPACE);
    const calls: GetProgramAccountsConfig[] = [];
    const connection = fakeRpc(
      [
        { pubkey: poolKey, data: pool },
        { pubkey: Keypair.generate().publicKey, data: draw },
        // Another account type of another size: no filter matches it.
        { pubkey: Keypair.generate().publicKey, data: Buffer.alloc(100) },
      ],
      calls,
    );
    const stats = await fetchProgramStats(connection as never, ACCOUNTS, 42);
    expect(connection.getProgramAccounts).toHaveBeenCalledTimes(2);
    expect(stats).toEqual({
      savers: 1,
      circles: 1,
      draws: 1,
      saved: usd(4),
      prizesPaid: usd(1),
      lastDrawAt: 1_795_860_000,
      updatedAt: 42,
    });
    const memcmps = calls.flatMap((c) => (c.filters ?? []).filter((f) => "memcmp" in f));
    expect(memcmps).toContainEqual({ memcmp: { offset: 0, bytes: bs58.encode(POOL_DISCRIMINATOR) } });
    expect(memcmps).toContainEqual({ memcmp: { offset: 0, bytes: bs58.encode(DRAW_RECORD_DISCRIMINATOR) } });
    expect(memcmps).toContainEqual({ memcmp: { offset: 80, bytes: APP_MINT.toBase58() } });
    const drawCall = calls.find((c) => c.dataSlice);
    expect(drawCall?.dataSlice).toEqual({ offset: 8, length: 222 });
    expect(drawCall?.filters).toContainEqual({ dataSize: DRAW_RECORD_SPACE });
  });

  it("leaves out a circle with a self-minted token, and its draws", async () => {
    const [mineKey, otherKey] = [Keypair.generate().publicKey, Keypair.generate().publicKey];
    const saver = Keypair.generate().publicKey;
    const mine = encodeAccount("pool", rawPool({ name: "Ours", owners: [saver], principal: "2000000", mint: APP_MINT }), POOL_ACCOUNT_SPACE);
    // A million "dollars" of a token anyone could mint, and a million-dollar prize.
    const other = encodeAccount(
      "pool",
      rawPool({ name: "Fake millions", owners: [Keypair.generate().publicKey], principal: "1000000000000", mint: Keypair.generate().publicKey }),
      POOL_ACCOUNT_SPACE,
    );
    const connection = fakeRpc([
      { pubkey: mineKey, data: mine },
      { pubkey: otherKey, data: other },
      { pubkey: Keypair.generate().publicKey, data: encodeAccount("drawRecord", rawDraw("1000000", 100, 1, mineKey), DRAW_RECORD_SPACE) },
      { pubkey: Keypair.generate().publicKey, data: encodeAccount("drawRecord", rawDraw("1000000000000", 200, 1, otherKey), DRAW_RECORD_SPACE) },
    ]);
    expect(await fetchProgramStats(connection as never, ACCOUNTS, 7)).toEqual({
      savers: 1,
      circles: 1,
      draws: 1,
      saved: usd(2),
      prizesPaid: usd(1),
      lastDrawAt: 100,
      updatedAt: 7,
    });
  });

  it("skips a record shorter than the slice", async () => {
    const connection = {
      getProgramAccounts: vi.fn(async (_programId: PublicKey, config: GetProgramAccountsConfig) =>
        config.dataSlice ? [{ pubkey: Keypair.generate().publicKey, account: { data: Buffer.alloc(0) } }] : [],
      ),
    };
    expect(await fetchProgramStats(connection as never, ACCOUNTS, 1)).toMatchObject({ circles: 0, draws: 0 });
  });

  it("refuses to scan with a missing discriminator", async () => {
    const connection = { getProgramAccounts: vi.fn(async () => []) };
    await expect(
      fetchProgramStats(connection as never, { ...ACCOUNTS, poolDiscriminator: new Uint8Array(0) }),
    ).rejects.toThrow(/discriminator/);
  });

  it("uses the IDL's discriminators", () => {
    const names = (IDL.accounts ?? []).map((a) => a.name);
    expect(names).toEqual(expect.arrayContaining(["Pool", "DrawRecord"]));
    expect(POOL_DISCRIMINATOR).toHaveLength(8);
    expect(DRAW_RECORD_DISCRIMINATOR).toHaveLength(8);
  });
});

describe("cachedLoader", () => {
  function clock(start = 0) {
    let t = start;
    return { now: () => t, advance: (ms: number) => (t += ms) };
  }

  it("serves one value per TTL and shares a refresh between concurrent callers", async () => {
    const c = clock();
    let n = 0;
    const load = vi.fn(async () => ++n);
    const get = cachedLoader(load, { ttlMs: 60_000, retryMs: 10_000, now: c.now });
    const [a, b] = await Promise.all([get(), get()]);
    expect(a.data).toBe(1);
    expect(b.data).toBe(1);
    expect(load).toHaveBeenCalledTimes(1);
    c.advance(59_999);
    expect((await get()).data).toBe(1);
    c.advance(1);
    expect((await get()).data).toBe(2);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("serves the last good value as stale after a failure and waits before retrying", async () => {
    const c = clock();
    let fail = false;
    const load = vi.fn(async () => {
      if (fail) throw new Error("429 Too Many Requests");
      return "fresh";
    });
    const get = cachedLoader(load, { ttlMs: 1_000, retryMs: 5_000, now: c.now });
    expect(await get()).toEqual({ data: "fresh", at: 0, stale: false });
    fail = true;
    c.advance(1_000);
    expect(await get()).toEqual({ data: "fresh", at: 0, stale: true });
    c.advance(4_999);
    expect(await get()).toMatchObject({ stale: true });
    expect(load).toHaveBeenCalledTimes(2);
    fail = false;
    c.advance(1);
    expect(await get()).toEqual({ data: "fresh", at: 6_000, stale: false });
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("throws when nothing was ever loaded, without retrying during the back-off", async () => {
    const c = clock();
    const load = vi.fn(async () => {
      throw new Error("rpc down");
    });
    const get = cachedLoader(load, { ttlMs: 1_000, retryMs: 5_000, now: c.now });
    await expect(get()).rejects.toThrow("rpc down");
    await expect(get()).rejects.toThrow("rpc down");
    expect(load).toHaveBeenCalledTimes(1);
  });
});

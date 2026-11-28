import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import bs58 from "bs58";
import { describe, expect, it } from "vitest";
import {
  bytesToHex,
  computeRandom,
  computeTicket,
  drawPreimage,
  hexToBytes,
  randomToU64,
  verifyDraw,
  walkSavers,
} from "./verifyDraw";

// Written by the program's test suite (docs/SPEC.md). Optional until it exists.
const VECTOR_PATH = fileURLToPath(new URL("../../docs/draw-test-vector.json", import.meta.url));
const hasVector = existsSync(VECTOR_PATH);

type TestVector = {
  slot_hash: string;
  pool: string;
  round: number;
  savers: { owner: string; balance: string }[];
  snapshot_total: string;
  random: string;
  ticket: string;
  winner_index: number;
};

const SLOT_HASH = hexToBytes("9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08");
// Deterministic 32-byte "pool" address for the self-consistency checks.
const POOL = bs58.encode(createHash("sha256").update("luckysave-test-pool").digest());
const owner = (n: number) => bs58.encode(createHash("sha256").update(`saver-${n}`).digest());

describe("draw test vector from the program suite", () => {
  it.runIf(hasVector)("reproduces random, ticket and winner_index exactly", () => {
    const v = JSON.parse(readFileSync(VECTOR_PATH, "utf8")) as TestVector;
    const result = verifyDraw({
      slotHash: v.slot_hash,
      pool: v.pool,
      round: v.round,
      snapshotTotal: v.snapshot_total,
      savers: v.savers,
      random: v.random,
      ticket: v.ticket,
      winnerIndex: v.winner_index,
    });
    expect(result.random.computedHex).toBe(v.random.toLowerCase());
    expect(result.ticket.computed).toBe(BigInt(v.ticket));
    expect(result.walk.winnerIndex).toBe(v.winner_index);
    expect(result.problems).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it.skipIf(hasVector)("vector file not present yet (docs/draw-test-vector.json); self-consistency tests below still run", () => {
    expect(hasVector).toBe(false);
  });
});

describe("verification algorithm self-consistency", () => {
  it("builds the 68-byte preimage as slot_hash || pool || u32_le(round)", () => {
    const pre = drawPreimage(SLOT_HASH, POOL, 258);
    expect(pre.length).toBe(68);
    expect(bytesToHex(pre.subarray(0, 32))).toBe(bytesToHex(SLOT_HASH));
    expect(bytesToHex(pre.subarray(32, 64))).toBe(bytesToHex(bs58.decode(POOL)));
    // 258 = 0x00000102 little-endian -> 02 01 00 00
    expect(bytesToHex(pre.subarray(64))).toBe("02010000");
  });

  it("matches Node's own sha256 over the same bytes", () => {
    const expected = createHash("sha256")
      .update(Buffer.concat([Buffer.from(SLOT_HASH), Buffer.from(bs58.decode(POOL)), Buffer.from([1, 0, 0, 0])]))
      .digest("hex");
    expect(bytesToHex(computeRandom(SLOT_HASH, POOL, 1))).toBe(expected);
  });

  it("reads the first 8 bytes as a little-endian u64", () => {
    const random = hexToBytes("0102030405060708" + "ff".repeat(24));
    expect(randomToU64(random)).toBe(BigInt("0x0807060504030201"));
    // all 0xff -> u64::MAX
    expect(randomToU64(hexToBytes("ff".repeat(32)))).toBe(BigInt("18446744073709551615"));
  });

  it("takes the ticket modulo snapshot_total", () => {
    const random = hexToBytes("e8030000000000000000000000000000000000000000000000000000000000aa"); // r = 1000
    expect(computeTicket(random, BigInt(60))).toBe(BigInt(1000 % 60));
    expect(() => computeTicket(random, BigInt(0))).toThrow();
  });

  it("walks the running sum with a strict greater-than", () => {
    const savers = [
      { owner: owner(0), balance: BigInt(10) },
      { owner: owner(1), balance: BigInt(20) },
      { owner: owner(2), balance: BigInt(30) },
    ];
    const winnerOf = (t: number) => walkSavers(savers, BigInt(t)).winnerIndex;
    expect(winnerOf(0)).toBe(0);
    expect(winnerOf(9)).toBe(0);
    expect(winnerOf(10)).toBe(1);
    expect(winnerOf(29)).toBe(1);
    expect(winnerOf(30)).toBe(2);
    expect(winnerOf(59)).toBe(2);
    expect(winnerOf(60)).toBeNull();
    const rows = walkSavers(savers, BigInt(15)).rows;
    expect(rows.map((r) => [r.rangeStart, r.rangeEnd, r.isWinner])).toEqual([
      [BigInt(0), BigInt(10), false],
      [BigInt(10), BigInt(30), true],
      [BigInt(30), BigInt(60), false],
    ]);
  });

  it("accepts an honest record and rejects tampered ones", () => {
    const savers = [
      { owner: owner(0), balance: BigInt(2_500_000) },
      { owner: owner(1), balance: BigInt(100_000) },
      { owner: owner(2), balance: BigInt(7_400_000) },
      { owner: owner(3), balance: BigInt(1_000_000) },
    ];
    const snapshotTotal = savers.reduce((a, s) => a + s.balance, BigInt(0));
    const random = computeRandom(SLOT_HASH, POOL, 7);
    const ticket = computeTicket(random, snapshotTotal);
    const winnerIndex = walkSavers(savers, ticket).winnerIndex!;
    const honest = {
      slotHash: SLOT_HASH,
      pool: POOL,
      round: 7,
      snapshotTotal,
      savers,
      random,
      ticket,
      winnerIndex,
      winner: savers[winnerIndex].owner,
    };
    expect(verifyDraw(honest).ok).toBe(true);
    expect(verifyDraw({ ...honest, round: 8 }).ok).toBe(false); // random no longer matches
    expect(verifyDraw({ ...honest, ticket: ticket + BigInt(1) }).ok).toBe(false);
    expect(verifyDraw({ ...honest, winnerIndex: (winnerIndex + 1) % savers.length }).ok).toBe(false);
    expect(verifyDraw({ ...honest, savers: [...savers].reverse() }).walk.winner).not.toBeUndefined();
  });

  it("reports (instead of throwing) a zero snapshot_total", () => {
    const result = verifyDraw({ slotHash: SLOT_HASH, pool: POOL, round: 1, snapshotTotal: 0, savers: [] });
    expect(result.ok).toBe(false);
    expect(result.ticket.computed).toBeNull();
  });
});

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
  producerVerdict,
  randomToU64,
  verifyDraw,
  walkSavers,
} from "./verifyDraw";

// Written by the program's test suite (`cargo test`, docs/SPEC.md) and committed with the repo,
// so this check always runs: the browser verifier must reproduce the program's draw exactly.
const VECTOR_PATH = fileURLToPath(new URL("../../docs/draw-test-vector.json", import.meta.url));

type TestVector = {
  slot_hash_a: string;
  slot_hash_b: string;
  pool: string;
  round: number;
  savers: { owner: string; balance: string }[];
  snapshot_total: string;
  random: string;
  ticket: string;
  winner_index: number;
};

const HASH_A = hexToBytes("9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08");
const HASH_B = hexToBytes("60303ae22b998861bce3b28f33eec1be758a213c86c93c076dbe9f558c11c752");
// Deterministic 32-byte "pool" address for the self-consistency checks.
const POOL = bs58.encode(createHash("sha256").update("luckysave-test-pool").digest());
const owner = (n: number) => bs58.encode(createHash("sha256").update(`saver-${n}`).digest());

describe("draw test vector from the program suite", () => {
  it("reproduces random, ticket and winner_index exactly", () => {
    expect(existsSync(VECTOR_PATH), `missing ${VECTOR_PATH}: run \`cargo test\` in the repo root`).toBe(true);
    const v = JSON.parse(readFileSync(VECTOR_PATH, "utf8")) as TestVector;
    // The vector's savers hold draw weights, and they sum to snapshot_total.
    expect(v.savers.reduce((sum, s) => sum + BigInt(s.balance), BigInt(0))).toBe(BigInt(v.snapshot_total));
    const result = verifyDraw({
      slotHashA: v.slot_hash_a,
      slotHashB: v.slot_hash_b,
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

  it("matches an independent SHA-256 over the vector's 100-byte preimage, hash A first", () => {
    const v = JSON.parse(readFileSync(VECTOR_PATH, "utf8")) as TestVector;
    const round = Buffer.alloc(4);
    round.writeUInt32LE(v.round);
    const preimage = Buffer.concat([
      Buffer.from(v.slot_hash_a, "hex"),
      Buffer.from(v.slot_hash_b, "hex"),
      Buffer.from(bs58.decode(v.pool)),
      round,
    ]);
    expect(preimage.length).toBe(100);
    const random = createHash("sha256").update(preimage).digest();
    expect(random.toString("hex")).toBe(v.random.toLowerCase());
    expect((random.readBigUInt64LE(0) % BigInt(v.snapshot_total)).toString()).toBe(v.ticket);
  });
});

describe("verification algorithm self-consistency", () => {
  it("builds the 100-byte preimage as slot_hash_a || slot_hash_b || pool || u32_le(round)", () => {
    const pre = drawPreimage(HASH_A, HASH_B, POOL, 258);
    expect(pre.length).toBe(100);
    expect(bytesToHex(pre.subarray(0, 32))).toBe(bytesToHex(HASH_A));
    expect(bytesToHex(pre.subarray(32, 64))).toBe(bytesToHex(HASH_B));
    expect(bytesToHex(pre.subarray(64, 96))).toBe(bytesToHex(bs58.decode(POOL)));
    // 258 = 0x00000102 little-endian -> 02 01 00 00
    expect(bytesToHex(pre.subarray(96))).toBe("02010000");
    expect(() => drawPreimage(HASH_A.subarray(1), HASH_B, POOL, 1)).toThrow(/slot_hash_a/);
    expect(() => drawPreimage(HASH_A, "abcd", POOL, 1)).toThrow(/slot_hash_b/);
  });

  it("matches Node's own sha256 over the same bytes, and both hashes count in order", () => {
    const expected = createHash("sha256")
      .update(Buffer.concat([Buffer.from(HASH_A), Buffer.from(HASH_B), Buffer.from(bs58.decode(POOL)), Buffer.from([1, 0, 0, 0])]))
      .digest("hex");
    expect(bytesToHex(computeRandom(HASH_A, HASH_B, POOL, 1))).toBe(expected);
    // Swapping A and B, or changing either hash, changes the random value.
    expect(bytesToHex(computeRandom(HASH_B, HASH_A, POOL, 1))).not.toBe(expected);
    expect(bytesToHex(computeRandom(HASH_A, HASH_A, POOL, 1))).not.toBe(expected);
    expect(bytesToHex(computeRandom(HASH_B, HASH_B, POOL, 1))).not.toBe(expected);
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
    const random = computeRandom(HASH_A, HASH_B, POOL, 7);
    const ticket = computeTicket(random, snapshotTotal);
    const winnerIndex = walkSavers(savers, ticket).winnerIndex!;
    const honest = {
      slotHashA: HASH_A,
      slotHashB: HASH_B,
      targetSlot: BigInt(1_000),
      hashSlotA: BigInt(1_001),
      hashSlotB: BigInt(1_009),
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
    expect(verifyDraw(honest).slots).toMatchObject({ followRule: true, sameBlock: false, slotBFrom: BigInt(1_008) });
    expect(verifyDraw({ ...honest, round: 8 }).ok).toBe(false); // random no longer matches
    expect(verifyDraw({ ...honest, slotHashB: HASH_A }).ok).toBe(false); // hash B swapped out
    expect(verifyDraw({ ...honest, slotHashA: HASH_B, slotHashB: HASH_A }).ok).toBe(false); // order matters
    expect(verifyDraw({ ...honest, ticket: ticket + BigInt(1) }).ok).toBe(false);
    expect(verifyDraw({ ...honest, winnerIndex: (winnerIndex + 1) % savers.length }).ok).toBe(false);
    expect(verifyDraw({ ...honest, savers: [...savers].reverse() }).walk.winner).not.toBeUndefined();
  });

  it("checks that the two blocks sit where the rule says", () => {
    const base = { slotHashA: HASH_A, slotHashB: HASH_B, pool: POOL, round: 1, snapshotTotal: 10, savers: [{ owner: owner(0), balance: 10 }] };
    // Without slots there is nothing to check.
    expect(verifyDraw(base).slots).toEqual({});
    // A at the target, B exactly 8 later: fine.
    expect(verifyDraw({ ...base, targetSlot: 50, hashSlotA: 50, hashSlotB: 58 }).slots.followRule).toBe(true);
    // A before the target, or B less than 8 slots after it: wrong.
    const early = verifyDraw({ ...base, targetSlot: 50, hashSlotA: 49, hashSlotB: 60 });
    expect(early.ok).toBe(false);
    expect(early.slots.followRule).toBe(false);
    expect(early.problems.join(" ")).toMatch(/Block A \(slot 49\) comes before the target slot 50/);
    expect(verifyDraw({ ...base, targetSlot: 50, hashSlotA: 51, hashSlotB: 57 }).problems.join(" ")).toMatch(/Block B \(slot 57\) comes before slot 58/);
    // No block in the 8 slots from the target: A and B are one block, with one hash.
    const one = verifyDraw({ ...base, slotHashB: HASH_A, targetSlot: 50, hashSlotA: 59, hashSlotB: 59 });
    expect(one.slots).toMatchObject({ followRule: true, sameBlock: true });
    expect(verifyDraw({ ...base, targetSlot: 50, hashSlotA: 59, hashSlotB: 59 }).problems.join(" ")).toMatch(/one block for both/);
  });

  it("says who contributed the randomness only as far as the record and the leader schedule show", () => {
    const v1 = "Va11111111111111111111111111111111111111111";
    const v2 = "Vb11111111111111111111111111111111111111111";
    expect(producerVerdict({ sameBlock: false }, { a: v1, b: v2 })).toBe("different");
    expect(producerVerdict({ sameBlock: false }, { a: v1, b: v1 })).toBe("same-producer");
    expect(producerVerdict({ sameBlock: true }, { a: v1, b: v1 })).toBe("same-block");
    expect(producerVerdict({ sameBlock: false }, { a: v1, b: null })).toBe("unknown");
    expect(producerVerdict({}, undefined)).toBe("unknown");
  });

  it("reports (instead of throwing) a zero snapshot_total", () => {
    const result = verifyDraw({ slotHashA: HASH_A, slotHashB: HASH_B, pool: POOL, round: 1, snapshotTotal: 0, savers: [] });
    expect(result.ok).toBe(false);
    expect(result.ticket.computed).toBeNull();
  });
});

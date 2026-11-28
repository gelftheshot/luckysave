import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { findFairDrawPda } from "./fair";
import {
  computeFairRandom,
  computeListHash,
  fairDrawToVerify,
  pickFairWinners,
  pickValue,
  TAMPER_FAKE_WALLET,
  tamperTest,
  verifyFair,
  verifyFairDraw,
  type FairDrawToVerify,
} from "./verifyFair";

/** Written by programs/luckysave/tests/test_fair.rs and checked by an independent Python implementation. */
type Vector = {
  fair_draw: string;
  organizer: string;
  draw_id: string;
  amount_per_winner: string;
  winners_wanted: number;
  target_slot: string;
  hash_slot_a: string;
  slot_hash_a: string;
  hash_slot_b: string;
  slot_hash_b: string;
  entrants: { wallet: string; via: number }[];
  list_hash: string;
  random: string;
  picks: { i: number; r: string; j: number; winner: number }[];
  winners: number[];
  winner_wallets: string[];
};
const vector = JSON.parse(readFileSync(new URL("../../docs/fair-draw-test-vector.json", import.meta.url), "utf8")) as Vector;

const sha = (...parts: Uint8Array[]) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
};
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

function fromVector(): FairDrawToVerify {
  return {
    fairDraw: vector.fair_draw,
    entrants: vector.entrants.map((e) => e.wallet),
    winnersWanted: vector.winners_wanted,
    slotHashA: vector.slot_hash_a,
    slotHashB: vector.slot_hash_b,
    targetSlot: vector.target_slot,
    hashSlotA: vector.hash_slot_a,
    hashSlotB: vector.hash_slot_b,
    listHash: vector.list_hash,
    random: vector.random,
    winners: vector.winners,
  };
}

describe("verifyFair against docs/fair-draw-test-vector.json", () => {
  it("derives the vector's FairDraw address from its organizer and draw id", () => {
    const pda = findFairDrawPda(new PublicKey(vector.organizer), BigInt(vector.draw_id));
    expect(pda.toBase58()).toBe(vector.fair_draw);
  });

  it("recomputes the list hash, the random value and every pick", () => {
    expect(hex(computeListHash(vector.entrants.map((e) => e.wallet)))).toBe(vector.list_hash);
    const random = computeFairRandom(vector.slot_hash_a, vector.slot_hash_b, vector.fair_draw, vector.list_hash);
    expect(hex(random)).toBe(vector.random);

    const { winners, steps } = pickFairWinners(random, vector.entrants.length, vector.winners_wanted);
    expect(winners).toEqual(vector.winners);
    expect(steps.map((s) => ({ i: s.i, r: s.r.toString(), j: s.j, winner: s.winner }))).toEqual(vector.picks);
    for (const s of steps) expect(pickValue(random, s.i)).toBe(s.r);
  });

  it("verifies the whole draw and explains each step", () => {
    const v = verifyFair(fromVector());
    expect(v.problems).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.complete).toBe(true);
    expect(v.list).toMatchObject({ count: 12, computedHex: vector.list_hash, onChainHex: vector.list_hash, matches: true });
    expect(v.random).toMatchObject({ computedHex: vector.random, matches: true, fairDrawBase58: vector.fair_draw });
    // The 128-byte preimage: hash A, hash B, the draw's address, the list hash.
    expect(v.random.preimageHex).toBe(
      vector.slot_hash_a + vector.slot_hash_b + hex(new PublicKey(vector.fair_draw).toBytes()) + vector.list_hash,
    );
    expect(v.picks).toMatchObject({ n: 12, k: 3, winners: vector.winners, wallets: vector.winner_wallets, distinct: true, matches: true });
    expect(v.picks.steps.map((s) => s.wallet)).toEqual(vector.winner_wallets);
    expect(v.slots).toMatchObject({ followRule: true, sameBlock: false, slotBFrom: BigInt(1016) });
    expect(v.producers.verdict).toBe("unknown");
    expect(verifyFair({ ...fromVector(), producers: { a: "LeaderA", b: "LeaderB" } }).producers).toEqual({
      a: "LeaderA",
      b: "LeaderB",
      verdict: "different",
    });
    expect(verifyFair({ ...fromVector(), producers: { a: "Same", b: "Same" } }).producers.verdict).toBe("same-producer");
  });

  it("follows the spec's formulas, written independently with node:crypto", () => {
    const wallets = vector.entrants.map((e) => new PublicKey(e.wallet).toBytes());
    const listHash = sha(...wallets);
    expect(hex(listHash)).toBe(vector.list_hash);
    const random = sha(
      Buffer.from(vector.slot_hash_a, "hex"),
      Buffer.from(vector.slot_hash_b, "hex"),
      new PublicKey(vector.fair_draw).toBytes(),
      listHash,
    );
    expect(hex(random)).toBe(vector.random);
    const i = new Uint8Array(4);
    new DataView(i.buffer).setUint32(0, 2, true);
    const r2 = Buffer.from(sha(random, i)).readBigUInt64LE(0);
    expect(r2.toString()).toBe(vector.picks[2].r);
  });

  it("reads a FairDraw account view, comparing stored values only once they exist", () => {
    const view = {
      address: vector.fair_draw,
      entrants: vector.entrants,
      winnersWanted: vector.winners_wanted,
      slotHashA: Buffer.from(vector.slot_hash_a, "hex"),
      slotHashB: Buffer.from(vector.slot_hash_b, "hex"),
      targetSlot: BigInt(vector.target_slot),
      hashSlotA: BigInt(vector.hash_slot_a),
      hashSlotB: BigInt(vector.hash_slot_b),
      listHash: Buffer.from(vector.list_hash, "hex"),
      random: Buffer.from(vector.random, "hex"),
      winners: vector.winners,
      committedAt: 1_800_000_000,
      revealedAt: 1_800_000_010,
    };
    const v = verifyFairDraw(view, { a: "A", b: "B" });
    expect(v).toMatchObject({ ok: true, complete: true, producers: { verdict: "different" } });

    // Locked but not revealed: only the list hash can be compared.
    const locked = verifyFairDraw({ ...view, revealedAt: 0, random: new Uint8Array(32), winners: [] });
    expect(locked).toMatchObject({ ok: true, complete: false, list: { matches: true } });
    expect(locked.random.matches).toBeUndefined();
    expect(fairDrawToVerify({ ...view, committedAt: 0, revealedAt: 0 }).listHash).toBeUndefined();
  });
});

describe("tampering is caught", () => {
  it("one applicant added after the lock changes the list hash, the random value and the picks", () => {
    const t = tamperTest(fromVector());
    expect(t.fakeWallet).toBe(TAMPER_FAKE_WALLET);
    expect(t.count).toBe(13);
    expect(t.lockedListHashHex).toBe(vector.list_hash);
    expect(t.listHashHex).not.toBe(vector.list_hash);
    expect(t.listHashMatches).toBe(false);
    expect(t.randomHex).not.toBe(vector.random);
    expect(t.realWinners).toEqual(vector.winners);
    expect(t.realWallets).toEqual(vector.winner_wallets);
    expect(t.winners).toHaveLength(3);
    expect(t.winnersMatch).toBe(false);
    expect(t.verification.ok).toBe(false);
    expect(t.verification.list.matches).toBe(false);
    expect(t.verification.random.matches).toBe(false);
    expect(t.verification.problems.join(" ")).toMatch(/list changed after the lock/);
  });

  it("still fails when the stored values are not given (compared with the honest list)", () => {
    const t = tamperTest({ ...fromVector(), listHash: undefined, random: undefined, winners: undefined });
    expect(t.listHashMatches).toBe(false);
    expect(t.verification.ok).toBe(false);
    expect(t.realWinners).toEqual(vector.winners);
  });

  it("catches a reordered or shortened list, a swapped hash and edited winners", () => {
    const base = fromVector();
    const reordered = verifyFair({ ...base, entrants: [...base.entrants].reverse() });
    expect(reordered.list.matches).toBe(false);
    expect(reordered.ok).toBe(false);
    expect(verifyFair({ ...base, entrants: base.entrants.slice(1) }).list.matches).toBe(false);
    expect(verifyFair({ ...base, slotHashA: base.slotHashB, slotHashB: base.slotHashA }).random.matches).toBe(false);
    const edited = verifyFair({ ...base, winners: [6, 11, 8] });
    expect(edited.picks.matches).toBe(false);
    expect(edited.problems).toContain("The recomputed recipients differ from the ones stored on chain.");
    // Block B must come at least 8 slots after the target.
    const early = verifyFair({ ...base, hashSlotB: BigInt(vector.target_slot) + BigInt(3) });
    expect(early.slots.followRule).toBe(false);
    expect(early.ok).toBe(false);
  });
});

describe("the picks", () => {
  it("are distinct, in range, and everyone is picked when there are no more applicants than grants", () => {
    for (let n = 1; n <= 30; n++) {
      for (const wanted of [1, 3, 7, 20]) {
        const random = sha(Buffer.from(`fair picks ${n} ${wanted}`));
        const { winners } = pickFairWinners(random, n, wanted);
        expect(winners).toHaveLength(Math.min(n, wanted));
        expect(new Set(winners).size).toBe(winners.length);
        expect(winners.every((w) => w >= 0 && w < n)).toBe(true);
      }
    }
    const random = new Uint8Array(32).fill(0xab);
    expect(pickFairWinners(random, 12, 20).winners.sort((a, b) => a - b)).toEqual(Array.from({ length: 12 }, (_, i) => i));
    // A longer prefix extends a shorter one: pick i never depends on k.
    expect(pickFairWinners(random, 200, 5).winners).toEqual(pickFairWinners(random, 200, 20).winners.slice(0, 5));
    expect(pickFairWinners(random, 0, 3).winners).toEqual([]);
  });

  it("matches the program's known answer for pick_value", () => {
    // programs/luckysave/src/fair.rs: fair_random_and_pick_values_match_known_answers.
    const range = (from: number) => Uint8Array.from({ length: 32 }, (_, i) => i + from);
    const random = computeFairRandom(range(0), range(32), range(64), range(96));
    expect(hex(random)).toBe("471fb943aa23c511f6f72f8d1652d9c880cfa392ad80503120547703e56a2be5");
    expect(pickValue(random, 0)).toBe(BigInt("5308489581662170294"));
  });

  it("rejects malformed input", () => {
    expect(() => computeListHash(["not a key"])).toThrow(/applicant 0/);
    expect(() => computeFairRandom("abcd", vector.slot_hash_b, vector.fair_draw, vector.list_hash)).toThrow(/32 bytes/);
    expect(() => pickFairWinners(vector.random, 70_000, 3)).toThrow(/u16/);
  });
});

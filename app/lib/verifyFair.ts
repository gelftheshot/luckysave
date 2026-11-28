/**
 * Independent re-computation of a Fair Grants draw (docs/SPEC.md "Fair
 * Grants", "Verification algorithm"). It must match programs/luckysave/src/fair.rs
 * byte for byte:
 *
 *   1. list_hash = sha256(wallet_0 || ... || wallet_{n-1})   the locked applicant
 *      wallets (32 bytes each) in list order; `via` is not hashed
 *   2. random    = sha256(slot_hash_a || slot_hash_b || fair_draw || list_hash)
 *      a 128-byte preimage, hash A first
 *   3. k = min(winners_wanted, n) picks by a partial Fisher-Yates shuffle of
 *      perm = [0, 1, ..., n-1]: for i in 0..k,
 *        r_i = u64_le(sha256(random || u32_le(i))[0..8])
 *        j   = i + r_i % (n - i);  swap perm[i] and perm[j];  recipient i = perm[i]
 *
 * The random value is recomputed from the list hash of the stored list, so a
 * list changed after the lock (one name added) changes the hash, the random
 * value and the picks: tamperTest() shows exactly that.
 *
 * Reuses from lib/verifyDraw.ts only what matches fair.rs exactly: hex
 * helpers, u32_le, u64_le of the first 8 bytes and producerVerdict. Save &
 * Win's computeRandom (pool || u32_le(round)) is a different preimage.
 *
 * Pure and synchronous (noble sha256): the same in the browser, in route
 * handlers and in unit tests.
 */
import { sha256 } from "@noble/hashes/sha2";
import bs58 from "bs58";
import { LEADER_GAP_SLOTS } from "./constants";
import type { FairDrawView } from "./fair";
import { bytesToHex, hexToBytes, producerVerdict, randomToU64, u32LeBytes, type ProducerVerdict } from "./verifyDraw";

type Num = bigint | string | number;
/** 32 bytes, or 64 hex characters. */
type Hash32 = Uint8Array | string;
/** A public key: base58, or its 32 raw bytes. */
type Key = string | Uint8Array;

export type FairDrawToVerify = {
  /** The FairDraw address (base58 or 32 bytes): part of the random preimage. */
  fairDraw: Key;
  /** The locked applicant wallets, in list order. */
  entrants: Key[];
  winnersWanted: number;
  /** Hash A: the first block at or after the target slot. */
  slotHashA: Hash32;
  /** Hash B: the first block at or after target slot + LEADER_GAP_SLOTS. */
  slotHashB: Hash32;
  /** Where the hashes came from: checked against the rule when all three are given. */
  targetSlot?: Num;
  hashSlotA?: Num;
  hashSlotB?: Num;
  /** Values stored on chain, compared with the recomputation when given. */
  listHash?: Hash32;
  random?: Hash32;
  winners?: number[];
  /** Who produced blocks A and B (lib/program.ts fetchBlockProducers), when known. */
  producers?: { a: string | null; b: string | null } | null;
};

export type FairPickStep = {
  i: number;
  /** sha256(random || u32_le(i)), hex. */
  hashHex: string;
  /** u64_le of the hash's first 8 bytes. */
  r: bigint;
  /** n - i: applicants not picked yet. */
  remaining: number;
  /** r mod (n - i). */
  offset: number;
  /** i + offset: the list position swapped into place i. */
  j: number;
  /** The applicant picked: an index into the list. */
  winner: number;
  wallet: string;
};

export type FairVerification = {
  /** No problem found. Read together with `complete`: an unrevealed draw has nothing to compare yet. */
  ok: boolean;
  /** The stored list hash, random value and winners were all given and compared. */
  complete: boolean;
  problems: string[];
  /** Step 1: the locked list and its fingerprint. */
  list: {
    count: number;
    wallets: string[];
    computedHex: string;
    onChainHex?: string;
    matches?: boolean;
  };
  /** Step 2: the random value. */
  random: {
    slotHashAHex: string;
    slotHashBHex: string;
    fairDrawBase58: string;
    fairDrawHex: string;
    /** The recomputed list hash: the one this preimage uses. */
    listHashHex: string;
    preimageHex: string;
    computedHex: string;
    onChainHex?: string;
    matches?: boolean;
  };
  /** Step 3: the picks. */
  picks: {
    n: number;
    winnersWanted: number;
    /** min(winnersWanted, n). */
    k: number;
    steps: FairPickStep[];
    winners: number[];
    wallets: string[];
    /** Always true for this algorithm; checked anyway. */
    distinct: boolean;
    onChainWinners?: number[];
    matches?: boolean;
  };
  /** Where the two block hashes came from (empty when the slots were not given). */
  slots: {
    targetSlot?: bigint;
    hashSlotA?: bigint;
    hashSlotB?: bigint;
    /** The first slot block B may come from: target slot + LEADER_GAP_SLOTS. */
    slotBFrom?: bigint;
    followRule?: boolean;
    /** A and B are one block: no block was produced in the 8 slots from the target. */
    sameBlock?: boolean;
  };
  producers: { a: string | null; b: string | null; verdict: ProducerVerdict };
};

// ---------- byte helpers ----------

function keyBytes(value: Key, name: string): Uint8Array {
  let bytes: Uint8Array;
  try {
    bytes = typeof value === "string" ? bs58.decode(value) : value;
  } catch {
    throw new Error(`${name} is not a valid base58 public key`);
  }
  if (bytes.length !== 32) throw new Error(`${name} must be a 32-byte public key`);
  return bytes;
}

function hash32(value: Hash32, name: string): Uint8Array {
  const bytes = typeof value === "string" ? hexToBytes(value) : value;
  if (bytes.length !== 32) throw new Error(`${name} must be 32 bytes`);
  return bytes;
}

const toBigInt = (value: Num) => (typeof value === "bigint" ? value : BigInt(value));

// ---------- the algorithm ----------

/** Step 1: sha256 of the wallets (32 bytes each) in list order. */
export function computeListHash(wallets: Key[]): Uint8Array {
  const preimage = new Uint8Array(32 * wallets.length);
  wallets.forEach((w, i) => preimage.set(keyBytes(w, `applicant ${i}`), 32 * i));
  return sha256(preimage);
}

/** slot_hash_a (32) || slot_hash_b (32) || fair_draw (32) || list_hash (32) = 128 bytes. */
export function fairRandomPreimage(slotHashA: Hash32, slotHashB: Hash32, fairDraw: Key, listHash: Hash32): Uint8Array {
  const out = new Uint8Array(128);
  out.set(hash32(slotHashA, "slot_hash_a"), 0);
  out.set(hash32(slotHashB, "slot_hash_b"), 32);
  out.set(keyBytes(fairDraw, "fair_draw"), 64);
  out.set(hash32(listHash, "list_hash"), 96);
  return out;
}

/** Step 2: random = sha256(slot_hash_a || slot_hash_b || fair_draw || list_hash). */
export function computeFairRandom(slotHashA: Hash32, slotHashB: Hash32, fairDraw: Key, listHash: Hash32): Uint8Array {
  return sha256(fairRandomPreimage(slotHashA, slotHashB, fairDraw, listHash));
}

/** sha256(random || u32_le(i)): the 36-byte preimage behind pick i. */
function pickHash(random: Uint8Array, i: number): Uint8Array {
  const preimage = new Uint8Array(36);
  preimage.set(random, 0);
  preimage.set(u32LeBytes(i), 32);
  return sha256(preimage);
}

/** r_i = u64_le(sha256(random || u32_le(i))[0..8]) (program `pick_value`). */
export function pickValue(random: Hash32, i: number): bigint {
  return randomToU64(pickHash(hash32(random, "random"), i));
}

/**
 * Step 3: min(winnersWanted, n) distinct applicant indexes by a partial
 * Fisher-Yates shuffle of 0..n, with every step (program `pick_winners`).
 */
export function pickFairWinners(
  random: Hash32,
  n: number,
  winnersWanted: number,
): { winners: number[]; steps: Omit<FairPickStep, "wallet">[] } {
  if (!Number.isInteger(n) || n < 0 || n > 0xffff) throw new Error("the applicant count must be a u16");
  if (!Number.isInteger(winnersWanted) || winnersWanted < 0) throw new Error("winners_wanted must be a whole number");
  const rand = hash32(random, "random");
  const k = Math.min(winnersWanted, n);
  const perm = Array.from({ length: n }, (_, i) => i);
  const winners: number[] = [];
  const steps: Omit<FairPickStep, "wallet">[] = [];
  for (let i = 0; i < k; i++) {
    const hash = pickHash(rand, i);
    const r = randomToU64(hash);
    const remaining = n - i;
    const offset = Number(r % BigInt(remaining));
    const j = i + offset;
    [perm[i], perm[j]] = [perm[j], perm[i]];
    winners.push(perm[i]);
    steps.push({ i, hashHex: bytesToHex(hash), r, remaining, offset, j, winner: perm[i] });
  }
  return { winners, steps };
}

/** The draw's slots against the rule: target <= A <= B, B >= target + 8; one block only if no block came in between. */
function checkSlots(input: FairDrawToVerify, hashA: Uint8Array, hashB: Uint8Array, problems: string[]): FairVerification["slots"] {
  if (input.targetSlot === undefined || input.hashSlotA === undefined || input.hashSlotB === undefined) return {};
  const targetSlot = toBigInt(input.targetSlot);
  const hashSlotA = toBigInt(input.hashSlotA);
  const hashSlotB = toBigInt(input.hashSlotB);
  const slotBFrom = targetSlot + BigInt(LEADER_GAP_SLOTS);
  const sameBlock = hashSlotA === hashSlotB;
  const before = problems.length;
  if (hashSlotA < targetSlot) problems.push(`Block A (slot ${hashSlotA}) comes before the target slot ${targetSlot}.`);
  if (hashSlotB < slotBFrom) problems.push(`Block B (slot ${hashSlotB}) comes before slot ${slotBFrom}.`);
  if (hashSlotA > hashSlotB) problems.push("Block A comes after block B.");
  if (sameBlock && bytesToHex(hashA) !== bytesToHex(hashB)) {
    problems.push("The draw names one block for both hashes but stores two different hashes.");
  }
  return { targetSlot, hashSlotA, hashSlotB, slotBFrom, followRule: problems.length === before, sameBlock };
}

/** Recomputes every step and compares it with the values stored on chain. */
export function verifyFair(input: FairDrawToVerify): FairVerification {
  const problems: string[] = [];
  const hashA = hash32(input.slotHashA, "slot_hash_a");
  const hashB = hash32(input.slotHashB, "slot_hash_b");
  const fairDrawBytes = keyBytes(input.fairDraw, "fair_draw");
  const wallets = input.entrants.map((w, i) => bs58.encode(keyBytes(w, `applicant ${i}`)));

  // Step 1: the list's fingerprint.
  const listHash = computeListHash(wallets);
  const listHex = bytesToHex(listHash);
  const onChainListHex = input.listHash !== undefined ? bytesToHex(hash32(input.listHash, "list_hash")) : undefined;
  const listMatches = onChainListHex !== undefined ? onChainListHex === listHex : undefined;
  if (listMatches === false) {
    problems.push("The applicant list does not match the fingerprint locked on chain: the list changed after the lock.");
  }

  // Step 2: the random value, from the recomputed list hash.
  const slots = checkSlots(input, hashA, hashB, problems);
  const preimage = fairRandomPreimage(hashA, hashB, fairDrawBytes, listHash);
  const random = sha256(preimage);
  const randomHex = bytesToHex(random);
  const onChainRandomHex = input.random !== undefined ? bytesToHex(hash32(input.random, "random")) : undefined;
  const randomMatches = onChainRandomHex !== undefined ? onChainRandomHex === randomHex : undefined;
  if (randomMatches === false) problems.push("The recomputed random value differs from the one stored on chain.");

  // Step 3: the picks.
  const { winners, steps } = pickFairWinners(random, wallets.length, input.winnersWanted);
  const distinct = new Set(winners).size === winners.length;
  if (!distinct) problems.push("Two picks name the same applicant.");
  const onChainWinners = input.winners;
  const winnersMatch =
    onChainWinners !== undefined
      ? onChainWinners.length === winners.length && onChainWinners.every((w, i) => w === winners[i])
      : undefined;
  if (winnersMatch === false) problems.push("The recomputed recipients differ from the ones stored on chain.");

  return {
    ok: problems.length === 0,
    complete: listMatches !== undefined && randomMatches !== undefined && winnersMatch !== undefined,
    problems,
    list: { count: wallets.length, wallets, computedHex: listHex, onChainHex: onChainListHex, matches: listMatches },
    random: {
      slotHashAHex: bytesToHex(hashA),
      slotHashBHex: bytesToHex(hashB),
      fairDrawBase58: bs58.encode(fairDrawBytes),
      fairDrawHex: bytesToHex(fairDrawBytes),
      listHashHex: listHex,
      preimageHex: bytesToHex(preimage),
      computedHex: randomHex,
      onChainHex: onChainRandomHex,
      matches: randomMatches,
    },
    picks: {
      n: wallets.length,
      winnersWanted: input.winnersWanted,
      k: winners.length,
      steps: steps.map((s) => ({ ...s, wallet: wallets[s.winner] })),
      winners,
      wallets: winners.map((w) => wallets[w]),
      distinct,
      onChainWinners,
      matches: winnersMatch,
    },
    slots,
    producers: {
      a: input.producers?.a ?? null,
      b: input.producers?.b ?? null,
      verdict: producerVerdict(slots, input.producers),
    },
  };
}

/** What verifyFair needs from a FairDraw account. Stored values are compared only once they exist. */
export function fairDrawToVerify(
  draw: Pick<
    FairDrawView,
    | "address"
    | "entrants"
    | "winnersWanted"
    | "slotHashA"
    | "slotHashB"
    | "targetSlot"
    | "hashSlotA"
    | "hashSlotB"
    | "listHash"
    | "random"
    | "winners"
    | "committedAt"
    | "revealedAt"
  >,
  producers?: { a: string | null; b: string | null } | null,
): FairDrawToVerify {
  const revealed = draw.revealedAt > 0;
  return {
    fairDraw: draw.address,
    entrants: draw.entrants.map((e) => e.wallet),
    winnersWanted: draw.winnersWanted,
    slotHashA: draw.slotHashA,
    slotHashB: draw.slotHashB,
    ...(revealed ? { targetSlot: draw.targetSlot, hashSlotA: draw.hashSlotA, hashSlotB: draw.hashSlotB } : {}),
    ...(draw.committedAt > 0 ? { listHash: draw.listHash } : {}),
    ...(revealed ? { random: draw.random, winners: draw.winners } : {}),
    producers,
  };
}

/** verifyFair on a FairDraw account (check `complete`: it is false until the recipients are picked). */
export function verifyFairDraw(
  draw: Parameters<typeof fairDrawToVerify>[0],
  producers?: { a: string | null; b: string | null } | null,
): FairVerification {
  return verifyFair(fairDrawToVerify(draw, producers));
}

// ---------- tamper test ----------

/** A made-up applicant (base58 of sha256 of a fixed label): nobody holds its key. */
export const TAMPER_FAKE_WALLET = bs58.encode(sha256(new TextEncoder().encode("LuckySave tamper test: one extra applicant")));

export type TamperResult = {
  /** The applicant added after the lock. */
  fakeWallet: string;
  /** Applicants on the tampered list (one more than the locked list). */
  count: number;
  /** The tampered list's fingerprint, and the locked one it is compared with. */
  listHashHex: string;
  lockedListHashHex: string;
  listHashMatches: boolean;
  /** The random value and picks the tampered list would give. */
  randomHex: string;
  winners: number[];
  wallets: string[];
  /** The recipients picked on chain (or, when not given, from the honest list). */
  realWinners: number[];
  realWallets: string[];
  winnersMatch: boolean;
  /** The full check of the tampered list: it fails. */
  verification: FairVerification;
};

/**
 * "What if someone slipped one more name in after the lock?" Appends one fake
 * applicant and re-runs the whole check: the list fingerprint no longer
 * matches the one locked on chain, and the random value and the picks change.
 */
export function tamperTest(input: FairDrawToVerify, fakeWallet: string = TAMPER_FAKE_WALLET): TamperResult {
  const honest = verifyFair(input);
  // Compare with the values locked on chain, or with the honest list's when they were not given.
  const verification = verifyFair({
    ...input,
    entrants: [...input.entrants, fakeWallet],
    listHash: input.listHash ?? honest.list.computedHex,
    random: input.random ?? honest.random.computedHex,
    winners: input.winners ?? honest.picks.winners,
  });
  const lockedListHashHex = honest.list.onChainHex ?? honest.list.computedHex;
  const realWinners = input.winners ?? honest.picks.winners;
  const realWallets = realWinners.map((w) => honest.list.wallets[w] ?? "");
  const winners = verification.picks.winners;
  return {
    fakeWallet: bs58.encode(keyBytes(fakeWallet, "fake applicant")),
    count: verification.list.count,
    listHashHex: verification.list.computedHex,
    lockedListHashHex,
    listHashMatches: verification.list.computedHex === lockedListHashHex,
    randomHex: verification.random.computedHex,
    winners,
    wallets: verification.picks.wallets,
    realWinners,
    realWallets,
    winnersMatch: realWinners.length === winners.length && realWinners.every((w, i) => w === winners[i]),
    verification,
  };
}

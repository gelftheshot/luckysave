/**
 * Independent re-computation of a LuckySave draw (docs/SPEC.md, "Verification
 * algorithm"). It must match the on-chain program byte for byte:
 *
 *   1. random = sha256(slot_hash_a[32] || slot_hash_b[32] || pool_pubkey[32] || u32_le(round))
 *      a 100-byte preimage, hash A first
 *   2. r      = u64_le(random[0..8]);  ticket = r % snapshot_total
 *   3. walk the saver snapshot in order with a running sum; the winner is the
 *      first index whose running sum is strictly greater than ticket.
 *
 * Hash A is the first block at or after the draw's target slot, and hash B the
 * first block at or after target slot + LEADER_GAP_SLOTS (8). The program reads
 * both from the SlotHashes sysvar itself. When the record's slots are given,
 * the verifier also checks that they follow that rule.
 *
 * Pure and synchronous (noble sha256), so it runs the same in the browser,
 * in route handlers and in unit tests.
 */
import { sha256 } from "@noble/hashes/sha2";
import bs58 from "bs58";
import { LEADER_GAP_SLOTS } from "./constants";

export type SaverInput = { owner: string; balance: bigint | string | number };

type Num = bigint | string | number;

export type DrawToVerify = {
  /** Hash A, 32 bytes or 64 hex chars: the first block at or after the target slot. */
  slotHashA: Uint8Array | string;
  /** Hash B: the first block at or after target slot + LEADER_GAP_SLOTS. */
  slotHashB: Uint8Array | string;
  /** Pool address: base58 string or its 32 raw bytes. */
  pool: string | Uint8Array;
  /** The round this draw completed (u32). */
  round: number;
  snapshotTotal: Num;
  savers: SaverInput[];
  /** Where the hashes came from. Checked against the rule when all three are given. */
  targetSlot?: Num;
  hashSlotA?: Num;
  hashSlotB?: Num;
  /** Values stored on chain, compared against the recomputation when given. */
  random?: Uint8Array | string;
  ticket?: Num;
  winnerIndex?: number;
  winner?: string;
};

export type WalkRow = {
  index: number;
  owner: string;
  balance: bigint;
  /** Running sum before this saver (inclusive lower bound of its tickets). */
  rangeStart: bigint;
  /** Running sum after this saver (exclusive upper bound). */
  rangeEnd: bigint;
  isWinner: boolean;
};

export type DrawVerification = {
  ok: boolean;
  problems: string[];
  inputs: {
    slotHashAHex: string;
    slotHashBHex: string;
    poolBase58: string;
    poolHex: string;
    round: number;
    roundLeHex: string;
    preimageHex: string;
  };
  slots: {
    targetSlot?: bigint;
    hashSlotA?: bigint;
    hashSlotB?: bigint;
    /** The first slot hash B may come from: target slot + LEADER_GAP_SLOTS. */
    slotBFrom?: bigint;
    /** Both blocks sit where the rule says (undefined when the slots were not given). */
    followRule?: boolean;
    /** A and B are the same block: no block was produced in the 8 slots from the target. */
    sameBlock?: boolean;
  };
  random: { computedHex: string; onChainHex?: string; matches?: boolean };
  ticket: {
    firstEightHex: string;
    r: bigint;
    snapshotTotal: bigint;
    computed: bigint | null;
    onChain?: bigint;
    matches?: boolean;
  };
  walk: {
    rows: WalkRow[];
    saversTotal: bigint;
    totalMatchesSnapshot: boolean;
    winnerIndex: number | null;
    winner: string | null;
    onChainWinnerIndex?: number;
    matchesIndex?: boolean;
    onChainWinner?: string;
    matchesWinner?: boolean;
  };
};

// ---------- byte helpers ----------

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/i, "");
  if (clean.length % 2 !== 0 || /[^0-9a-f]/i.test(clean)) throw new Error("invalid hex string");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function toBytes(value: Uint8Array | string): Uint8Array {
  return typeof value === "string" ? hexToBytes(value) : value;
}

function toBigInt(value: Num): bigint {
  return typeof value === "bigint" ? value : BigInt(value);
}

function hash32(value: Uint8Array | string, name: string): Uint8Array {
  const bytes = toBytes(value);
  if (bytes.length !== 32) throw new Error(`${name} must be 32 bytes`);
  return bytes;
}

export function poolToBytes(pool: string | Uint8Array): Uint8Array {
  const bytes = typeof pool === "string" ? bs58.decode(pool) : pool;
  if (bytes.length !== 32) throw new Error("pool must be a 32-byte public key");
  return bytes;
}

export function u32LeBytes(round: number): Uint8Array {
  if (!Number.isInteger(round) || round < 0 || round > 0xffffffff) throw new Error("round must be a u32");
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, round, true);
  return out;
}

// ---------- the algorithm ----------

/** slot_hash_a (32) || slot_hash_b (32) || pool (32) || u32_le(round) (4) = 100 bytes. */
export function drawPreimage(
  slotHashA: Uint8Array | string,
  slotHashB: Uint8Array | string,
  pool: string | Uint8Array,
  round: number,
): Uint8Array {
  const out = new Uint8Array(100);
  out.set(hash32(slotHashA, "slot_hash_a"), 0);
  out.set(hash32(slotHashB, "slot_hash_b"), 32);
  out.set(poolToBytes(pool), 64);
  out.set(u32LeBytes(round), 96);
  return out;
}

export function computeRandom(
  slotHashA: Uint8Array | string,
  slotHashB: Uint8Array | string,
  pool: string | Uint8Array,
  round: number,
): Uint8Array {
  return sha256(drawPreimage(slotHashA, slotHashB, pool, round));
}

/** u64::from_le_bytes(random[0..8]). */
export function randomToU64(random: Uint8Array): bigint {
  if (random.length < 8) throw new Error("random must have at least 8 bytes");
  return new DataView(random.buffer, random.byteOffset, 8).getBigUint64(0, true);
}

export function computeTicket(random: Uint8Array, snapshotTotal: bigint): bigint {
  if (snapshotTotal <= BigInt(0)) throw new Error("snapshot_total must be greater than zero");
  return randomToU64(random) % snapshotTotal;
}

/** Running-sum walk: the first index whose running sum exceeds the ticket wins. */
export function walkSavers(savers: SaverInput[], ticket: bigint): { rows: WalkRow[]; winnerIndex: number | null } {
  let running = BigInt(0);
  let winnerIndex: number | null = null;
  const rows: WalkRow[] = savers.map((s, index) => {
    const balance = toBigInt(s.balance);
    const rangeStart = running;
    running += balance;
    const isWinner = winnerIndex === null && running > ticket;
    if (isWinner) winnerIndex = index;
    return { index, owner: s.owner, balance, rangeStart, rangeEnd: running, isWinner };
  });
  return { rows, winnerIndex };
}

/**
 * The record's slots against the rule: A is the first block at or after the
 * target slot, B the first at or after target + LEADER_GAP_SLOTS, so
 * target <= A <= B and B >= target + 8. A and B are one block only when no
 * block was produced in the 8 slots from the target.
 */
function checkSlots(
  draw: DrawToVerify,
  hashA: Uint8Array,
  hashB: Uint8Array,
  problems: string[],
): DrawVerification["slots"] {
  if (draw.targetSlot === undefined || draw.hashSlotA === undefined || draw.hashSlotB === undefined) return {};
  const targetSlot = toBigInt(draw.targetSlot);
  const hashSlotA = toBigInt(draw.hashSlotA);
  const hashSlotB = toBigInt(draw.hashSlotB);
  const slotBFrom = targetSlot + BigInt(LEADER_GAP_SLOTS);
  const sameBlock = hashSlotA === hashSlotB;
  const before = problems.length;
  if (hashSlotA < targetSlot) problems.push(`Block A (slot ${hashSlotA}) comes before the target slot ${targetSlot}.`);
  if (hashSlotB < slotBFrom) problems.push(`Block B (slot ${hashSlotB}) comes before slot ${slotBFrom}.`);
  if (hashSlotA > hashSlotB) problems.push("Block A comes after block B.");
  if (sameBlock && bytesToHex(hashA) !== bytesToHex(hashB)) {
    problems.push("The record names one block for both hashes but stores two different hashes.");
  }
  return { targetSlot, hashSlotA, hashSlotB, slotBFrom, followRule: problems.length === before, sameBlock };
}

export type ProducerVerdict =
  /** Blocks A and B were made by two different validators. */
  | "different"
  /** One validator led both windows this time. */
  | "same-producer"
  /** No block was made in the 8 slots from the target, so A and B are one block. */
  | "same-block"
  /** The leader schedule is not available (an old draw, or the RPC refused). */
  | "unknown";

/** What the draw's two blocks say about who contributed its randomness. */
export function producerVerdict(
  slots: Pick<DrawVerification["slots"], "sameBlock">,
  producers: { a: string | null; b: string | null } | null | undefined,
): ProducerVerdict {
  if (slots.sameBlock) return "same-block";
  if (!producers?.a || !producers.b) return "unknown";
  return producers.a === producers.b ? "same-producer" : "different";
}

/** Recomputes every step and compares it with the values stored on chain. */
export function verifyDraw(draw: DrawToVerify): DrawVerification {
  const problems: string[] = [];
  const hashA = hash32(draw.slotHashA, "slot_hash_a");
  const hashB = hash32(draw.slotHashB, "slot_hash_b");
  const poolBytes = poolToBytes(draw.pool);
  const poolBase58 = typeof draw.pool === "string" ? draw.pool : bs58.encode(draw.pool);
  const snapshotTotal = toBigInt(draw.snapshotTotal);

  const slots = checkSlots(draw, hashA, hashB, problems);

  const preimage = drawPreimage(hashA, hashB, poolBytes, draw.round);
  const random = sha256(preimage);
  const randomHex = bytesToHex(random);

  const onChainRandomHex = draw.random !== undefined ? bytesToHex(toBytes(draw.random)) : undefined;
  const randomMatches = onChainRandomHex !== undefined ? onChainRandomHex === randomHex : undefined;
  if (randomMatches === false) problems.push("The recomputed random value differs from the one stored on chain.");

  const r = randomToU64(random);
  let ticket: bigint | null = null;
  if (snapshotTotal > BigInt(0)) {
    ticket = r % snapshotTotal;
  } else {
    problems.push("snapshot_total is zero, so no ticket can be drawn.");
  }
  const onChainTicket = draw.ticket !== undefined ? toBigInt(draw.ticket) : undefined;
  const ticketMatches = onChainTicket !== undefined && ticket !== null ? onChainTicket === ticket : undefined;
  if (ticketMatches === false) problems.push("The recomputed ticket differs from the one stored on chain.");

  const { rows, winnerIndex } = ticket !== null ? walkSavers(draw.savers, ticket) : { rows: [], winnerIndex: null };
  const saversTotal = draw.savers.reduce((sum, s) => sum + toBigInt(s.balance), BigInt(0));
  const totalMatchesSnapshot = saversTotal === snapshotTotal;
  if (!totalMatchesSnapshot) problems.push("The saver balances do not add up to snapshot_total.");
  if (ticket !== null && winnerIndex === null) problems.push("No saver covers the ticket.");

  const winner = winnerIndex !== null ? draw.savers[winnerIndex].owner : null;
  const matchesIndex = draw.winnerIndex !== undefined ? draw.winnerIndex === winnerIndex : undefined;
  if (matchesIndex === false) problems.push("The recomputed winner index differs from the one stored on chain.");
  const matchesWinner = draw.winner !== undefined ? draw.winner === winner : undefined;
  if (matchesWinner === false) problems.push("The recomputed winner differs from the one stored on chain.");

  return {
    ok: problems.length === 0,
    problems,
    inputs: {
      slotHashAHex: bytesToHex(hashA),
      slotHashBHex: bytesToHex(hashB),
      poolBase58,
      poolHex: bytesToHex(poolBytes),
      round: draw.round,
      roundLeHex: bytesToHex(u32LeBytes(draw.round)),
      preimageHex: bytesToHex(preimage),
    },
    slots,
    random: { computedHex: randomHex, onChainHex: onChainRandomHex, matches: randomMatches },
    ticket: {
      firstEightHex: bytesToHex(random.subarray(0, 8)),
      r,
      snapshotTotal,
      computed: ticket,
      onChain: onChainTicket,
      matches: ticketMatches,
    },
    walk: {
      rows,
      saversTotal,
      totalMatchesSnapshot,
      winnerIndex,
      winner,
      onChainWinnerIndex: draw.winnerIndex,
      matchesIndex,
      onChainWinner: draw.winner,
      matchesWinner,
    },
  };
}

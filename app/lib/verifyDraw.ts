/**
 * Independent re-computation of a LuckySave draw (docs/SPEC.md, "Verification
 * algorithm"). It must match the on-chain program byte for byte:
 *
 *   1. random = sha256(slot_hash[32] || pool_pubkey[32] || u32_le(round))
 *   2. r      = u64_le(random[0..8]);  ticket = r % snapshot_total
 *   3. walk the saver snapshot in order with a running sum; the winner is the
 *      first index whose running sum is strictly greater than ticket.
 *
 * Pure and synchronous (noble sha256), so it runs the same in the browser,
 * in route handlers and in unit tests.
 */
import { sha256 } from "@noble/hashes/sha2";
import bs58 from "bs58";

export type SaverInput = { owner: string; balance: bigint | string | number };

export type DrawToVerify = {
  /** 32 bytes, or 64 hex chars. */
  slotHash: Uint8Array | string;
  /** Pool address: base58 string or its 32 raw bytes. */
  pool: string | Uint8Array;
  /** The round this draw completed (u32). */
  round: number;
  snapshotTotal: bigint | string | number;
  savers: SaverInput[];
  /** Values stored on chain, compared against the recomputation when given. */
  random?: Uint8Array | string;
  ticket?: bigint | string | number;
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
    slotHashHex: string;
    poolBase58: string;
    poolHex: string;
    round: number;
    roundLeHex: string;
    preimageHex: string;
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

function toBigInt(value: bigint | string | number): bigint {
  return typeof value === "bigint" ? value : BigInt(value);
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

/** slot_hash (32) || pool (32) || u32_le(round) (4) = 68 bytes. */
export function drawPreimage(slotHash: Uint8Array | string, pool: string | Uint8Array, round: number): Uint8Array {
  const hash = toBytes(slotHash);
  if (hash.length !== 32) throw new Error("slot_hash must be 32 bytes");
  const poolBytes = poolToBytes(pool);
  const out = new Uint8Array(68);
  out.set(hash, 0);
  out.set(poolBytes, 32);
  out.set(u32LeBytes(round), 64);
  return out;
}

export function computeRandom(slotHash: Uint8Array | string, pool: string | Uint8Array, round: number): Uint8Array {
  return sha256(drawPreimage(slotHash, pool, round));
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

/** Recomputes every step and compares it with the values stored on chain. */
export function verifyDraw(draw: DrawToVerify): DrawVerification {
  const problems: string[] = [];
  const slotHash = toBytes(draw.slotHash);
  const poolBytes = poolToBytes(draw.pool);
  const poolBase58 = typeof draw.pool === "string" ? draw.pool : bs58.encode(draw.pool);
  const snapshotTotal = toBigInt(draw.snapshotTotal);

  const preimage = drawPreimage(slotHash, poolBytes, draw.round);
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
      slotHashHex: bytesToHex(slotHash),
      poolBase58,
      poolHex: bytesToHex(poolBytes),
      round: draw.round,
      roundLeHex: bytesToHex(u32LeBytes(draw.round)),
      preimageHex: bytesToHex(preimage),
    },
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

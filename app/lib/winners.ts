/**
 * The winners wall: recent draws across every prize circle, and the text and
 * links of a shareable proof card. Browser-safe (no Node or React).
 *
 * A DrawRecord (docs/SPEC.md "DrawRecord") starts with fixed-size fields, so
 * the pool, round, winner, prize, time and saver count sit at fixed offsets
 * ahead of the saver snapshot. The wall asks the RPC for just those first
 * DRAW_SUMMARY_BYTES of each record (`dataSlice`) instead of the whole
 * account (about 2.8 KB with room for 64 savers), in one call per 100 draws.
 */
import { PublicKey, type Connection } from "@solana/web3.js";
import { circlePath, circleTitle } from "./circles";
import { formatDate, formatUsdShort } from "./format";
import { drawRecordAddress, IDL, POOL_ADDRESS, PROGRAM_ID, type DrawRecordView, type PoolView } from "./program";

/** The DrawRecord account discriminator, from the synced IDL. */
export const DRAW_RECORD_DISCRIMINATOR = Uint8Array.from(
  (IDL.accounts ?? []).find((a) => a.name.toLowerCase() === "drawrecord")?.discriminator ?? [],
);

/**
 * Byte offsets in a DrawRecord account, counting the 8-byte discriminator:
 * pool 32, round u32, target_slot u64, hash_slot_a u64, slot_hash_a [32],
 * hash_slot_b u64, slot_hash_b [32], random [32], snapshot_total u64,
 * ticket u64, winner_index u16, then the fields below.
 */
export const DRAW_OFFSETS = { pool: 8, round: 40, winner: 182, prize: 214, drawnAt: 222, saverCount: 230 } as const;
/** The fixed-size head of a DrawRecord, up to and including the saver count (a u32 vec length). */
export const DRAW_SUMMARY_BYTES = 234;

/** How many recent draws the wall shows, and how many rounds it reads per circle to find them. */
export const RECENT_WINS_LIMIT = 30;
export const ROUNDS_PER_CIRCLE = 12;

export type DrawSummary = {
  /** The DrawRecord account. */
  address: string;
  pool: string;
  round: number;
  winner: string;
  prize: bigint;
  drawnAt: number;
  /** Savers in the draw's snapshot. */
  savers: number;
};

export type Win = DrawSummary & {
  poolId: bigint;
  /** The circle's display name (cleaned), or "Circle #<id>". Chosen by its creator, not verified. */
  circle: string;
  /** The app's featured circle, whose draws live at /draws/<round>. */
  featured: boolean;
};

/** The summary of a DrawRecord from its first DRAW_SUMMARY_BYTES (or more); null when it is not one. */
export function decodeDrawSummary(address: string, data: Uint8Array): DrawSummary | null {
  if (data.length < DRAW_SUMMARY_BYTES || DRAW_RECORD_DISCRIMINATOR.length !== 8) return null;
  for (let i = 0; i < 8; i++) if (data[i] !== DRAW_RECORD_DISCRIMINATOR[i]) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const key = (offset: number) => new PublicKey(data.subarray(offset, offset + 32)).toBase58();
  return {
    address,
    pool: key(DRAW_OFFSETS.pool),
    round: view.getUint32(DRAW_OFFSETS.round, true),
    winner: key(DRAW_OFFSETS.winner),
    prize: view.getBigUint64(DRAW_OFFSETS.prize, true),
    drawnAt: Number(view.getBigInt64(DRAW_OFFSETS.drawnAt, true)),
    savers: view.getUint32(DRAW_OFFSETS.saverCount, true),
  };
}

type CircleInfo = Pick<PoolView, "address" | "poolId" | "name">;

function toWin(summary: DrawSummary, circle: CircleInfo, featured: string): Win {
  return { ...summary, poolId: circle.poolId, circle: circleTitle(circle), featured: circle.address === featured };
}

/** Newest first; ties (same second) by circle, then round. */
export function sortWins<T extends Pick<Win, "drawnAt" | "pool" | "round">>(wins: T[]): T[] {
  return [...wins].sort((a, b) => b.drawnAt - a.drawnAt || (a.pool < b.pool ? -1 : a.pool > b.pool ? 1 : 0) || b.round - a.round);
}

export type DrawRef = { address: PublicKey; circle: CircleInfo; round: number };

/** The newest `perCircle` rounds of every circle that has had a draw, newest round first. */
export function recentDrawRefs(circles: readonly Pick<PoolView, "address" | "poolId" | "name" | "round">[], perCircle = ROUNDS_PER_CIRCLE): DrawRef[] {
  const refs: DrawRef[] = [];
  for (const circle of circles) {
    const pool = new PublicKey(circle.address);
    for (let round = circle.round; round >= 1 && round > circle.round - perCircle; round--) {
      refs.push({ address: drawRecordAddress(round, pool), circle, round });
    }
  }
  return refs;
}

/**
 * The most recent draws across `circles`: the newest rounds of each circle,
 * read with `getMultipleAccountsInfo` and a data slice (100 accounts per
 * call), newest draw first. A record that is missing, not owned by the
 * program or not the expected circle and round is skipped.
 */
export async function fetchRecentWins(
  connection: Pick<Connection, "getMultipleAccountsInfo">,
  circles: readonly PoolView[],
  opts: { perCircle?: number; limit?: number; featured?: string } = {},
): Promise<Win[]> {
  const featured = opts.featured ?? POOL_ADDRESS.toBase58();
  const refs = recentDrawRefs(circles, opts.perCircle);
  const wins: Win[] = [];
  for (let i = 0; i < refs.length; i += 100) {
    const chunk = refs.slice(i, i + 100);
    const infos = await connection.getMultipleAccountsInfo(
      chunk.map((r) => r.address),
      { commitment: "confirmed", dataSlice: { offset: 0, length: DRAW_SUMMARY_BYTES } },
    );
    infos.forEach((info, j) => {
      const ref = chunk[j];
      if (!info || !info.owner.equals(PROGRAM_ID)) return;
      const summary = decodeDrawSummary(ref.address.toBase58(), info.data);
      if (!summary || summary.pool !== ref.circle.address || summary.round !== ref.round) return;
      wins.push(toWin(summary, ref.circle, featured));
    });
  }
  return sortWins(wins).slice(0, opts.limit ?? RECENT_WINS_LIMIT);
}

/** A win from a full DrawRecord (the circle page and demo mode already hold those). */
export function winFromDraw(draw: DrawRecordView, circle: CircleInfo, featured = POOL_ADDRESS.toBase58()): Win {
  const summary: DrawSummary = {
    address: draw.address,
    pool: draw.pool,
    round: draw.round,
    winner: draw.winner,
    prize: draw.prize,
    drawnAt: draw.drawnAt,
    savers: draw.savers.length,
  };
  return toWin(summary, circle, featured);
}

/** Wins from full DrawRecords of several circles, newest first (demo mode). */
export function winsFromDraws(
  entries: readonly { circle: CircleInfo; draws: readonly DrawRecordView[] }[],
  opts: { limit?: number; featured?: string } = {},
): Win[] {
  const wins = entries.flatMap(({ circle, draws }) => draws.map((d) => winFromDraw(d, circle, opts.featured)));
  return sortWins(wins).slice(0, opts.limit ?? RECENT_WINS_LIMIT);
}

export type WinTotals = { draws: number; prizes: bigint; circles: number };

export function winTotals(wins: readonly Win[]): WinTotals {
  return {
    draws: wins.length,
    prizes: wins.reduce((sum, w) => sum + w.prize, BigInt(0)),
    circles: new Set(wins.map((w) => w.pool)).size,
  };
}

/** A key that changes when any circle completes a draw (draw records never change once written). */
export function winsKey(circles: readonly Pick<PoolView, "address" | "round">[]): string {
  return circles
    .map((c) => `${c.address}:${c.round}`)
    .sort()
    .join("|");
}

// ---------- links and share text ----------

const cleanOrigin = (origin: string) => origin.trim().replace(/\/+$/, "");

/** The page that verifies a draw (both have a share image): /draws/<round> for the featured circle, else /c/<id>/draws/<round>. */
export function winPath(win: Pick<Win, "featured" | "poolId" | "round">): string {
  return win.featured ? `/draws/${win.round}` : `${circlePath(win.poolId)}/draws/${win.round}`;
}

export function winUrl(origin: string, win: Pick<Win, "featured" | "poolId" | "round">): string {
  return `${cleanOrigin(origin)}${winPath(win)}`;
}

/** "Won $12.50 in Family Circle · verified on Solana". */
export function winHeadline(win: Pick<Win, "prize" | "circle">): string {
  return `Won ${formatUsdShort(win.prize)} in ${win.circle} · verified on Solana`;
}

/** The text that goes with a shared win (the link follows it). */
export function winShareText(win: Pick<Win, "prize" | "circle">): string {
  return `${winHeadline(win)}. On LuckySave, sponsors fund the prize and savers keep their deposits (devnet test dollars). Check the draw yourself:`;
}

// ---------- time ----------

/** "just now", "5 min ago", "3 hours ago", "2 days ago", then the date. */
export function timeAgo(thenSecs: number, nowSecs: number): string {
  const diff = Math.max(0, nowSecs - thenSecs);
  if (diff < 60) return "just now";
  if (diff < 3_600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86_400) {
    const hours = Math.floor(diff / 3_600);
    return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  }
  if (diff < 7 * 86_400) {
    const days = Math.floor(diff / 86_400);
    return days === 1 ? "1 day ago" : `${days} days ago`;
  }
  return formatDate(thenSecs);
}

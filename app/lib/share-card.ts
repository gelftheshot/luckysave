/**
 * The words on the link-preview pictures of a circle and of one of its draws
 * (app/c/[poolId]/opengraph-image.tsx and app/c/[poolId]/draws/[round]/opengraph-image.tsx).
 * Pure, so it is unit-tested; the pictures only add the layout.
 *
 * Messaging apps keep a link's picture for days, so live numbers carry the
 * time they were read, and the schedule says when draws happen after that.
 */
import { circleTitle, describeInterval } from "./circles";
import { formatDate, formatUsdShort, shortAddress } from "./format";
import type { DrawRecordView, PoolView } from "./program";

/** Text for a picture: emoji would need a network fetch while rendering, so they are dropped. */
export function pictureText(text: string, fallback = "LuckySave"): string {
  const plain = text.replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}‍︎️⃣]/gu, "");
  return plain.replace(/\s+/g, " ").trim() || fallback;
}

/** "drawing now", "any minute", "in 4 min", "in 3 hours", "in 2 days". */
export function untilNextDraw(pool: Pick<PoolView, "status" | "nextDrawAt">, nowSecs: number): string {
  if (pool.status === "drawing") return "drawing now";
  const secs = pool.nextDrawAt - nowSecs;
  if (secs <= 60) return "any minute";
  if (secs < 3_600) return `in ${Math.ceil(secs / 60)} min`;
  if (secs < 86_400) {
    const hours = Math.round(secs / 3_600);
    return `in ${hours} hour${hours === 1 ? "" : "s"}`;
  }
  const days = Math.round(secs / 86_400);
  return `in ${days} day${days === 1 ? "" : "s"}`;
}

/** "Nov 28, 18:05 UTC": when a picture's live numbers were read. */
export function statsTime(nowSecs: number): string {
  const at = new Date(nowSecs * 1000);
  const date = at.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
  const time = at.toLocaleTimeString("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });
  return `${date}, ${time} UTC`;
}

export type CircleCard = {
  /** The circle's name (chosen by its creator), or "Circle #<id>". */
  name: string;
  /** Prize pot, e.g. "$25". */
  pot: string;
  /** Number of savers, e.g. "6". */
  savers: string;
  /** Money saved in the circle, e.g. "$120". */
  saved: string;
  nextDraw: string;
  /** "Draws every 10 minutes". */
  schedule: string;
  /** "Live numbers from Nov 28, 18:05 UTC". */
  asOf: string;
};

export function circleCard(
  pool: Pick<PoolView, "name" | "poolId" | "prizePot" | "totalPrincipal" | "savers" | "status" | "nextDrawAt" | "drawIntervalSecs">,
  nowSecs: number,
): CircleCard {
  return {
    name: pictureText(circleTitle(pool), `Circle #${pool.poolId}`),
    pot: formatUsdShort(pool.prizePot),
    savers: pool.savers.length.toLocaleString("en-US"),
    saved: formatUsdShort(pool.totalPrincipal),
    nextDraw: untilNextDraw(pool, nowSecs),
    schedule: `Draws ${describeInterval(pool.drawIntervalSecs)}`,
    asOf: `Live numbers from ${statsTime(nowSecs)}`,
  };
}

/** What a circle's picture shows: its live numbers, or only its name when it saves another token. */
export type CirclePreview = { state: "found"; card: CircleCard } | { state: "other_token"; name: string };

/**
 * The live numbers are shown as dollars, so only for a circle that saves
 * LuckySave's test dollars (`appMint`). Anyone can create a circle with a
 * token they mint themselves: that one gets its name and no amounts.
 */
export function circlePreview(pool: Parameters<typeof circleCard>[0] & Pick<PoolView, "mint">, appMint: string, nowSecs: number): CirclePreview {
  return pool.mint === appMint
    ? { state: "found", card: circleCard(pool, nowSecs) }
    : { state: "other_token", name: pictureText(circleTitle(pool), `Circle #${pool.poolId}`) };
}

export type WinCard = {
  /** The prize, e.g. "$5". */
  prize: string;
  /** "won by saver Ab12…Yz89, chosen from 6 savers". */
  line: string;
  /** The draw's date, e.g. "Nov 28, 2026". */
  date: string;
};

export function winCard(draw: Pick<DrawRecordView, "prize" | "winner" | "savers" | "drawnAt">): WinCard {
  const count = draw.savers.length;
  return {
    prize: formatUsdShort(draw.prize),
    line: `won by saver ${shortAddress(draw.winner)}, chosen from ${count} saver${count === 1 ? "" : "s"}`,
    date: formatDate(draw.drawnAt),
  };
}

/** What a draw's picture shows: the win, not drawn yet, another token's prize (not shown), or unknown (try again). */
export type WinPreview = { state: "found"; card: WinCard } | { state: "missing" } | { state: "other_token" } | { state: "unknown" };

/**
 * The prize is shown in dollars, so only for a circle known to save
 * LuckySave's test dollars (`appMint`). A finished draw's picture is cached
 * for a year, so a circle that couldn't be read gives "unknown" (try again).
 */
export function winPreview(
  draw: Parameters<typeof winCard>[0] | null,
  pool: Pick<PoolView, "mint"> | null,
  appMint: string,
): WinPreview {
  if (!draw) return { state: "missing" };
  if (!pool) return { state: "unknown" };
  return pool.mint === appMint ? { state: "found", card: winCard(draw) } : { state: "other_token" };
}

/** `work`'s result, or "timeout" after `ms`: a link preview must answer even when the RPC is slow. */
export async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

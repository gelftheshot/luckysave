/**
 * Prize circles: pure, browser-safe helpers shared by the pages, the actions
 * and the API routes (docs/SPEC.md "Prize circles", "Saver.fresh").
 */
import { MAX_DRAW_INTERVAL_SECS, MAX_NAME_LEN, MIN_DEPOSIT, MIN_DRAW_INTERVAL_SECS } from "./constants";
import type { PoolView, SaverView } from "./program";

const ZERO = BigInt(0);
const U64_MAX = BigInt("18446744073709551615");

// ---------- ids ----------

/** A circle id from a URL or request ("7", up to 20 digits, at most u64::MAX). Null when invalid. */
export function parsePoolId(raw: string | null | undefined): bigint | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!/^\d{1,20}$/.test(value)) return null;
  const n = BigInt(value);
  return n <= U64_MAX ? n : null;
}

/** A random, non-zero u64 for a new circle (SPEC: new circles use random ids, so nobody can claim one first). */
export function randomPoolId(): bigint {
  const out = new BigUint64Array(1);
  for (;;) {
    globalThis.crypto.getRandomValues(out);
    if (out[0] !== ZERO) return out[0];
  }
}

// ---------- names ----------

const utf8 = new TextEncoder();

/**
 * Trims whitespace at both ends exactly like the program (Rust `str::trim`:
 * the Unicode White_Space property). JavaScript's own trim() also strips
 * U+FEFF and keeps U+0085, so it can disagree with the program on edge cases.
 */
export function trimName(name: string): string {
  return name.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
}

/** Bytes the program counts for `name` (UTF-8, after trimming). */
export function nameByteLength(name: string): number {
  return utf8.encode(trimName(name)).length;
}

export type NameCheck = { ok: true; name: string; bytes: number } | { ok: false; error: string; bytes: number };

/** Mirrors `validate_name`: 1 to MAX_NAME_LEN bytes of UTF-8 once trimmed. The program has the final say. */
export function checkCircleName(raw: string): NameCheck {
  const name = trimName(raw);
  const bytes = utf8.encode(name).length;
  if (bytes === 0) return { ok: false, error: "Give your circle a name.", bytes };
  if (bytes > MAX_NAME_LEN) {
    return {
      ok: false,
      error: `That name is too long. Use up to ${MAX_NAME_LEN} characters (emoji and accented letters count as 2 to 4).`,
      bytes,
    };
  }
  return { ok: true, name, bytes };
}

/** Control characters, zero-width spaces, bidi marks/overrides/isolates and the BOM. */
function isInvisible(cp: number): boolean {
  return (
    cp < 0x20 ||
    (cp >= 0x7f && cp <= 0x9f) ||
    cp === 0x200b ||
    cp === 0x200e ||
    cp === 0x200f ||
    (cp >= 0x2028 && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x206f) ||
    cp === 0xfeff
  );
}

/**
 * A creator-chosen name as one line of plain text: invisible and
 * direction-changing characters become spaces, so one name cannot pose as
 * another. Same rule as the blink (lib/actions/join.ts cleanCircleName).
 */
export function cleanName(raw: string): string {
  const visible = Array.from(raw, (ch) => (isInvisible(ch.codePointAt(0) ?? 0) ? " " : ch)).join("");
  return visible.replace(/\s+/g, " ").trim();
}

/** What to call a circle on screen: its cleaned name, or "Circle #<id>" when it has none. */
export function circleTitle(pool: Pick<PoolView, "name" | "poolId">): string {
  return cleanName(pool.name) || `Circle #${pool.poolId}`;
}

// ---------- draw intervals ----------

export type IntervalPreset = { secs: number; label: string; hint: string };

export const INTERVAL_PRESETS: IntervalPreset[] = [
  { secs: 120, label: "2 minutes", hint: "For demos" },
  { secs: 3_600, label: "1 hour", hint: "Fast rounds" },
  { secs: 86_400, label: "1 day", hint: "Daily prize" },
  { secs: 604_800, label: "1 week", hint: "Like the main circle" },
];

/** "This week's prize", "Today's prize", or "Next prize" for other schedules. */
export function prizeLabel(drawIntervalSecs: number): string {
  if (drawIntervalSecs === 604_800) return "This week's prize";
  if (drawIntervalSecs === 86_400) return "Today's prize";
  return "Next prize";
}

export function isValidInterval(secs: number): boolean {
  return Number.isInteger(secs) && secs >= MIN_DRAW_INTERVAL_SECS && secs <= MAX_DRAW_INTERVAL_SECS;
}

/** "every 2 minutes", "every hour", "every 3 days", "every week". */
export function describeInterval(secs: number): string {
  const units: [number, string][] = [
    [604_800, "week"],
    [86_400, "day"],
    [3_600, "hour"],
    [60, "minute"],
  ];
  for (const [size, unit] of units) {
    if (secs >= size && secs % size === 0) {
      const n = secs / size;
      return n === 1 ? `every ${unit}` : `every ${n} ${unit}s`;
    }
  }
  return `every ${secs} seconds`;
}

// ---------- draw weights (docs/SPEC.md "Draw weight") ----------

/**
 * Money that counts in the next draw: held since the last draw
 * (`balance - fresh`). Before the first draw (round 0) nothing is fresh, so
 * the whole balance counts.
 */
export function drawWeight(saver: Pick<SaverView, "balance" | "fresh">, round: number): bigint {
  if (round === 0) return saver.balance;
  return saver.balance > saver.fresh ? saver.balance - saver.fresh : ZERO;
}

/** Sum of every saver's draw weight: what `start_draw` would freeze now. */
export function totalDrawWeight(pool: Pick<PoolView, "savers" | "round">): bigint {
  return pool.savers.reduce((sum, s) => sum + drawWeight(s, pool.round), ZERO);
}

export type Chance = {
  /** The saver's balance (what they can withdraw). */
  balance: bigint;
  /** What counts in the next draw. */
  weight: bigint;
  /** Added since the last draw: counts from the draw after next. */
  pending: bigint;
  /** All savers' weights in the next draw (frozen while a draw runs). */
  total: bigint;
  /** The draw these numbers are for (round + 1). */
  drawNumber: number;
};

/** A saver's odds in the next draw: their weight divided by everyone's (SPEC `/app` "my chance"). */
export function chanceOf(pool: PoolView, owner: string | null): Chance {
  const saver = owner ? pool.savers.find((s) => s.owner === owner) : undefined;
  const balance = saver?.balance ?? ZERO;
  const weight = saver ? drawWeight(saver, pool.round) : ZERO;
  const total = pool.status === "drawing" ? pool.snapshotTotal : totalDrawWeight(pool);
  return { balance, weight, pending: balance - weight, total, drawNumber: pool.round + 1 };
}

/** What the dashboard says about a saver's chance (docs/SPEC.md "Draw weight"). */
export type ChanceView =
  /** Not saving in this circle. */
  | { kind: "none"; drawNumber: number }
  /** The only saver: whatever is drawn next is theirs. */
  | { kind: "alone"; drawNumber: number }
  /** Saving, but none of it counts in the next draw yet. `estimate` is their share of all savings, if nothing changes. */
  | { kind: "waiting"; countsFrom: number; estimate: { share: bigint; total: bigint } }
  /** Their weight over everyone's, for the next draw. */
  | { kind: "counting"; share: bigint; total: bigint; drawNumber: number };

export function chanceView(pool: PoolView, owner: string | null): ChanceView {
  const c = chanceOf(pool, owner);
  if (c.balance === ZERO) return { kind: "none", drawNumber: c.drawNumber };
  if (!pool.savers.some((s) => s.owner !== owner)) return { kind: "alone", drawNumber: c.drawNumber };
  if (c.weight === ZERO) {
    // All of it arrived after the last draw: it counts from the draw after next. If nobody's money counts in the
    // next draw, start_draw postpones that draw instead and then everything counts in it.
    const allNew = pool.status === "open" && c.total === ZERO;
    return {
      kind: "waiting",
      countsFrom: allNew ? c.drawNumber : c.drawNumber + 1,
      estimate: { share: c.balance, total: pool.totalPrincipal },
    };
  }
  return { kind: "counting", share: c.weight, total: c.total, drawNumber: c.drawNumber };
}

// ---------- amounts ----------

/**
 * Why a withdrawal of `amount` from `balance` would fail on chain, or null:
 * the rest must be 0 or at least MIN_DEPOSIT (`RemainderTooSmall`).
 */
export function withdrawProblem(amount: bigint, balance: bigint): string | null {
  if (amount <= ZERO) return "Enter an amount to withdraw.";
  if (amount > balance) return "That's more than your savings.";
  const rest = balance - amount;
  if (rest > ZERO && rest < MIN_DEPOSIT) return "Leave at least $1 saved, or withdraw everything.";
  return null;
}

// ---------- links ----------

/** The page of a circle: /c/<id>. Shared links use the same path (the blink maps it too). */
export function circlePath(poolId: bigint | string): string {
  return `/c/${poolId}`;
}

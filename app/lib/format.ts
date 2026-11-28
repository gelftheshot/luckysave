import { CLUSTER, USDC_DECIMALS, USDC_UNIT } from "./constants";

const ZERO = BigInt(0);

/** Base units (6 decimals) to "$1,234.56". Shows sub-cent amounts as "<$0.01". */
export function formatUsd(base: bigint, opts: { cents?: boolean; compact?: boolean } = {}): string {
  const negative = base < ZERO;
  const abs = negative ? -base : base;
  const sign = negative ? "-" : "";
  if (abs > ZERO && abs < BigInt(10_000)) return `${sign}<$0.01`;
  const whole = abs / USDC_UNIT;
  const cents = (abs % USDC_UNIT) / BigInt(10 ** (USDC_DECIMALS - 2));
  if (opts.compact && whole >= BigInt(100_000)) {
    const n = Number(whole);
    return `${sign}$${new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n)}`;
  }
  const wholeStr = whole.toLocaleString("en-US");
  const showCents = opts.cents ?? true;
  return showCents ? `${sign}$${wholeStr}.${cents.toString().padStart(2, "0")}` : `${sign}$${wholeStr}`;
}

/**
 * Short form for stat tiles and sentences: "$5", "$1.50", "$1,234", "$1.2M".
 * Cents appear only when there are some and the amount is under $1,000, so a
 * small prize like $1.50 is never cut to "$1".
 */
export function formatUsdShort(base: bigint): string {
  const abs = base < ZERO ? -base : base;
  const hasCents = (abs % USDC_UNIT) / BigInt(10 ** (USDC_DECIMALS - 2)) > ZERO;
  return formatUsd(base, { cents: hasCents && abs < BigInt(1_000) * USDC_UNIT, compact: true });
}

/** Plain decimal string for inputs, e.g. 12_340_000n -> "12.34". */
export function baseToDecimal(base: bigint): string {
  const whole = base / USDC_UNIT;
  const frac = (base % USDC_UNIT).toString().padStart(USDC_DECIMALS, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

/** "12.34" -> 12_340_000n. Returns null for anything that is not a positive amount. */
export function parseUsd(input: string): bigint | null {
  const clean = input.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d*(\.\d*)?$/.test(clean) || clean === "" || clean === ".") return null;
  const [whole = "0", frac = ""] = clean.split(".");
  if (frac.length > USDC_DECIMALS) return null;
  const value = BigInt(whole || "0") * USDC_UNIT + BigInt((frac + "000000").slice(0, USDC_DECIMALS));
  return value > ZERO ? value : null;
}

/** share / total as a friendly percentage ("12.5%", "<0.1%", "100%"). */
export function formatChance(share: bigint, total: bigint): string {
  if (total <= ZERO || share <= ZERO) return "0%";
  if (share >= total) return "100%";
  const pct = Number((share * BigInt(1_000_000)) / total) / 10_000; // percent with 4 decimals
  if (pct < 0.01) return "<0.01%";
  if (pct < 1) return `${pct.toFixed(2)}%`;
  if (pct < 10) return `${pct.toFixed(1)}%`;
  return `${Math.round(pct)}%`;
}

export function shortAddress(address: string, size = 4): string {
  if (address.length <= size * 2 + 1) return address;
  return `${address.slice(0, size)}…${address.slice(-size)}`;
}

export type Countdown = { days: number; hours: number; minutes: number; seconds: number; totalSeconds: number };

export function splitCountdown(totalSeconds: number): Countdown {
  const s = Math.max(0, Math.floor(totalSeconds));
  return {
    days: Math.floor(s / 86_400),
    hours: Math.floor((s % 86_400) / 3_600),
    minutes: Math.floor((s % 3_600) / 60),
    seconds: s % 60,
    totalSeconds: s,
  };
}

/** Compact countdown label: "2d 4h", "3h 12m", "4m 05s", "12s". */
export function formatCountdown(totalSeconds: number): string {
  const c = splitCountdown(totalSeconds);
  if (c.days > 0) return `${c.days}d ${c.hours}h`;
  if (c.hours > 0) return `${c.hours}h ${c.minutes.toString().padStart(2, "0")}m`;
  if (c.minutes > 0) return `${c.minutes}m ${c.seconds.toString().padStart(2, "0")}s`;
  return `${c.seconds}s`;
}

export function formatDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function formatDateTime(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function explorerTx(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=${CLUSTER}`;
}

export function explorerAddress(address: string): string {
  return `https://explorer.solana.com/address/${address}?cluster=${CLUSTER}`;
}

/**
 * "Betting vs LuckySave" on the home page: plain arithmetic, no chain reads.
 *
 * Part 1 compares a year of weekly lottery or betting spend with the same money saved.
 * Part 2 shows the weekly prize a pool could fund from interest on mainnet, with the
 * README's "Prize math": weekly prize = savings × ((1 + APY)^(1/52) − 1). That is the
 * interest one week earns at a yearly rate that already includes compounding, so the
 * numbers here match the README's table to the cent.
 */

export const WEEKS_PER_YEAR = 52;

/** The weekly-spend slider, in whole dollars. */
export const WEEKLY_SPEND = { min: 2, max: 50, step: 1, initial: 5 } as const;

/** The pool-size slider steps through these totals (dollars), roughly evenly on a log scale. */
export const POOL_SIZES: readonly number[] = [
  10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000,
];

/** Where the pool slider starts: $100,000, a row of the README's prize table. */
export const POOL_SIZE_INITIAL_INDEX = 3;

/** The yearly interest (APY) slider, in percent. 4% and 6% are the README table's columns. */
export const APY_PERCENT = { min: 1, max: 8, step: 0.5, initial: 4 } as const;

export type YearOfSaving = {
  /** Dollars a week, after fitting the slider's range. */
  weekly: number;
  /** A year of tickets or bets: money that comes back only on a win. */
  spentOnTickets: number;
  /** The same money saved instead: still the saver's, prize or not. */
  savedInLuckySave: number;
  /** One draw a week. */
  draws: number;
};

/** A whole number of dollars within the slider's range; anything unreadable falls back to the start value. */
export function clampWeeklySpend(value: number): number {
  if (!Number.isFinite(value)) return WEEKLY_SPEND.initial;
  return Math.min(WEEKLY_SPEND.max, Math.max(WEEKLY_SPEND.min, Math.round(value)));
}

/** One year of putting `weekly` dollars a week into tickets, or into savings. */
export function yearOfSaving(weekly: number): YearOfSaving {
  const w = clampWeeklySpend(weekly);
  const total = w * WEEKS_PER_YEAR;
  return { weekly: w, spentOnTickets: total, savedInLuckySave: total, draws: WEEKS_PER_YEAR };
}

/** The pool size at a slider position, clamped to the list. */
export function poolSizeAt(index: number): number {
  const i = Number.isFinite(index) ? Math.round(index) : POOL_SIZE_INITIAL_INDEX;
  return POOL_SIZES[Math.min(POOL_SIZES.length - 1, Math.max(0, i))];
}

/**
 * The interest a pool of `poolDollars` earns in one week at `apyPercent` a year:
 * savings × ((1 + APY)^(1/52) − 1). On mainnet that interest would be the prize, paid to
 * one saver. Zero for an empty pool or a rate that is not positive.
 */
export function weeklyPrize(poolDollars: number, apyPercent: number): number {
  if (!(poolDollars > 0) || !(apyPercent > 0) || !Number.isFinite(poolDollars) || !Number.isFinite(apyPercent)) return 0;
  return poolDollars * (Math.pow(1 + apyPercent / 100, 1 / WEEKS_PER_YEAR) - 1);
}

/**
 * A saver's chance in one draw is their savings' share of the pool, shown as "1 in N"
 * (N rounded, at least 1). Null when there is nothing saved.
 */
export function chanceOneIn(savingsDollars: number, poolDollars: number): number | null {
  if (!(savingsDollars > 0) || !(poolDollars > 0) || !Number.isFinite(poolDollars)) return null;
  return Math.max(1, Math.round(poolDollars / savingsDollars));
}

const WHOLE = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const CENTS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const COUNT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** "$260", or "$7.55" with cents. */
export function formatDollars(value: number, opts: { cents?: boolean } = {}): string {
  return (opts.cents ? CENTS : WHOLE).format(value);
}

/** A weekly prize: cents below $10,000 ("$75.45"), whole dollars above ("$14,811"). */
export function formatPrize(value: number): string {
  return formatDollars(value, { cents: value < 10_000 });
}

/** "4%", "4.5%". */
export function formatPercent(value: number): string {
  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
}

/** "385", "96,154". */
export function formatCount(value: number): string {
  return COUNT.format(value);
}

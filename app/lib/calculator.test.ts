import { describe, expect, it } from "vitest";
import {
  APY_PERCENT,
  chanceOneIn,
  clampWeeklySpend,
  formatCount,
  formatDollars,
  formatPercent,
  formatPrize,
  POOL_SIZE_INITIAL_INDEX,
  POOL_SIZES,
  poolSizeAt,
  WEEKLY_SPEND,
  weeklyPrize,
  yearOfSaving,
} from "./calculator";

describe("a year of betting vs a year of saving", () => {
  it("puts the same money on both sides: $5 a week is $260 over 52 draws", () => {
    expect(yearOfSaving(5)).toEqual({ weekly: 5, spentOnTickets: 260, savedInLuckySave: 260, draws: 52 });
    expect(yearOfSaving(50)).toEqual({ weekly: 50, spentOnTickets: 2600, savedInLuckySave: 2600, draws: 52 });
  });

  it("keeps the weekly spend inside the slider's $2 to $50 range, in whole dollars", () => {
    expect(clampWeeklySpend(1)).toBe(2);
    expect(clampWeeklySpend(80)).toBe(50);
    expect(clampWeeklySpend(7.4)).toBe(7);
    expect(clampWeeklySpend(Number.NaN)).toBe(WEEKLY_SPEND.initial);
    expect(yearOfSaving(0).spentOnTickets).toBe(2 * 52);
  });

  it("starts the sliders where the copy says: $5 a week, a $100,000 pool, 4% a year", () => {
    expect(WEEKLY_SPEND.initial).toBe(5);
    expect(poolSizeAt(POOL_SIZE_INITIAL_INDEX)).toBe(100_000);
    expect(APY_PERCENT.initial).toBe(4);
  });
});

describe("the weekly prize a pool could fund", () => {
  // README.md, "Prize math": weekly prize = savings × ((1 + APY)^(1/52) − 1).
  it.each([
    [10_000, 4, "$7.55"],
    [10_000, 6, "$11.21"],
    [100_000, 4, "$75.45"],
    [100_000, 6, "$112.12"],
    [1_000_000, 4, "$754.53"],
    [1_000_000, 6, "$1,121.18"],
  ])("matches the README's table: $%d at %d%% pays %s a week", (pool, apy, shown) => {
    expect(formatPrize(weeklyPrize(pool, apy))).toBe(shown);
  });

  it("adds up to the yearly rate when compounded over 52 weeks", () => {
    const pool = 250_000;
    const weekly = weeklyPrize(pool, 5);
    expect(Math.pow(1 + weekly / pool, 52)).toBeCloseTo(1.05, 10);
    // Slightly less than the simple pool × APY / 52, because APY already includes compounding.
    expect(weekly).toBeLessThan((pool * 0.05) / 52);
  });

  it("is zero for an empty pool or a rate that is not positive", () => {
    expect(weeklyPrize(0, 4)).toBe(0);
    expect(weeklyPrize(100_000, 0)).toBe(0);
    expect(weeklyPrize(-5, 4)).toBe(0);
    expect(weeklyPrize(Number.NaN, 4)).toBe(0);
    expect(weeklyPrize(100_000, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("drops the cents only for prizes of $10,000 or more", () => {
    expect(formatPrize(9_999.994)).toBe("$9,999.99");
    expect(formatPrize(weeklyPrize(10_000_000, 8))).toBe("$14,811");
  });
});

describe("pool sizes", () => {
  it("run from $10,000 to $10 million in increasing steps", () => {
    expect(POOL_SIZES[0]).toBe(10_000);
    expect(POOL_SIZES[POOL_SIZES.length - 1]).toBe(10_000_000);
    for (let i = 1; i < POOL_SIZES.length; i++) expect(POOL_SIZES[i]).toBeGreaterThan(POOL_SIZES[i - 1]);
  });

  it("clamp slider positions to the list", () => {
    expect(poolSizeAt(-1)).toBe(10_000);
    expect(poolSizeAt(99)).toBe(10_000_000);
    expect(poolSizeAt(Number.NaN)).toBe(100_000);
  });
});

describe("a saver's chance in one draw", () => {
  it("is their share of the pool, as 1 in N", () => {
    expect(chanceOneIn(260, 100_000)).toBe(385);
    expect(chanceOneIn(2_600, 10_000)).toBe(4);
    expect(chanceOneIn(104, 10_000_000)).toBe(96_154);
  });

  it("never reads better than 1 in 1, and is null with nothing saved", () => {
    expect(chanceOneIn(20_000, 10_000)).toBe(1);
    expect(chanceOneIn(0, 10_000)).toBeNull();
    expect(chanceOneIn(260, 0)).toBeNull();
  });
});

describe("formatting", () => {
  it("shows dollars, percentages and counts the way the page reads them", () => {
    expect(formatDollars(260)).toBe("$260");
    expect(formatDollars(2_500_000)).toBe("$2,500,000");
    expect(formatDollars(7.5453, { cents: true })).toBe("$7.55");
    expect(formatPercent(4)).toBe("4%");
    expect(formatPercent(4.5)).toBe("4.5%");
    expect(formatCount(96_154)).toBe("96,154");
  });
});

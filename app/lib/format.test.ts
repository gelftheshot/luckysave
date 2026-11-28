import { describe, expect, it } from "vitest";
import { formatUsd, formatUsdShort, parseUsd } from "./format";

const usd = (n: number) => BigInt(Math.round(n * 1_000_000));

describe("money formatting", () => {
  it("shows full amounts with cents", () => {
    expect(formatUsd(usd(1.5))).toBe("$1.50");
    expect(formatUsd(usd(1234.5))).toBe("$1,234.50");
    expect(formatUsd(BigInt(5_000))).toBe("<$0.01");
  });

  it("keeps the cents of small amounts in the short form, instead of cutting $1.50 to $1", () => {
    expect(formatUsdShort(usd(1.5))).toBe("$1.50");
    expect(formatUsdShort(usd(5))).toBe("$5");
    expect(formatUsdShort(usd(999.99))).toBe("$999.99");
    expect(formatUsdShort(usd(1234.56))).toBe("$1,234");
    expect(formatUsdShort(usd(2_500_000))).toBe("$2.5M");
    expect(formatUsdShort(BigInt(0))).toBe("$0");
  });

  it("parses what people type", () => {
    expect(parseUsd("2.50")).toBe(usd(2.5));
    expect(parseUsd("$1,000")).toBe(usd(1000));
    expect(parseUsd("0")).toBeNull();
    expect(parseUsd("1.0000001")).toBeNull();
  });
});

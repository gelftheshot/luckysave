import { describe, expect, it } from "vitest";
import {
  chanceOf,
  chanceView,
  checkCircleName,
  circleTitle,
  cleanName,
  describeInterval,
  drawWeight,
  isValidInterval,
  nameByteLength,
  parsePoolId,
  prizeLabel,
  randomPoolId,
  totalDrawWeight,
  trimName,
  withdrawProblem,
} from "./circles";
import type { PoolView, SaverView } from "./program";

const usd = (n: number) => BigInt(Math.round(n * 1_000_000));
const saver = (owner: string, balance: number, fresh = 0): SaverView => ({
  owner,
  balance: usd(balance),
  fresh: usd(fresh),
  totalWon: BigInt(0),
  managed: false,
});

function pool(p: Partial<PoolView>): PoolView {
  return {
    address: "pool",
    poolId: BigInt(7),
    authority: "a",
    relayer: "r",
    mint: "m",
    vault: "v",
    totalPrincipal: BigInt(0),
    prizePot: BigInt(0),
    drawIntervalSecs: 604_800,
    nextDrawAt: 0,
    status: "open",
    targetSlot: BigInt(0),
    snapshotTotal: BigInt(0),
    round: 3,
    lastWinner: "w",
    lastPrize: BigInt(0),
    creator: "c",
    name: "",
    savers: [],
    ...p,
  };
}

describe("circle ids", () => {
  it("parses u64 ids and rejects everything else", () => {
    expect(parsePoolId("7")).toBe(BigInt(7));
    expect(parsePoolId(" 18446744073709551615 ")).toBe(BigInt("18446744073709551615"));
    for (const bad of ["18446744073709551616", "-1", "1.5", "abc", "", "0x10", "123456789012345678901", null, undefined]) {
      expect(parsePoolId(bad)).toBeNull();
    }
  });

  it("makes random non-zero u64 ids", () => {
    const ids = new Set(Array.from({ length: 50 }, () => randomPoolId()));
    expect(ids.size).toBe(50);
    for (const id of ids) {
      expect(id > BigInt(0)).toBe(true);
      expect(id <= BigInt("18446744073709551615")).toBe(true);
    }
  });
});

describe("circle names (same rules as validate_name)", () => {
  it("trims exactly like Rust's str::trim", () => {
    expect(trimName(" \t Book  Club \n ")).toBe("Book  Club");
    expect(trimName("\u0085Club　")).toBe("Club"); // NEL and ideographic space are White_Space
    expect(trimName("﻿Club")).toBe("﻿Club"); // the BOM is not (JavaScript's trim() would drop it)
  });

  it("counts UTF-8 bytes, not characters", () => {
    expect(nameByteLength("Family Circle")).toBe(13);
    expect(nameByteLength("é".repeat(16))).toBe(32);
    expect(nameByteLength("🎉".repeat(8))).toBe(32);
    expect(nameByteLength(`   ${"x".repeat(32)}\t `)).toBe(32);
  });

  it("accepts 1 to 32 bytes after trimming", () => {
    for (const ok of ["a", "Family Circle", "x".repeat(32), "é".repeat(16), "🎉".repeat(8), ` ${"y".repeat(32)} `]) {
      expect(checkCircleName(ok).ok).toBe(true);
    }
    expect(checkCircleName(" A ")).toEqual({ ok: true, name: "A", bytes: 1 });
  });

  it("rejects empty and too long names with a reason", () => {
    for (const bad of ["", " ", "\t\n 　", "x".repeat(33), "é".repeat(17), "🎉".repeat(9), "y".repeat(500)]) {
      const res = checkCircleName(bad);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.length).toBeGreaterThan(5);
    }
  });

  it("shows names as one line of plain text", () => {
    expect(cleanName("Family‮ Circle")).toBe("Family Circle");
    expect(cleanName("Zero​Width\nName")).toBe("Zero Width Name");
    expect(cleanName("<b>Club</b>")).toBe("<b>Club</b>"); // React renders it as text
    expect(circleTitle({ name: "  Family Circle ", poolId: BigInt(7) })).toBe("Family Circle");
    expect(circleTitle({ name: "​", poolId: BigInt(7) })).toBe("Circle #7");
  });
});

describe("draw intervals", () => {
  it("allows 1 minute to 30 days", () => {
    expect(isValidInterval(60)).toBe(true);
    expect(isValidInterval(2_592_000)).toBe(true);
    expect(isValidInterval(59)).toBe(false);
    expect(isValidInterval(2_592_001)).toBe(false);
    expect(isValidInterval(120.5)).toBe(false);
  });

  it("describes them in words", () => {
    expect(describeInterval(120)).toBe("every 2 minutes");
    expect(describeInterval(3_600)).toBe("every hour");
    expect(describeInterval(86_400)).toBe("every day");
    expect(describeInterval(604_800)).toBe("every week");
    expect(describeInterval(90)).toBe("every 90 seconds");
    expect(prizeLabel(604_800)).toBe("This week's prize");
    expect(prizeLabel(120)).toBe("Next prize");
  });
});

describe("your chance (eligible draw weight)", () => {
  it("leaves fresh money out of the next draw", () => {
    expect(drawWeight(saver("a", 10, 4), 3)).toBe(usd(6));
    expect(drawWeight(saver("a", 10, 10), 3)).toBe(BigInt(0));
  });

  it("counts everything before the first draw (round 0 rule)", () => {
    expect(drawWeight(saver("a", 10, 4), 0)).toBe(usd(10));
  });

  it("divides my weight by everyone's", () => {
    const p = pool({ savers: [saver("me", 10, 5), saver("you", 15)], round: 3 });
    expect(totalDrawWeight(p)).toBe(usd(20));
    expect(chanceOf(p, "me")).toEqual({ balance: usd(10), weight: usd(5), pending: usd(5), total: usd(20), drawNumber: 4 });
    expect(chanceOf(p, "nobody")).toEqual({ balance: BigInt(0), weight: BigInt(0), pending: BigInt(0), total: usd(20), drawNumber: 4 });
  });

  it("uses the frozen total while a draw runs", () => {
    const p = pool({ savers: [saver("me", 10)], status: "drawing", snapshotTotal: usd(40) });
    expect(chanceOf(p, "me").total).toBe(usd(40));
  });

  it("says when new money starts counting instead of showing 0%", () => {
    const others = [saver("you", 15), saver("them", 10)];
    // All of my $5 arrived after draw #3: it counts from draw #5, and would be about 5/30 then.
    const p = pool({ savers: [saver("me", 5, 5), ...others], totalPrincipal: usd(30), round: 3 });
    expect(chanceView(p, "me")).toEqual({ kind: "waiting", countsFrom: 5, estimate: { share: usd(5), total: usd(30) } });
    // Some of it counts: a normal chance.
    const q = pool({ savers: [saver("me", 10, 5), ...others], totalPrincipal: usd(35), round: 3 });
    expect(chanceView(q, "me")).toEqual({ kind: "counting", share: usd(5), total: usd(30), drawNumber: 4 });
    // Everyone's money is new: draw #4 is postponed, and then all of it counts in draw #4.
    const allNew = pool({ savers: [saver("me", 5, 5), saver("you", 15, 15)], totalPrincipal: usd(20), round: 3 });
    expect(chanceView(allNew, "me")).toMatchObject({ kind: "waiting", countsFrom: 4 });
  });

  it("says 100% for the only saver and nothing for a non-saver", () => {
    expect(chanceView(pool({ savers: [saver("me", 5, 5)], totalPrincipal: usd(5), round: 3 }), "me")).toEqual({ kind: "alone", drawNumber: 4 });
    expect(chanceView(pool({ savers: [saver("you", 5)] }), "me")).toEqual({ kind: "none", drawNumber: 4 });
    expect(chanceView(pool({ savers: [saver("me", 5)], round: 0 }), "me")).toEqual({ kind: "alone", drawNumber: 1 });
  });
});

describe("withdrawals", () => {
  it("must leave 0 or at least $1", () => {
    expect(withdrawProblem(usd(10), usd(10))).toBeNull();
    expect(withdrawProblem(usd(9), usd(10))).toBeNull();
    expect(withdrawProblem(usd(9.5), usd(10))).toMatch(/at least \$1/);
    expect(withdrawProblem(usd(11), usd(10))).toMatch(/more than/);
    expect(withdrawProblem(BigInt(0), usd(10))).toMatch(/Enter/);
  });
});

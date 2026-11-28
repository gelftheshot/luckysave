import { describe, expect, it } from "vitest";
import { circleCard, circlePreview, pictureText, statsTime, untilNextDraw, winCard, winPreview, withTimeout } from "./share-card";

const NOW = Date.UTC(2026, 10, 28, 18, 5, 30) / 1000;
const USD = BigInt(1_000_000);

function pool(over: Partial<Parameters<typeof circleCard>[0]> = {}): Parameters<typeof circleCard>[0] {
  return {
    name: "Dev3pack Builders",
    poolId: BigInt("14404972323098870850"),
    prizePot: BigInt(25) * USD,
    totalPrincipal: BigInt(120) * USD + BigInt(500_000),
    savers: [{}, {}, {}] as Parameters<typeof circleCard>[0]["savers"],
    status: "open",
    nextDrawAt: NOW + 4 * 60 + 5,
    drawIntervalSecs: 600,
    ...over,
  };
}

describe("pictureText", () => {
  it("drops emoji (they would need a network fetch) and keeps the words", () => {
    expect(pictureText("🎉 Family Fund 🇪🇹")).toBe("Family Fund");
    expect(pictureText("Team 👍🏽 Savers")).toBe("Team Savers");
    expect(pictureText("Café ✨ Crew")).toBe("Café Crew");
    expect(pictureText("1️⃣ Club")).toBe("1 Club");
  });

  it("falls back when nothing printable is left", () => {
    expect(pictureText("🎉🎉")).toBe("LuckySave");
    expect(pictureText("  ", "Circle #7")).toBe("Circle #7");
  });
});

describe("untilNextDraw", () => {
  it("says roughly how long until the next draw", () => {
    expect(untilNextDraw({ status: "drawing", nextDrawAt: NOW + 500 }, NOW)).toBe("drawing now");
    expect(untilNextDraw({ status: "open", nextDrawAt: NOW - 30 }, NOW)).toBe("any minute");
    expect(untilNextDraw({ status: "open", nextDrawAt: NOW + 60 }, NOW)).toBe("any minute");
    expect(untilNextDraw({ status: "open", nextDrawAt: NOW + 61 }, NOW)).toBe("in 2 min");
    expect(untilNextDraw({ status: "open", nextDrawAt: NOW + 245 }, NOW)).toBe("in 5 min");
    expect(untilNextDraw({ status: "open", nextDrawAt: NOW + 3_600 }, NOW)).toBe("in 1 hour");
    expect(untilNextDraw({ status: "open", nextDrawAt: NOW + 5 * 3_600 }, NOW)).toBe("in 5 hours");
    expect(untilNextDraw({ status: "open", nextDrawAt: NOW + 86_400 }, NOW)).toBe("in 1 day");
    expect(untilNextDraw({ status: "open", nextDrawAt: NOW + 6.6 * 86_400 }, NOW)).toBe("in 7 days");
  });
});

describe("statsTime", () => {
  it("is a UTC time, so a cached picture says when its numbers were read", () => {
    expect(statsTime(NOW)).toBe("Nov 28, 18:05 UTC");
    expect(statsTime(Date.UTC(2026, 0, 2, 3, 4) / 1000)).toBe("Jan 2, 03:04 UTC");
  });
});

describe("circleCard", () => {
  it("has the name, prize pot, savers, savings, next draw and schedule", () => {
    expect(circleCard(pool(), NOW)).toEqual({
      name: "Dev3pack Builders",
      pot: "$25",
      savers: "3",
      saved: "$120.50",
      nextDraw: "in 5 min",
      schedule: "Draws every 10 minutes",
      asOf: "Live numbers from Nov 28, 18:05 UTC",
    });
  });

  it("names an unnamed circle by its number and counts one saver", () => {
    const card = circleCard(pool({ name: "", savers: [{}] as Parameters<typeof circleCard>[0]["savers"], prizePot: BigInt(0) }), NOW);
    expect(card.name).toBe("Circle #14404972323098870850");
    expect(card.savers).toBe("1");
    expect(card.pot).toBe("$0");
  });

  it("never promises more than the chain says", () => {
    const text = Object.values(circleCard(pool(), NOW)).join(" ");
    expect(text).not.toMatch(/guarantee|risk-free|never lose|free/i);
  });
});

describe("winCard", () => {
  it("shows the prize, the winner's short address and the saver count", () => {
    const winner = "8bJhUKeM5hR8LbcnbYHpLWK2HR46jAJpE2NgPHRiet68";
    const draw = { prize: BigInt(5) * USD, winner, savers: [{}, {}], drawnAt: NOW } as Parameters<typeof winCard>[0];
    expect(winCard(draw)).toEqual({ prize: "$5", line: "won by saver 8bJh…et68, chosen from 2 savers", date: "Nov 28, 2026" });
    expect(winCard({ ...draw, savers: [draw.savers[0]], prize: BigInt(1_500_000) }).line).toContain("chosen from 1 saver");
    expect(winCard({ ...draw, prize: BigInt(1_500_000) }).prize).toBe("$1.50");
  });
});

describe("circlePreview and winPreview", () => {
  const APP_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
  const SELF_MINTED = "HBbWM3DhCEpwm6MkM1MptfxKVR6NPcrdRTP89G24QgC2";
  const draw = {
    prize: BigInt(1_000_000) * USD,
    winner: "8bJhUKeM5hR8LbcnbYHpLWK2HR46jAJpE2NgPHRiet68",
    savers: [{}],
    drawnAt: NOW,
  } as Parameters<typeof winCard>[0];

  it("shows a circle's numbers in dollars only when it saves the app's test dollars", () => {
    expect(circlePreview({ ...pool(), mint: APP_MINT }, APP_MINT, NOW)).toEqual({ state: "found", card: circleCard(pool(), NOW) });
    const other = circlePreview({ ...pool({ prizePot: BigInt(1_000_000) * USD }), mint: SELF_MINTED }, APP_MINT, NOW);
    expect(other).toEqual({ state: "other_token", name: "Dev3pack Builders" });
    expect(JSON.stringify(other)).not.toContain("$");
    expect(circlePreview({ ...pool({ name: "🎉" }), mint: SELF_MINTED }, APP_MINT, NOW)).toEqual({
      state: "other_token",
      name: "Circle #14404972323098870850",
    });
  });

  it("shows a draw's prize only for a circle known to save the app's test dollars", () => {
    expect(winPreview(draw, { mint: APP_MINT }, APP_MINT)).toEqual({ state: "found", card: winCard(draw) });
    expect(winPreview(draw, { mint: SELF_MINTED }, APP_MINT)).toEqual({ state: "other_token" });
    // The circle couldn't be read: try again rather than cache a guess for a year.
    expect(winPreview(draw, null, APP_MINT)).toEqual({ state: "unknown" });
    expect(winPreview(null, null, APP_MINT)).toEqual({ state: "missing" });
    expect(winPreview(null, { mint: SELF_MINTED }, APP_MINT)).toEqual({ state: "missing" });
  });
});

describe("withTimeout", () => {
  it("passes the result through when it is fast enough", async () => {
    await expect(withTimeout(Promise.resolve(7), 1_000)).resolves.toBe(7);
  });

  it("answers 'timeout' when the work is too slow", async () => {
    const slow = new Promise<number>((resolve) => setTimeout(() => resolve(1), 200));
    await expect(withTimeout(slow, 5)).resolves.toBe("timeout");
  });

  it("passes errors through, for the caller's fallback", async () => {
    await expect(withTimeout(Promise.reject(new Error("rpc down")), 1_000)).rejects.toThrow("rpc down");
  });
});

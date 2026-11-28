import { createHash } from "node:crypto";
import bs58 from "bs58";
import { describe, expect, it } from "vitest";
import {
  depositBoxState,
  eligibility,
  eligibilityText,
  FIRST_SAVE,
  inviteText,
  onboardingStep,
  producerText,
  RANDOMNESS_LIMIT,
  ticketRangeLabel,
  VERIFY_SCOPE,
  verifySummary,
} from "./guidance";
import type { PoolView, SaverView } from "./program";
import { computeRandom, computeTicket, hexToBytes, verifyDraw, walkSavers, type ProducerVerdict } from "./verifyDraw";

const usd = (n: number) => BigInt(Math.round(n * 1_000_000));
const ZERO = BigInt(0);
const saver = (owner: string, balance: number, fresh = 0): SaverView => ({
  owner,
  balance: usd(balance),
  fresh: usd(fresh),
  totalWon: ZERO,
  managed: false,
});

function pool(p: Partial<PoolView>): PoolView {
  const savers = p.savers ?? [];
  return {
    address: "pool",
    poolId: BigInt(7),
    authority: "a",
    relayer: "r",
    mint: "m",
    vault: "v",
    totalPrincipal: savers.reduce((sum, s) => sum + s.balance, ZERO),
    prizePot: usd(1),
    drawIntervalSecs: 600,
    nextDrawAt: 0,
    status: "open",
    targetSlot: ZERO,
    snapshotTotal: ZERO,
    round: 3,
    lastWinner: "w",
    lastPrize: ZERO,
    creator: "c",
    name: "",
    ...p,
    savers,
  };
}

// Copy rules for every saver-facing sentence (docs/STORY.md "What we do not claim").
const BANNED = /unriggable|risk-free|never lose|\bfree\b|anytime|provably fair|win every week/i;

describe("first-save guide", () => {
  it("starts with test dollars, then suggests the faucet's $2", () => {
    expect(FIRST_SAVE).toBe(usd(2));
    expect(onboardingStep({ walletDollars: ZERO, savings: ZERO })).toEqual({ step: "get-dollars" });
    expect(onboardingStep({ walletDollars: usd(0.5), savings: ZERO })).toEqual({ step: "get-dollars" });
    expect(onboardingStep({ walletDollars: usd(2), savings: ZERO })).toEqual({ step: "save", suggested: usd(2) });
    expect(onboardingStep({ walletDollars: usd(10), savings: ZERO })).toEqual({ step: "save", suggested: usd(2) });
  });

  it("preselects $2 only when the balance covers it", () => {
    expect(onboardingStep({ walletDollars: usd(1.5), savings: ZERO })).toEqual({ step: "save", suggested: null });
  });

  it("keeps an unloaded balance apart from an empty one", () => {
    expect(onboardingStep({ walletDollars: undefined, savings: ZERO })).toEqual({ step: "checking" });
  });

  it("steps aside for savers and for payments still on their way", () => {
    expect(onboardingStep({ walletDollars: ZERO, savings: usd(1) })).toBeNull();
    expect(onboardingStep({ walletDollars: ZERO, savings: ZERO, waiting: usd(2) })).toBeNull();
    expect(onboardingStep({ walletDollars: ZERO, savings: ZERO, pendingCredits: 1 })).toBeNull();
  });
});

describe("deposit box", () => {
  const open = pool({ savers: [saver("me", 5)] });

  it("is empty until a payment lands", () => {
    expect(depositBoxState(open, "me", undefined)).toEqual({ kind: "empty" });
    expect(depositBoxState(open, "me", ZERO)).toEqual({ kind: "empty" });
  });

  it("waits for a running draw before anything else", () => {
    expect(depositBoxState({ ...open, status: "drawing" }, "me", usd(0.5))).toEqual({ kind: "drawing", amount: usd(0.5) });
  });

  it("asks for a top-up under the $1 minimum", () => {
    expect(depositBoxState(open, "me", usd(0.25))).toEqual({ kind: "below-minimum", amount: usd(0.25), missing: usd(0.75) });
  });

  it("holds a newcomer's payment while the circle is full, but not a member's", () => {
    const full = pool({ savers: Array.from({ length: 64 }, (_, i) => saver(`s${i}`, 1)) });
    expect(depositBoxState(full, "newcomer", usd(2))).toEqual({ kind: "full", amount: usd(2) });
    expect(depositBoxState(full, "s3", usd(2))).toEqual({ kind: "ready", amount: usd(2) });
    expect(depositBoxState(open, "me", usd(2))).toEqual({ kind: "ready", amount: usd(2) });
  });
});

describe("when savings count", () => {
  it("counts everything before the first draw", () => {
    const p = pool({ round: 0, savers: [saver("me", 5, 5), saver("other", 3)] });
    const e = eligibility(p, "me");
    expect(e).toEqual({ kind: "first-draw", drawNumber: 1 });
    expect(eligibilityText(e, p.round)).toMatch(/every dollar you save counts right away in draw #1/);
  });

  it("explains a fresh deposit in an established circle next to the amount", () => {
    const p = pool({ round: 3, savers: [saver("me", 2, 2), saver("other", 5)] });
    const e = eligibility(p, "me");
    expect(e).toEqual({ kind: "fresh-only", drawNumber: 4, countsFrom: 5 });
    expect(eligibilityText(e, p.round)).toBe(
      "Saved successfully. This money is not eligible for draw #4; it normally starts counting in draw #5.",
    );
  });

  it("splits mixed savings into what counts now and what counts later", () => {
    const p = pool({ round: 3, savers: [saver("me", 5, 2), saver("other", 5)] });
    const e = eligibility(p, "me");
    expect(e).toEqual({ kind: "mixed", drawNumber: 4, pending: usd(2), countsFrom: 5 });
    expect(eligibilityText(e, p.round)).toMatch(/^\$2\.00 you added since draw #3 is not eligible for draw #4; it normally starts counting in draw #5\.$/);
  });

  it("describes the all-fresh postponement without renumbering the draw", () => {
    const p = pool({ round: 3, savers: [saver("me", 2, 2), saver("other", 4, 4)] });
    const e = eligibility(p, "me");
    expect(e).toEqual({ kind: "postpone", drawNumber: 4 });
    expect(eligibilityText(e, p.round)).toBe(
      "No savings qualify for draw #4 yet. When this draw is attempted, it is postponed by one interval and current savings become eligible.",
    );
  });

  it("uses the frozen weights while a draw runs", () => {
    const p = pool({ round: 3, status: "drawing", snapshotTotal: usd(5), savers: [saver("me", 2, 2), saver("other", 5)] });
    expect(eligibility(p, "me")).toEqual({ kind: "fresh-only", drawNumber: 4, countsFrom: 5 });
  });

  it("covers savers whose money all counts, and people not saving", () => {
    const p = pool({ round: 3, savers: [saver("me", 5), saver("other", 5)] });
    expect(eligibility(p, "me")).toEqual({ kind: "counting", drawNumber: 4 });
    expect(eligibility(p, "stranger")).toEqual({ kind: "none", drawNumber: 4 });
    expect(eligibility(p, null)).toEqual({ kind: "none", drawNumber: 4 });
  });

  it("never uses banned wording", () => {
    const kinds = [
      eligibility(pool({ round: 0, savers: [saver("me", 1)] }), "me"),
      eligibility(pool({ savers: [saver("me", 2, 2), saver("o", 4, 4)] }), "me"),
      eligibility(pool({ savers: [saver("me", 2, 2), saver("o", 4)] }), "me"),
      eligibility(pool({ savers: [saver("me", 5, 2), saver("o", 4)] }), "me"),
      eligibility(pool({ savers: [saver("me", 5), saver("o", 4)] }), "me"),
      eligibility(pool({}), "me"),
    ];
    expect(new Set(kinds.map((k) => k.kind)).size).toBe(6);
    for (const k of kinds) expect(eligibilityText(k, 3)).not.toMatch(BANNED);
  });
});

describe("verify summary", () => {
  const HASH_A = hexToBytes("9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08");
  const HASH_B = hexToBytes("60303ae22b998861bce3b28f33eec1be758a213c86c93c076dbe9f558c11c752");
  const POOL = bs58.encode(createHash("sha256").update("luckysave-test-pool").digest());
  const owner = (n: number) => bs58.encode(createHash("sha256").update(`saver-${n}`).digest());
  const savers = [
    { owner: owner(0), balance: BigInt(2_500_000) },
    { owner: owner(1), balance: ZERO },
    { owner: owner(2), balance: BigInt(7_400_000) },
  ];
  const snapshotTotal = savers.reduce((a, s) => a + s.balance, ZERO);
  const random = computeRandom(HASH_A, HASH_B, POOL, 7);
  const ticket = computeTicket(random, snapshotTotal);
  const winnerIndex = walkSavers(savers, ticket).winnerIndex!;
  const honest = {
    slotHashA: HASH_A,
    slotHashB: HASH_B,
    targetSlot: BigInt(1_000),
    hashSlotA: BigInt(1_001),
    hashSlotB: BigInt(1_009),
    pool: POOL,
    round: 7,
    snapshotTotal,
    savers,
    random,
    ticket,
    winnerIndex,
    winner: savers[winnerIndex].owner,
  };

  it("passes all three checks for an honest record", () => {
    const s = verifySummary(verifyDraw(honest));
    expect(s.ok).toBe(true);
    expect(s.checks.map((c) => [c.label, c.ok])).toEqual([
      ["Weights add up", true],
      ["Ticket matches", true],
      ["Winner matches", true],
    ]);
  });

  it("fails the matching check, and the whole summary, for a tampered record", () => {
    const badTicket = verifySummary(verifyDraw({ ...honest, ticket: ticket + BigInt(1) }));
    expect(badTicket.ok).toBe(false);
    expect(badTicket.checks.find((c) => c.id === "ticket")).toEqual({ id: "ticket", label: "Ticket doesn't match", ok: false });

    const badWinner = verifySummary(verifyDraw({ ...honest, winner: owner(9) }));
    expect(badWinner.ok).toBe(false);
    expect(badWinner.checks.find((c) => c.id === "winner")?.ok).toBe(false);

    const badWeights = verifySummary(verifyDraw({ ...honest, snapshotTotal: snapshotTotal + BigInt(1) }));
    expect(badWeights.ok).toBe(false);
    expect(badWeights.checks.find((c) => c.id === "weights")?.ok).toBe(false);
  });

  it("fails when the blocks break the slot rule, even if the three checks pass", () => {
    const s = verifySummary(verifyDraw({ ...honest, hashSlotA: BigInt(999) }));
    expect(s.checks.every((c) => c.ok)).toBe(true);
    expect(s.ok).toBe(false);
  });

  it("claims no match it could not compare", () => {
    const bare = { slotHashA: HASH_A, slotHashB: HASH_B, pool: POOL, round: 7, snapshotTotal, savers };
    const s = verifySummary(verifyDraw(bare));
    expect(s.ok).toBe(false);
    expect(s.checks.filter((c) => c.ok).map((c) => c.id)).toEqual(["weights"]);
  });

  it("labels a saver with no weight as not eligible instead of an inverted range", () => {
    const rows = verifyDraw(honest).walk.rows;
    expect(ticketRangeLabel(rows[1])).toBe("Not eligible for this draw · 0 tickets");
    expect(ticketRangeLabel(rows[0])).toBe("tickets 0 – 2,499,999");
    expect(ticketRangeLabel(rows[2])).toBe("tickets 2,500,000 – 9,899,999");
    expect(ticketRangeLabel({ balance: BigInt(1), rangeStart: BigInt(4), rangeEnd: BigInt(5) })).toBe("ticket 4");
  });

  it("states the scope and the randomness limit without overclaiming", () => {
    expect(VERIFY_SCOPE).toMatch(/does not prove the block producer could not influence the randomness/);
    expect(RANDOMNESS_LIMIT).toMatch(/two leader windows/);
    expect(RANDOMNESS_LIMIT).toMatch(/later block could still bias the result by skipping/);
    expect(RANDOMNESS_LIMIT).toMatch(/VRF \(MagicBlock or ORAO\)/);
    const verdicts: ProducerVerdict[] = ["different", "same-producer", "same-block", "unknown"];
    for (const v of verdicts) {
      const text = producerText(v);
      expect(text).not.toMatch(BANNED);
      expect(text).not.toMatch(/fair|cannot be|can't be (biased|rigged)/i);
    }
  });
});

describe("invite text", () => {
  it("names the circle, says it is a devnet demo, and promises nothing extra", () => {
    expect(inviteText(BigInt(7), "  Family  ")).toMatch(/Join Family:$/);
    expect(inviteText("15424965880289153162", " ")).toMatch(/Join Circle #15424965880289153162:$/);
    const text = inviteText(7, "Study Group");
    expect(text).toMatch(/Solana devnet with test dollars/);
    expect(text).toMatch(/deposits are never used for prizes/);
    expect(text).not.toMatch(BANNED);
  });
});

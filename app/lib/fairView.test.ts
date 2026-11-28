import { describe, expect, it } from "vitest";
import { FAIR_PAYOUT_GRACE_SECS, FAIR_VIA_RELAYER, FAIR_VIA_SELF, fairCloseState, MAX_FAIR_OPEN_SECS, type FairDrawView } from "./fair";
import {
  applicantRows,
  checkPostGrants,
  CLOSE_RULES,
  closeText,
  crankDue,
  deadlineText,
  describeGrants,
  fundingLine,
  fundingView,
  grantShareText,
  grantsShort,
  grantTitle,
  matchPayments,
  nextCrankDelay,
  offerAfterLock,
  offerHeadline,
  OUTSIDE_SPONSOR_NOTE,
  parseGrantAmount,
  rearmsText,
  stageBadge,
  summaryStage,
  toGrantSummary,
  type VaultTx,
} from "./fairView";

const usd = (n: number) => BigInt(Math.round(n * 1_000_000));
const W = (i: number) => `Wallet${i}`.padEnd(32, "1");

function draw(over: Partial<FairDrawView> = {}): FairDrawView {
  return {
    address: "Draw1111111111111111111111111111",
    organizer: "Org11111111111111111111111111111",
    drawId: BigInt(7),
    relayer: "Relayer111111111111111111111111",
    mint: "Mint1111111111111111111111111111",
    vault: "Vault111111111111111111111111111",
    status: "open",
    amountPerWinner: usd(50),
    winnersWanted: 3,
    closesAt: 1_000,
    createdAt: 500,
    committedAt: 0,
    revealedAt: 0,
    listHash: new Uint8Array(32),
    targetSlot: BigInt(0),
    hashSlotA: BigInt(0),
    slotHashA: new Uint8Array(32),
    hashSlotB: BigInt(0),
    slotHashB: new Uint8Array(32),
    random: new Uint8Array(32),
    rearms: 0,
    name: "  Study​ grants ",
    criteria: "First-year students",
    entrants: [0, 1, 2, 3].map((i) => ({ wallet: W(i), via: i % 2 === 0 ? FAIR_VIA_SELF : FAIR_VIA_RELAYER })),
    winners: [],
    paid: [],
    removed: [],
    ...over,
  };
}

describe("describing a grant draw", () => {
  it("says grants of an amount, or places with no money", () => {
    expect(describeGrants({ amountPerWinner: usd(50), winnersWanted: 3 })).toBe("3 grants of $50");
    expect(describeGrants({ amountPerWinner: usd(2.5), winnersWanted: 1 })).toBe("1 grant of $2.50");
    expect(describeGrants({ amountPerWinner: BigInt(0), winnersWanted: 5 })).toBe("5 places (no money involved)");
    expect(grantsShort({ amountPerWinner: usd(50), winnersWanted: 3 })).toBe("3 × $50");
    expect(grantsShort({ amountPerWinner: BigInt(0), winnersWanted: 1 })).toBe("1 place");
    expect(grantsShort({ amountPerWinner: usd(50), winnersWanted: 0 })).toBe("No grants");
  });

  it("cleans the organizer's name and falls back to a generic title", () => {
    expect(grantTitle({ name: "  Study​ grants " })).toBe("Study grants");
    expect(grantTitle({ name: "‮ " })).toBe("Grant draw");
  });

  it("never calls it a raffle or a prize in the share text", () => {
    const text = grantShareText({ name: "Study grants", amountPerWinner: usd(50), winnersWanted: 3 });
    expect(text).toContain("3 grants of $50");
    expect(text).toContain("devnet");
    expect(text).not.toMatch(/raffle|lottery|prize|win|free/i);
  });
});

describe("stages", () => {
  it("summarizes a draw like the server list does", () => {
    const d = draw({ status: "revealed", winners: [2, 0, 1], paid: [true, false, false] });
    const s = toGrantSummary(d, 2_000, "Relayer111111111111111111111111");
    expect(s).toMatchObject({ name: "Study grants", applicants: 4, recipients: 3, paidCount: 1, googleSignIn: true, stage: "paying" });
    expect(s.amountPerWinner).toBe("50000000");
    expect(toGrantSummary(d, 2_000, null).googleSignIn).toBe(false);
  });

  it("recomputes a cached summary's stage at the current time", () => {
    const open = { status: "open" as const, closesAt: 1_000, applicants: 2, amountPerWinner: "50000000", recipients: 0, paidCount: 0 };
    expect(summaryStage(open, 999)).toBe("accepting");
    expect(summaryStage(open, 1_000)).toBe("ready_to_lock");
    expect(summaryStage({ ...open, applicants: 0 }, 1_000)).toBe("no_applicants");
    expect(summaryStage({ ...open, status: "committed" }, 1_000)).toBe("picking");
    expect(summaryStage({ ...open, status: "revealed", recipients: 2, paidCount: 1 }, 1_000)).toBe("paying");
    expect(summaryStage({ ...open, status: "revealed", recipients: 2, paidCount: 2 }, 1_000)).toBe("complete");
    expect(summaryStage({ ...open, status: "revealed", amountPerWinner: "0", recipients: 2 }, 1_000)).toBe("complete");
    expect(summaryStage({ ...open, status: "closed" }, 1_000)).toBe("closed");
  });

  it("labels stages and the time left", () => {
    expect(stageBadge("accepting")).toEqual({ label: "Open for applications", tone: "brand" });
    expect(stageBadge("picking").tone).toBe("gold");
    expect(stageBadge("closed").tone).toBe("neutral");
    expect(deadlineText(1_000, "accepting", 1_000 - 3_725)).toBe("Closes in 1h 02m");
    expect(deadlineText(1_000, "complete", 2_000)).toBe("Recipients picked");
    expect(crankDue("ready_to_lock") && crankDue("picking") && crankDue("paying")).toBe(true);
    expect(crankDue("accepting") || crankDue("complete") || crankDue("no_applicants")).toBe(false);
  });
});

describe("the Post grants form", () => {
  const input = { name: "Study grants", criteria: "First-year students", grants: "3", amount: "50", deadlineSecs: 600 };

  it("accepts a valid form", () => {
    expect(checkPostGrants(input)).toEqual({
      ok: true,
      value: { name: "Study grants", criteria: "First-year students", winnersWanted: 3, amountPerWinner: usd(50), closesInSecs: 600 },
    });
  });

  it("treats an empty or zero amount as places with no money", () => {
    expect(parseGrantAmount("")).toBe(BigInt(0));
    expect(parseGrantAmount("0")).toBe(BigInt(0));
    expect(parseGrantAmount("$0.00")).toBe(BigInt(0));
    expect(parseGrantAmount("2.50")).toBe(usd(2.5));
    expect(parseGrantAmount("abc")).toBeNull();
    const check = checkPostGrants({ ...input, amount: "0" });
    expect(check.ok && check.value.amountPerWinner).toBe(BigInt(0));
  });

  it("explains each problem", () => {
    const check = checkPostGrants({ name: " ", criteria: "x".repeat(201), grants: "21", amount: "1.2345678", deadlineSecs: 10 });
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(Object.keys(check.errors).sort()).toEqual(["amount", "criteria", "deadline", "grants", "name"]);
    expect(checkPostGrants({ ...input, grants: "0" }).ok).toBe(false);
    expect(checkPostGrants({ ...input, grants: "2.5" }).ok).toBe(false);
    expect(checkPostGrants({ ...input, deadlineSecs: MAX_FAIR_OPEN_SECS + 1 }).ok).toBe(false);
    expect(checkPostGrants({ ...input, amount: "2000000" }).ok).toBe(false);
  });
});

describe("funding and the applicant list", () => {
  it("compares the vault with every grant, and counts the grants it funds", () => {
    const f = fundingView(draw(), usd(100));
    expect(f).toMatchObject({ full: usd(150), have: usd(100), missing: usd(50), grants: 3, funded: 2 });
    expect(f.share).toBeCloseTo(0.67, 2);
    expect(fundingView(draw({ entrants: [] }), undefined)).toMatchObject({ missing: usd(150), share: 0, funded: 0 });
    expect(fundingView(draw({ amountPerWinner: BigInt(0) }), BigInt(0))).toMatchObject({ full: BigInt(0), missing: BigInt(0), share: 1, funded: 3 });
  });

  it("asks for funding before the deadline, and says what the lock offers", () => {
    expect(fundingLine(fundingView(draw(), usd(100)))).toMatch(/^Fund before the deadline: 2 of 3 grants funded\. At the deadline anyone can lock the list/);
    expect(fundingLine(fundingView(draw(), usd(149.99)))).toMatch(/2 of 3 grants funded/);
    expect(fundingLine(fundingView(draw(), usd(150)))).toBe("✓ Every grant is funded (3 grants).");
    expect(fundingLine(fundingView(draw(), undefined))).toMatch(/Checking/);
    // After the lock, winnersWanted is what was on offer.
    expect(offerAfterLock({ amountPerWinner: usd(50), winnersWanted: 2 })).toMatch(/^2 grants of \$50 on offer/);
    expect(offerAfterLock({ amountPerWinner: usd(50), winnersWanted: 0 })).toMatch(/^No grants on offer: .*nobody is picked/);
    expect(offerAfterLock({ amountPerWinner: BigInt(0), winnersWanted: 5 })).toMatch(/^5 places on offer/);
    expect(offerHeadline({ amountPerWinner: usd(50), winnersWanted: 2 })).toBe("2 grants of $50 on offer");
    expect(offerHeadline({ amountPerWinner: usd(50), winnersWanted: 0 })).toBe("No grants on offer");
    expect(offerHeadline({ amountPerWinner: BigInt(0), winnersWanted: 5 })).toBe("5 places (no money involved)");
    // Outside sponsors are told where leftovers go.
    expect(OUTSIDE_SPONSOR_NOTE).toMatch(/not this draw's organizer[^]*30 days after the pick[^]*go back to the organizer/);
  });

  it("explains the close rules, the 30-day grace and the unpaid count", () => {
    expect(CLOSE_RULES).toMatch(/30 days after the pick/);
    const revealed = draw({ status: "revealed", revealedAt: 2_000, winners: [3, 0, 1], paid: [true, false, false] });
    expect(closeText(fairCloseState(revealed, 2_001))).toMatch(/^2 recipients still to be paid\. .*30 days after the pick/);
    expect(closeText(fairCloseState(revealed, 2_000 + FAIR_PAYOUT_GRACE_SECS))).toMatch(/^2 recipients could not be paid in the 30 days/);
    expect(closeText(fairCloseState({ ...revealed, paid: [true, true, true] }, 2_001))).toMatch(/^Every recipient is paid/);
    expect(closeText(fairCloseState(draw({ entrants: [] }), 1_000))).toMatch(/^Nobody was on the list/);
    expect(closeText(fairCloseState(draw(), 1_000))).toMatch(/list will be locked/);
  });

  it("names the re-arm count in the verify panel", () => {
    expect(rearmsText(0)).toMatchObject({ label: "Re-armed 0 times", notable: false });
    expect(rearmsText(1)).toMatchObject({ label: "Re-armed 1 time", notable: true });
    expect(rearmsText(3).detail).toMatch(/several deserve a question/);
  });

  it("tags server entries, picks, payments and the viewer", () => {
    const rows = applicantRows(draw({ status: "revealed", winners: [3, 0], paid: [true, false] }), W(3));
    expect(rows.map((r) => [r.index, r.viaServer, r.pick, r.paid, r.mine])).toEqual([
      [0, false, 1, false, false],
      [1, true, null, false, false],
      [2, false, null, false, false],
      [3, true, 0, true, true],
    ]);
  });
});

describe("matching payments to recipients", () => {
  const d = draw({ status: "revealed", winners: [1, 3], paid: [true, true] });
  const bal = (accountIndex: number, owner: string, amount: bigint, mint = d.mint) => ({
    accountIndex,
    mint,
    owner,
    uiTokenAmount: { amount: amount.toString() },
  });

  it("finds the transaction where each recipient received the grant", () => {
    const txs: VaultTx[] = [
      // Pays recipient W(1) into a token account that existed with $5 in it.
      { signature: "sig-pay-1", preTokenBalances: [bal(1, d.address, usd(100)), bal(2, W(1), usd(5))], postTokenBalances: [bal(1, d.address, usd(50)), bal(2, W(1), usd(55))] },
      // Opens W(3)'s token account and pays it.
      { signature: "sig-pay-3", preTokenBalances: [bal(1, d.address, usd(50))], postTokenBalances: [bal(1, d.address, usd(0)), bal(4, W(3), usd(50))] },
    ];
    const paid = matchPayments(d, txs);
    expect(paid.get(W(1))).toBe("sig-pay-1");
    expect(paid.get(W(3))).toBe("sig-pay-3");
    expect(paid.has(d.address)).toBe(false);
  });

  it("skips failed transactions, other mints, other amounts and non-recipients", () => {
    const txs: VaultTx[] = [
      { signature: "failed", err: { InstructionError: [0, "Custom"] }, postTokenBalances: [bal(2, W(1), usd(50))] },
      { signature: "other-mint", postTokenBalances: [bal(2, W(1), usd(50), "OtherMint1111111111111111111111")] },
      { signature: "partial", postTokenBalances: [bal(2, W(1), usd(10))] },
      { signature: "not-picked", postTokenBalances: [bal(2, W(0), usd(50))] },
    ];
    expect(matchPayments(d, txs).size).toBe(0);
    expect(matchPayments(draw({ amountPerWinner: BigInt(0), winners: [1] }), txs).size).toBe(0);
  });
});

describe("pacing the live crank", () => {
  it("follows a step that landed after the server's 2-second pause", () => {
    expect(nextCrankDelay({ ok: true, action: "commit", stage: "picking" })).toBe(2000);
    expect(nextCrankDelay({ ok: true, action: "pay", stage: "paying", remaining: 2 })).toBe(2000);
  });

  it("stops when the draw is done or waits on someone", () => {
    expect(nextCrankDelay({ ok: true, action: "pay", stage: "complete", remaining: 0 })).toBeNull();
    expect(nextCrankDelay({ ok: true, action: "reveal", stage: "complete" })).toBeNull();
    expect(nextCrankDelay({ ok: true, action: "none", wait: "no_applicants" })).toBeNull();
    expect(nextCrankDelay({ ok: false, code: "NOT_FOUND" })).toBeNull();
    expect(nextCrankDelay({ ok: false, code: "FOREIGN_MINT" })).toBeNull();
    expect(nextCrankDelay({ ok: true, action: "none", mock: true })).toBeNull();
  });

  it("waits for blocks and honours retryAfterSec within bounds", () => {
    expect(nextCrankDelay({ ok: true, action: "none", wait: "waiting_for_blocks" })).toBe(2000);
    expect(nextCrankDelay({ ok: true, action: "none", wait: "accepting", retryAfterSec: 4 })).toBe(4000);
    expect(nextCrankDelay({ ok: false, code: "RATE_LIMITED", retryAfterSec: 1 })).toBe(3000);
    expect(nextCrankDelay({ ok: false, code: "CRANK_BUDGET", retryAfterSec: 3600 })).toBe(60_000);
    expect(nextCrankDelay({ ok: false, error: "Network error" })).toBe(8000);
  });
});

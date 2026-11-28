/**
 * Plain-language view helpers for the Fair Grants pages (app/grants/**): what
 * a grant draw offers, where it stands, the "Post grants" form check, the
 * applicant rows, which transaction paid each recipient, and when the page
 * asks the crank again. Pure, so the wording and the rules are unit-tested
 * (lib/fairView.test.ts) without a network.
 *
 * Words: these are grants, applicants and recipients. Never a raffle, a
 * lottery prize or "winning".
 */
import { cleanName } from "./circles";
import {
  checkCriteria,
  checkFairName,
  FAIR_PAYOUT_GRACE_SECS,
  FAIR_STAGE_LABELS,
  FAIR_VIA_RELAYER,
  fairStage,
  fullFunding,
  lockWinners,
  MAX_FAIR_OPEN_SECS,
  MAX_FAIR_WINNERS,
  type FairCloseState,
  type FairDrawView,
  type FairStage,
  type FairWait,
} from "./fair";
import { formatCountdown, formatDateTime, formatUsdShort, parseUsd } from "./format";
import type { FairDrawSummary } from "./server/fair";

const ZERO = BigInt(0);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ---------- what a draw offers ----------

type Offer = { amountPerWinner: bigint; winnersWanted: number };

/** "3 grants of $50", "1 grant of $2.50", or "5 places (no money involved)" for an allocation-only draw. */
export function describeGrants(d: Offer): string {
  return d.amountPerWinner > ZERO
    ? `${plural(d.winnersWanted, "grant")} of ${formatUsdShort(d.amountPerWinner)}`
    : `${plural(d.winnersWanted, "place")} (no money involved)`;
}

/** Compact, for list rows: "3 × $50", "5 places", or "No grants" when a lock offered none. */
export function grantsShort(d: Offer): string {
  if (d.amountPerWinner <= ZERO) return plural(d.winnersWanted, "place");
  return d.winnersWanted === 0 ? "No grants" : `${d.winnersWanted} × ${formatUsdShort(d.amountPerWinner)}`;
}

/** What to call a draw on screen: its cleaned name, or "Grant draw". */
export function grantTitle(d: { name: string }): string {
  return cleanName(d.name) || "Grant draw";
}

// ---------- list summaries ----------

/** One row of the list: the shape GET /api/fair/list returns. */
export type GrantSummary = FairDrawSummary;

/** A full draw as a list summary (the same rules as lib/server/fair.ts toFairDrawSummary), for demo mode. */
export function toGrantSummary(d: FairDrawView, nowSecs: number, relayer: string | null): GrantSummary {
  return {
    address: d.address,
    organizer: d.organizer,
    drawId: d.drawId.toString(),
    relayer: d.relayer,
    mint: d.mint,
    vault: d.vault,
    status: d.status,
    stage: fairStage(d, nowSecs),
    name: cleanName(d.name),
    criteria: cleanName(d.criteria),
    amountPerWinner: d.amountPerWinner.toString(),
    winnersWanted: d.winnersWanted,
    closesAt: d.closesAt,
    createdAt: d.createdAt,
    committedAt: d.committedAt,
    revealedAt: d.revealedAt,
    applicants: d.entrants.length,
    recipients: d.winners.length,
    paidCount: d.paid.filter(Boolean).length,
    googleSignIn: relayer !== null && d.relayer === relayer,
  };
}

/**
 * A summary's stage at `nowSecs` (the list is cached for a few seconds, so a
 * deadline may have passed since): the same rules as lib/fair.ts fairStage.
 */
export function summaryStage(
  s: Pick<GrantSummary, "status" | "closesAt" | "applicants" | "amountPerWinner" | "recipients" | "paidCount">,
  nowSecs: number,
): FairStage {
  switch (s.status) {
    case "open":
      if (nowSecs < s.closesAt) return "accepting";
      return s.applicants > 0 ? "ready_to_lock" : "no_applicants";
    case "committed":
      return "picking";
    case "revealed":
      return BigInt(s.amountPerWinner) > ZERO && s.paidCount < s.recipients ? "paying" : "complete";
    default:
      return "closed";
  }
}

export type BadgeTone = "brand" | "gold" | "neutral";

/** The stage as a short badge: green while people can apply, gold while the draw runs, grey once it is done. */
export function stageBadge(stage: FairStage): { label: string; tone: BadgeTone } {
  switch (stage) {
    case "accepting":
      return { label: FAIR_STAGE_LABELS.accepting, tone: "brand" };
    case "ready_to_lock":
      return { label: "Locking the list", tone: "gold" };
    case "picking":
      return { label: "Picking recipients", tone: "gold" };
    case "paying":
      return { label: "Paying recipients", tone: "gold" };
    case "complete":
      return { label: FAIR_STAGE_LABELS.complete, tone: "neutral" };
    default:
      return { label: FAIR_STAGE_LABELS[stage], tone: "neutral" };
  }
}

/** "Closes in 2d 4h" while open for applications; otherwise the stage in words. */
export function deadlineText(closesAt: number, stage: FairStage, nowSecs: number): string {
  if (stage === "accepting") return `Closes in ${formatCountdown(closesAt - nowSecs)}`;
  return FAIR_STAGE_LABELS[stage];
}

// ---------- the "Post grants" form ----------

export type DeadlinePreset = { secs: number; label: string; hint: string };

/** How long applications stay open. Ten minutes is long enough to share the link and watch the pick live. */
export const DEADLINE_PRESETS: readonly DeadlinePreset[] = [
  { secs: 10 * 60, label: "10 minutes", hint: "for a live demo" },
  { secs: 60 * 60, label: "1 hour", hint: "a quick round" },
  { secs: 24 * 60 * 60, label: "1 day", hint: "time to share" },
  { secs: 7 * 24 * 60 * 60, label: "1 week", hint: "a full call" },
];

/** A sanity cap per grant on this devnet demo (the program only needs the total to fit in a u64). */
export const MAX_GRANT_AMOUNT = BigInt(1_000_000) * BigInt(1_000_000);

export type PostGrantsInput = {
  name: string;
  criteria: string;
  /** Number of grants, as typed. */
  grants: string;
  /** Dollars per grant, as typed; empty or 0 = allocation only. */
  amount: string;
  /** Seconds from now until applications close. */
  deadlineSecs: number;
};

export type PostGrantsField = "name" | "criteria" | "grants" | "amount" | "deadline";

export type PostGrantsCheck =
  | {
      ok: true;
      value: { name: string; criteria: string; winnersWanted: number; amountPerWinner: bigint; closesInSecs: number };
    }
  | { ok: false; errors: Partial<Record<PostGrantsField, string>> };

const ZERO_AMOUNT = /^\$?\s*0*(\.0*)?$/;

/** Dollars per grant as typed: 0 for "" or "0" (allocation only), base units for an amount, null when invalid. */
export function parseGrantAmount(raw: string): bigint | null {
  const value = raw.trim();
  if (value === "" || ZERO_AMOUNT.test(value)) return ZERO;
  return parseUsd(value);
}

/** Mirrors create_fair_draw's checks, with friendly words (the program has the final say). */
export function checkPostGrants(input: PostGrantsInput): PostGrantsCheck {
  const errors: Partial<Record<PostGrantsField, string>> = {};
  const name = checkFairName(input.name);
  if (!name.ok) errors.name = name.error;
  const criteria = checkCriteria(input.criteria);
  if (!criteria.ok) errors.criteria = criteria.error;

  const grantsRaw = input.grants.trim();
  const winnersWanted = /^\d{1,3}$/.test(grantsRaw) ? Number(grantsRaw) : NaN;
  if (!(winnersWanted >= 1 && winnersWanted <= MAX_FAIR_WINNERS)) {
    errors.grants = `Choose between 1 and ${MAX_FAIR_WINNERS} grants.`;
  }

  const amountPerWinner = parseGrantAmount(input.amount);
  if (amountPerWinner === null) {
    errors.amount = "Enter an amount like 50 or 2.50, or 0 for places with no money (such as school seats).";
  } else if (amountPerWinner > MAX_GRANT_AMOUNT) {
    errors.amount = "Keep each grant at $1,000,000 or less.";
  }

  if (!Number.isInteger(input.deadlineSecs) || input.deadlineSecs < 60 || input.deadlineSecs > MAX_FAIR_OPEN_SECS) {
    errors.deadline = "Choose when applications close: from a minute to a year from now.";
  }

  if (Object.keys(errors).length > 0 || !name.ok || !criteria.ok || amountPerWinner === null) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name: name.value,
      criteria: criteria.value,
      winnersWanted,
      amountPerWinner,
      closesInSecs: input.deadlineSecs,
    },
  };
}

// ---------- funding ----------

export type FundingView = {
  /** Every grant funded: amount × grants. */
  full: bigint;
  /** In the grant vault now (undefined while loading). */
  have: bigint | undefined;
  /** Missing for every grant to be funded (0 when funded or allocation-only). */
  missing: bigint;
  /** 0 to 1, for a progress bar. */
  share: number;
  /** The grants the draw offers: as posted before the lock, on offer after it. */
  grants: number;
  /** The grants the vault covers now: what the lock would offer (lib/fair.ts lockWinners). */
  funded: number;
};

export function fundingView(d: Pick<FairDrawView, "amountPerWinner" | "winnersWanted">, have: bigint | undefined): FundingView {
  const full = fullFunding(d);
  const held = have ?? ZERO;
  const missing = full > held ? full - held : ZERO;
  const share = full > ZERO ? Math.min(1, Number((held * BigInt(1000)) / full) / 1000) : 1;
  return { full, have, missing, share, grants: d.winnersWanted, funded: lockWinners(d, held) };
}

/**
 * The funding line shown before the lock: "Fund before the deadline: 2 of 3
 * grants funded." At the deadline anyone can lock the list, and the lock
 * offers only the grants the vault can pay.
 */
export function fundingLine(f: Pick<FundingView, "grants" | "funded" | "have">): string {
  if (f.have === undefined) return "Checking the grant vault…";
  if (f.funded >= f.grants) return `✓ Every grant is funded (${plural(f.grants, "grant")}).`;
  return `Fund before the deadline: ${f.funded} of ${plural(f.grants, "grant")} funded. At the deadline anyone can lock the list, and the draw then offers only the grants the vault can pay.`;
}

/**
 * After the lock, what the draw offers: winnersWanted is then the number of
 * grants the vault could pay at the lock (possibly 0).
 */
export function offerAfterLock(d: Pick<FairDrawView, "amountPerWinner" | "winnersWanted">): string {
  if (d.amountPerWinner <= ZERO) return `${plural(d.winnersWanted, "place")} on offer (no money involved).`;
  if (d.winnersWanted === 0) return "No grants on offer: the vault held less than one grant when the list was locked, so nobody is picked.";
  return `${plural(d.winnersWanted, "grant")} of ${formatUsdShort(d.amountPerWinner)} on offer: what the vault could pay when the list was locked.`;
}

/** The page heading's short form after the lock: "2 grants of $50 on offer", or "No grants on offer". */
export function offerHeadline(d: Pick<FairDrawView, "amountPerWinner" | "winnersWanted">): string {
  if (d.amountPerWinner <= ZERO) return describeGrants(d);
  return d.winnersWanted === 0 ? "No grants on offer" : `${describeGrants(d)} on offer`;
}

/** The note a sponsor who is not the organizer sees before funding a draw. */
export const OUTSIDE_SPONSOR_NOTE =
  "You're not this draw's organizer. The vault doesn't record who paid: leftover money, grants still unpaid 30 days after the pick, and the whole balance of a draw with nobody on the list at the deadline go back to the organizer when they close it.";

// ---------- closing the draw (organizer) ----------

const graceDays = Math.round(FAIR_PAYOUT_GRACE_SECS / 86_400);

/** The close rules in one line, for the organizer and the How it works box. */
export const CLOSE_RULES = `The organizer can close a draw once every recipient is paid, or ${graceDays} days after the pick even if some are still unpaid, or after the deadline if nobody is on the list. Closing returns whatever is left in the vault to the organizer.`;

/** What the organizer's Close button says about the current state (lib/fair.ts fairCloseState). */
export function closeText(s: FairCloseState): string {
  switch (s.reason) {
    case "no_applicants":
      return "Nobody was on the list at the deadline. Closing the draw returns the vault's funds to you.";
    case "nothing_to_pay":
      return "Nothing is left to pay. Closing the draw returns whatever is in the vault to you.";
    case "all_paid":
      return "Every recipient is paid. Closing the draw returns whatever is left in the vault to you.";
    case "grace_passed":
      return `${plural(s.unpaid, "recipient")} could not be paid in the ${graceDays} days after the pick. You can close the draw now: what is left in the vault, their grants included, goes back to you.`;
    case "sweep":
      return "The draw is closed. Closing again moves anything sent to the vault since then to you.";
    case "unpaid":
      return `${plural(s.unpaid, "recipient")} still to be paid. Anyone can pay them; you can close the draw once they are paid, or from ${s.graceEndsAt === null ? "30 days after the pick" : formatDateTime(s.graceEndsAt)} (${graceDays} days after the pick) even if some are still unpaid.`;
    case "picking":
      return "The list is locked: the recipients have to be picked and paid before you can close the draw.";
    case "pending_lock":
      return "People applied, so the list will be locked and the recipients picked and paid before you can close the draw.";
    default:
      return "You can close the draw after the deadline if nobody is on the list, or once the recipients are paid.";
  }
}

// ---------- re-arms (verify panel) ----------

/** "Re-armed 0 times" with what it means: a re-arm gave the same locked list new blocks. */
export function rearmsText(rearms: number): { label: string; detail: string; notable: boolean } {
  if (rearms === 0) {
    return { label: "Re-armed 0 times", detail: "The pick used the first blocks after the lock.", notable: false };
  }
  return {
    label: `Re-armed ${rearms} time${rearms === 1 ? "" : "s"}`,
    detail:
      "Nobody sent the pick while the earlier blocks were still available, so the same locked list got new blocks. One re-arm can be bad luck; several deserve a question.",
    notable: true,
  };
}

// ---------- the applicant list ----------

export type ApplicantRow = {
  /** Position on the list (entry order). */
  index: number;
  wallet: string;
  /** Entered by the server for a verified Google sign-in (via = 1), not signed by the wallet itself. */
  viaServer: boolean;
  /** Pick order (0-based) when this applicant was picked, else null. */
  pick: number | null;
  paid: boolean;
  /** The signed-in user. */
  mine: boolean;
};

export function applicantRows(d: Pick<FairDrawView, "entrants" | "winners" | "paid">, me: string | null): ApplicantRow[] {
  const picks = new Map(d.winners.map((entrant, pick) => [entrant, pick]));
  return d.entrants.map((e, index) => {
    const pick = picks.get(index) ?? null;
    return {
      index,
      wallet: e.wallet,
      viaServer: e.via === FAIR_VIA_RELAYER,
      pick,
      paid: pick !== null && d.paid[pick] === true,
      mine: me !== null && e.wallet === me,
    };
  });
}

// ---------- which transaction paid each recipient ----------

type TokenBalanceLike = { accountIndex: number; mint: string; owner?: string | null; uiTokenAmount: { amount: string } };

/** What the page reads from each of the vault's transactions (a parsed transaction's meta). */
export type VaultTx = {
  signature: string;
  err?: unknown;
  preTokenBalances?: TokenBalanceLike[] | null;
  postTokenBalances?: TokenBalanceLike[] | null;
};

/**
 * Recipient wallet -> the signature that paid it: the transaction (one that
 * touched the grant vault) where that wallet's balance of the draw's mint went
 * up by exactly the grant. Failed transactions are skipped.
 */
export function matchPayments(
  d: Pick<FairDrawView, "mint" | "amountPerWinner" | "winners" | "entrants">,
  txs: VaultTx[],
): Map<string, string> {
  const out = new Map<string, string>();
  if (d.amountPerWinner <= ZERO) return out;
  const recipients = new Set(d.winners.map((i) => d.entrants[i]?.wallet).filter((w): w is string => Boolean(w)));
  for (const tx of txs) {
    if (tx.err) continue;
    const before = new Map<number, bigint>();
    for (const b of tx.preTokenBalances ?? []) if (b.mint === d.mint) before.set(b.accountIndex, BigInt(b.uiTokenAmount.amount));
    for (const b of tx.postTokenBalances ?? []) {
      const owner = b.owner ?? "";
      if (b.mint !== d.mint || !recipients.has(owner) || out.has(owner)) continue;
      const delta = BigInt(b.uiTokenAmount.amount) - (before.get(b.accountIndex) ?? ZERO);
      if (delta === d.amountPerWinner) out.set(owner, tx.signature);
    }
  }
  return out;
}

// ---------- the live reveal's crank ----------

/** POST /api/fair/crank's answer (and the demo crank's), as the page reads it. */
export type CrankReply = {
  ok: boolean;
  action?: "none" | "commit" | "reveal" | "rearm" | "pay";
  stage?: FairStage;
  wait?: FairWait;
  message?: string;
  error?: string;
  code?: string;
  signature?: string;
  /** Pick positions paid by this step. */
  paid?: number[];
  /** When they were paid one by one: the signature of each entry of `paid` (otherwise `signature` paid them all). */
  paidSignatures?: string[];
  remaining?: number;
  retryAfterSec?: number;
  mock?: boolean;
};

/** Waits after which nothing more happens without someone acting (closing) or the deadline. */
const STOP_WAITS = new Set<FairWait>(["no_applicants", "complete", "closed"]);
const STOP_CODES = new Set(["NOT_FOUND", "FOREIGN_MINT"]);

/**
 * Milliseconds until the page asks the crank again, or null to stop. The
 * server takes one step per draw every 2 seconds, so a step that landed is
 * followed 2 seconds later; "not yet" answers are retried as the server asks.
 */
export function nextCrankDelay(reply: CrankReply): number | null {
  const retry = (fallbackSecs: number, minSecs = 2) =>
    Math.min(60, Math.max(minSecs, reply.retryAfterSec ?? fallbackSecs)) * 1000;
  if (!reply.ok) {
    if (reply.code && STOP_CODES.has(reply.code)) return null;
    if (reply.code === "RATE_LIMITED" || reply.code === "CRANK_BUDGET") return retry(15, 3);
    return retry(8, 3);
  }
  if (reply.mock && reply.action === "none" && !reply.wait) return null;
  if (reply.stage === "complete" || reply.stage === "closed") return null;
  if (reply.action && reply.action !== "none") return 2000;
  if (reply.wait && STOP_WAITS.has(reply.wait)) return null;
  // "waiting_for_blocks", "accepting" (the chain clock lags a little), "already on it", "almost there".
  return retry(2);
}

/** True for the stages in which the page drives the draw forward with the crank. */
export function crankDue(stage: FairStage): boolean {
  return stage === "ready_to_lock" || stage === "picking" || stage === "paying";
}

// ---------- sharing ----------

/** The text posted with a grant's link: what it is (a devnet demo), with no promises the program doesn't make. */
export function grantShareText(d: Offer & { name: string }): string {
  return `Apply for ${grantTitle(d)} (${describeGrants(d)}) on LuckySave. The recipients are picked by a draw anyone can check, on Solana devnet with test dollars.`;
}

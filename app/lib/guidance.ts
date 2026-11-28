/**
 * Plain-language guidance for savers, as data the components render: the
 * first-save steps, what a payment waiting in a deposit box needs, when a
 * saver's money counts (docs/SPEC.md "Draw weight", "Deposit box"), and what
 * "Verify this draw" proved. Pure, so the wording rules are unit-tested
 * (lib/guidance.test.ts).
 */
import { chanceOf } from "./circles";
import { MAX_SAVERS, MIN_DEPOSIT, USDC_UNIT } from "./constants";
import { formatUsd } from "./format";
import type { PoolView } from "./program";
import type { DrawVerification, ProducerVerdict, WalkRow } from "./verifyDraw";

const ZERO = BigInt(0);
const ONE = BigInt(1);

// ---------- first save ----------

/** The first save the guide suggests: what the devnet faucet sends per request ($2). */
export const FIRST_SAVE = BigInt(2) * USDC_UNIT;

export type OnboardingStep =
  /** The account balance hasn't loaded yet: say "Checking your account…", never "$0". */
  | { step: "checking" }
  /** Less than the $1 minimum in the account and nothing saved: get test dollars first. */
  | { step: "get-dollars" }
  /** Test dollars arrived, nothing saved yet. `suggested` is preselected only when the balance covers it. */
  | { step: "save"; suggested: bigint | null };

/**
 * The first-save guide ("1. Get test dollars, 2. Save $2, 3. See when your
 * savings count") for someone with nothing saved in this circle. Null once
 * they have savings, or while a payment is still on its way to their savings
 * (the pending-deposit notices cover that, and must not offer a second payment).
 */
export function onboardingStep(p: {
  walletDollars: bigint | undefined;
  savings: bigint;
  /** Dollars waiting in the saver's deposit box (Google sign-in). */
  waiting?: bigint;
  /** Payments sent through the server's deposit address and not credited yet. */
  pendingCredits?: number;
}): OnboardingStep | null {
  if (p.savings > ZERO || (p.waiting ?? ZERO) > ZERO || (p.pendingCredits ?? 0) > 0) return null;
  if (p.walletDollars === undefined) return { step: "checking" };
  if (p.walletDollars < MIN_DEPOSIT) return { step: "get-dollars" };
  return { step: "save", suggested: p.walletDollars >= FIRST_SAVE ? FIRST_SAVE : null };
}

// ---------- deposit box (Google sign-in) ----------

export type DepositBoxState =
  | { kind: "empty" }
  /** A draw is running: the payment can go into savings once it finishes. */
  | { kind: "drawing"; amount: bigint }
  /** Under the $1 minimum: adding `missing` more lets it all go in together. */
  | { kind: "below-minimum"; amount: bigint; missing: bigint }
  /** The circle is full and this saver has no place in it. */
  | { kind: "full"; amount: bigint }
  /** Ready: "Finish deposit" moves it into savings. */
  | { kind: "ready"; amount: bigint };

/** What a payment waiting in `owner`'s deposit box needs before it becomes savings (docs/SPEC.md `sweep_deposit`). */
export function depositBoxState(
  pool: Pick<PoolView, "status" | "savers">,
  owner: string,
  waiting: bigint | undefined,
): DepositBoxState {
  const amount = waiting ?? ZERO;
  if (amount <= ZERO) return { kind: "empty" };
  if (pool.status === "drawing") return { kind: "drawing", amount };
  if (amount < MIN_DEPOSIT) return { kind: "below-minimum", amount, missing: MIN_DEPOSIT - amount };
  const placed = pool.savers.some((s) => s.owner === owner);
  if (!placed && pool.savers.length >= MAX_SAVERS) return { kind: "full", amount };
  return { kind: "ready", amount };
}

// ---------- when savings count ----------

export type Eligibility =
  /** Not saving in this circle. */
  | { kind: "none"; drawNumber: number }
  /** Before the first draw every deposit counts right away (round 0). */
  | { kind: "first-draw"; drawNumber: number }
  /** Nobody's money counts in the next draw: `start_draw` postpones it, and then every current dollar counts. */
  | { kind: "postpone"; drawNumber: number }
  /** All of this saver's money arrived since the last draw: it counts from the draw after next. */
  | { kind: "fresh-only"; drawNumber: number; countsFrom: number }
  /** Part counts in the next draw; `pending` (added since the last draw) counts from the one after. */
  | { kind: "mixed"; drawNumber: number; pending: bigint; countsFrom: number }
  /** Everything this saver has counts in the next draw. */
  | { kind: "counting"; drawNumber: number };

/** Which draw a saver's money counts in (docs/SPEC.md "Draw weight", `start_draw`'s zero-weight branch). */
export function eligibility(pool: PoolView, owner: string | null): Eligibility {
  const c = chanceOf(pool, owner);
  const drawNumber = c.drawNumber;
  if (c.balance === ZERO) return { kind: "none", drawNumber };
  if (pool.round === 0) return { kind: "first-draw", drawNumber };
  if (pool.status === "open" && c.total === ZERO) return { kind: "postpone", drawNumber };
  if (c.weight === ZERO) return { kind: "fresh-only", drawNumber, countsFrom: drawNumber + 1 };
  if (c.pending > ZERO) return { kind: "mixed", drawNumber, pending: c.pending, countsFrom: drawNumber + 1 };
  return { kind: "counting", drawNumber };
}

/** One sentence for the saver's balance card. */
export function eligibilityText(e: Eligibility, round: number): string {
  switch (e.kind) {
    case "none":
      return "Save at least $1 to get tickets in a draw.";
    case "first-draw":
      return `Before the first draw, every dollar you save counts right away in draw #${e.drawNumber}.`;
    case "postpone":
      return `No savings qualify for draw #${e.drawNumber} yet. When this draw is attempted, it is postponed by one interval and current savings become eligible.`;
    case "fresh-only":
      return `Saved successfully. This money is not eligible for draw #${e.drawNumber}; it normally starts counting in draw #${e.countsFrom}.`;
    case "mixed":
      return `${formatUsd(e.pending)} you added since draw #${round} is not eligible for draw #${e.drawNumber}; it normally starts counting in draw #${e.countsFrom}.`;
    case "counting":
      return `Your chance counts the money you held since draw #${round}. New deposits count from draw #${e.drawNumber + 1}.`;
  }
}

/** Shown next to any chance while the circle is open: odds still move until `start_draw` freezes the weights. */
export const ODDS_ESTIMATE_NOTE = "Current estimate; final odds are fixed when the draw starts.";

// ---------- "Verify this draw" ----------

export type VerifyCheck = { id: "weights" | "ticket" | "winner"; label: string; ok: boolean };

/**
 * The three checks the summary shows under the Verify button. A check passes
 * only when it was compared with the stored value and matched; `ok` also needs
 * every other check of the verifier (block slots, the random value).
 */
export function verifySummary(result: DrawVerification): { ok: boolean; checks: VerifyCheck[] } {
  const weights = result.walk.totalMatchesSnapshot && result.ticket.snapshotTotal > ZERO;
  const ticket = result.random.matches === true && result.ticket.matches === true;
  const winner = result.walk.winnerIndex !== null && result.walk.matchesIndex === true && result.walk.matchesWinner === true;
  return {
    ok: result.ok && weights && ticket && winner,
    checks: [
      { id: "weights", label: weights ? "Weights add up" : "Weights don't add up", ok: weights },
      { id: "ticket", label: ticket ? "Ticket matches" : "Ticket doesn't match", ok: ticket },
      { id: "winner", label: winner ? "Winner matches" : "Winner doesn't match", ok: winner },
    ],
  };
}

/** What the check covers, and what it does not (docs/SPEC.md "Known limitations"). */
export const VERIFY_SCOPE =
  "This checks the calculation. It does not prove the block producer could not influence the randomness.";

/** The tickets a saver held in a draw, or why they held none. */
export function ticketRangeLabel(row: Pick<WalkRow, "balance" | "rangeStart" | "rangeEnd">): string {
  if (row.balance <= ZERO) return "Not eligible for this draw · 0 tickets";
  const first = row.rangeStart.toLocaleString("en-US");
  if (row.balance === ONE) return `ticket ${first}`;
  return `tickets ${first} – ${(row.rangeEnd - ONE).toLocaleString("en-US")}`;
}

/** Facts about who made the two blocks. None of them changes what the calculation check proves. */
export function producerText(verdict: ProducerVerdict): string {
  switch (verdict) {
    case "different":
      return "The network's leader schedule shows blocks A and B were made by two different validators.";
    case "same-producer":
      return "The network's leader schedule shows one validator made both blocks this time.";
    case "same-block":
      return "No block was made in the 8 slots after the target, so blocks A and B are the same block this time.";
    case "unknown":
      return "The network no longer shows who made these blocks (its leader schedule only covers recent slots).";
  }
}

/** The randomness limit, in the words the whole app uses. */
export const RANDOMNESS_LIMIT =
  "The hashes come from two leader windows, but the producer of the later block could still bias the result by skipping its slot. A VRF (MagicBlock or ORAO) is the planned upgrade.";

// ---------- sharing ----------

/** The text posted with a circle's invite link: what this is (a devnet demo), without promises the program doesn't make. */
export function inviteText(poolId: bigint | number | string, name?: string | null): string {
  const circle = name?.trim() || `Circle #${String(poolId)}`;
  return `I'm trying LuckySave, prize-linked savings on Solana devnet with test dollars: one saver wins each draw, and deposits are never used for prizes. Join ${circle}:`;
}

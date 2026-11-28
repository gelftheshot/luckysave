// Turns program, wallet, RPC and Pollar failures into plain-language messages.

/**
 * Program error names in declaration order (Anchor custom codes start at 6000).
 * Append only, like the program; lib/program.test.ts checks this list against the IDL.
 */
export const PROGRAM_ERRORS: { name: string; message: string }[] = [
  { name: "PoolFull", message: "This circle is full (64 savers). Only people already saving here can add more." },
  { name: "DrawInProgress", message: "A draw is running right now. Saving and withdrawals resume when it finishes." },
  { name: "DrawNotReady", message: "The next draw is not open yet." },
  { name: "NoPrize", message: "There is no prize to draw yet." },
  { name: "NoSavers", message: "Nobody is saving in this circle yet." },
  {
    name: "TargetSlotNotReached",
    message: "The two blocks this draw needs haven't been produced yet. Try again in a few seconds.",
  },
  { name: "DrawExpired", message: "The draw window passed. The draw needs to be re-armed." },
  { name: "RearmNotAllowed", message: "This draw can still finish, so it can't be re-armed. Run the draw instead." },
  { name: "InsufficientBalance", message: "That is more than your savings balance." },
  { name: "SaverNotFound", message: "We couldn't find savings for this account in this circle." },
  { name: "Unauthorized", message: "This account isn't allowed to do that." },
  { name: "UnallocatedFundsMissing", message: "Your deposit hasn't arrived in the circle yet. Please try again shortly." },
  { name: "AmountTooSmall", message: "The minimum deposit is $1 (and other amounts must be more than $0)." },
  { name: "MathOverflow", message: "That amount is too large." },
  { name: "InvalidSlotHashes", message: "The draw couldn't read the network's block hashes. Please try again." },
  { name: "InvalidDrawInterval", message: "Draws can be every 1 minute at the fastest and every 30 days at the slowest." },
  { name: "NextDrawTooFar", message: "The next draw can be at most 30 days away." },
  {
    name: "RemainderTooSmall",
    message: "Leave at least $1 saved, or withdraw everything. Savings can't drop below $1.",
  },
  {
    name: "InvalidName",
    message: "Circle names need 1 to 32 characters. Emoji and accented letters count as 2 to 4.",
  },
  {
    name: "DepositBoxEmpty",
    message: "Your payment hasn't arrived in your deposit box yet. Try again in a few seconds.",
  },
  // ---------- Fair Grants (6020 to 6041) ----------
  { name: "FairNotOpen", message: "Applications are closed: the applicant list is already locked." },
  {
    name: "FairClosedForEntries",
    message: "This grant draw's deadline has passed, so applications and removals are closed.",
  },
  { name: "FairFull", message: "This grant draw is full: it already has 200 applicants." },
  { name: "AlreadyEntered", message: "You've already applied. You're on the applicant list." },
  { name: "NotEntrant", message: "That account isn't on the applicant list." },
  { name: "FairNotCommitted", message: "The applicant list has to be locked before the recipients can be picked." },
  { name: "FairNotRevealed", message: "The recipients haven't been picked yet." },
  // Kept for its code only: the lock now offers just the grants the vault can pay, so this never happens in practice.
  { name: "Underfunded", message: "The grant vault doesn't hold enough to pay every recipient." },
  { name: "AlreadyPaid", message: "This recipient has already been paid." },
  { name: "NothingToPay", message: "This draw hands out places, not money, so there is nothing to fund or pay." },
  { name: "InvalidWinnersWanted", message: "Choose between 1 and 20 grants." },
  {
    name: "InvalidCriteria",
    message: "Keep the criteria to 200 characters. Emoji and accented letters count as 2 to 4.",
  },
  {
    name: "InvalidFairName",
    message: "Grant names need 1 to 32 characters. Emoji and accented letters count as 2 to 4.",
  },
  { name: "InvalidDeadline", message: "The deadline must be in the future and at most a year away." },
  {
    name: "DeadlineNotReached",
    message: "Applications are still open. The list can be locked once the deadline passes.",
  },
  {
    name: "NoEntrants",
    message: "Nobody applied, so there's no list to lock. The organizer can close the draw to get the funds back.",
  },
  {
    name: "RevealExpired",
    message: "The window for picking the recipients passed. The draw needs to be re-armed, which anyone can do.",
  },
  {
    name: "FairRearmNotAllowed",
    message: "The recipients can still be picked from the current blocks, so the draw can't be re-armed. Pick them instead.",
  },
  { name: "NotAWinner", message: "That account isn't one of the recipients." },
  {
    name: "CloseNotAllowed",
    message:
      "This draw can't be closed yet: every recipient has to be paid first, or 30 days must pass after the pick. A draw with nobody on the list can close once the deadline passes.",
  },
  {
    name: "RemovedByOrganizer",
    message: "The organizer removed this account from this grant draw, so it can't apply again.",
  },
  // Reserved: the program no longer returns it (removals before the deadline are never refused).
  { name: "TooManyRemovals", message: "Too many applicants have been removed from this grant draw." },
];

/**
 * Anchor's own error codes the app can meet (anchor-lang ErrorCode), with the
 * wording for them. 3010: an entry without the draw's relayer co-signing it.
 * 2015: a token account whose owner is not the one the program expects (for
 * example a grant recipient who gave their token account away).
 */
const ANCHOR_ERRORS: Record<number, { name: string; message: string }> = {
  3010: {
    name: "AccountNotSigner",
    message: "The server must co-sign every application, and this one was sent without it. Apply from the grant's page, which gets that signature for you.",
  },
  2015: {
    name: "ConstraintTokenOwner",
    message: "That token account belongs to someone else, so the program refused it.",
  },
};
const ANCHOR_BY_NAME = new Map(Object.values(ANCHOR_ERRORS).map((e) => [e.name, e]));

/** Anchor's own error (3010 AccountNotSigner, 2015 ConstraintTokenOwner) behind `err`, if any. */
export function anchorErrorName(err: unknown): string | null {
  const text = errorText(err);
  const named = /Error Code: (\w+)/.exec(text)?.[1];
  if (named && ANCHOR_BY_NAME.has(named)) return named;
  const hex = /custom program error: (0x[0-9a-f]+)/i.exec(text)?.[1];
  if (hex) return ANCHOR_ERRORS[parseInt(hex, 16)]?.name ?? null;
  const dec = /"Custom":\s*(\d+)/.exec(text)?.[1];
  if (dec) return ANCHOR_ERRORS[Number(dec)]?.name ?? null;
  return null;
}

const BY_NAME = new Map(PROGRAM_ERRORS.map((e, i) => [e.name, { ...e, code: 6000 + i }]));
const BY_CODE = new Map(PROGRAM_ERRORS.map((e, i) => [6000 + i, { ...e, code: 6000 + i }]));

export function programErrorName(err: unknown): string | null {
  const text = errorText(err);
  const named = /Error Code: (\w+)/.exec(text)?.[1];
  if (named && BY_NAME.has(named)) return named;
  const hex = /custom program error: (0x[0-9a-f]+)/i.exec(text)?.[1];
  if (hex) return BY_CODE.get(parseInt(hex, 16))?.name ?? null;
  const dec = /"Custom":\s*(\d+)/.exec(text)?.[1];
  if (dec) return BY_CODE.get(Number(dec))?.name ?? null;
  const anchorCode = (err as { error?: { errorCode?: { code?: string } } })?.error?.errorCode?.code;
  if (anchorCode && BY_NAME.has(anchorCode)) return anchorCode;
  return null;
}

function errorText(err: unknown): string {
  if (!err) return "";
  if (typeof err === "string") return err;
  const e = err as { message?: string; logs?: string[]; transactionLogs?: string[] };
  const logs = e.logs ?? e.transactionLogs ?? [];
  return [e.message ?? String(err), ...logs].join("\n");
}

const POLLAR_MESSAGES: Record<string, string> = {
  SDK_CONFIRMATION_DECLINED: "You cancelled the payment.",
  SDK_CONFIRMATION_UNAVAILABLE: "Please refresh the page and try again.",
  TX_INSUFFICIENT_BALANCE: "You don't have enough dollars in your account for that.",
  TX_NO_TRUSTLINE: "Your account hasn't received any test dollars yet. Tap “Get test dollars” first.",
  SDK_WALLET_NOT_READY: "Your account is still being set up. Try again in a few seconds.",
  SDK_WALLET_REQUIRED: "Your account isn't ready yet. Please sign out and in again.",
  SDK_AUTH_TOKEN_EXPIRED: "Your session expired. Please sign in again.",
  SDK_AUTH_INVALID_TOKEN: "Your session is no longer valid. Please sign in again.",
  SDK_TOKEN_WRONG_APPLICATION: "This session belongs to a different app. Please sign in again.",
  SDK_CREDITS_INSUFFICIENT: "Payments are paused for this app right now. Please try again later.",
  SDK_BILLING_OVERDUE: "Payments are paused for this app right now. Please try again later.",
  TX_SUBMIT_UNCONFIRMED: "The network is slow. Your payment may still go through; check again in a minute.",
  SDK_NETWORK_TIMEOUT: "The connection timed out. Please try again.",
  RATE_LIMITED: "Too many attempts. Please wait a moment.",
};

export function pollarMessage(code: string | undefined, fallback?: string): string {
  if (code && POLLAR_MESSAGES[code]) return POLLAR_MESSAGES[code];
  return fallback || "Something went wrong with the payment. Please try again.";
}

/**
 * Pollar errors after which paying the server's fallback address instead
 * cannot help (the user, the account or the app is the problem), or where the
 * first payment may still go through (never pay twice).
 */
const NO_FALLBACK = new Set([
  "SDK_CONFIRMATION_DECLINED",
  "SDK_CONFIRMATION_UNAVAILABLE",
  "TX_INSUFFICIENT_BALANCE",
  "TX_NO_TRUSTLINE",
  "SDK_WALLET_NOT_READY",
  "SDK_WALLET_REQUIRED",
  "SDK_CREDITS_INSUFFICIENT",
  "SDK_BILLING_OVERDUE",
  "RATE_LIMITED",
  "SDK_AUTH_TOKEN_EXPIRED",
  "SDK_AUTH_INVALID_TOKEN",
  "POLLAR_NOT_CONFIGURED",
  "TX_SUBMIT_UNCONFIRMED",
  "SDK_NETWORK_TIMEOUT",
]);

/**
 * True when a failed Pollar payment to the deposit box may be retried through
 * the server's fallback address: nothing was submitted (no transaction hash)
 * and the error is not one a different address cannot fix. This is how Pollar
 * refusing an off-curve (program-owned) address such as a deposit box shows up.
 */
export function mayUseFallback(outcome: { hash?: string; code?: string }): boolean {
  return !outcome.hash && !NO_FALLBACK.has(outcome.code ?? "");
}

/**
 * Retired wording that older messages (lib/actions.ts, the API routes) may
 * still contain, mapped to the current copy: the deposit-box button is
 * “Finish deposit”, a draw has no fixed end time, devnet SOL is not described
 * as free, and a postponed draw keeps its number.
 */
const RETIRED_COPY: [RegExp, string][] = [
  [/[“"]Add it to my savings[”"]/g, "“Finish deposit”"],
  [/Deposits and withdrawals reopen in a minute\./g, "Saving and withdrawals resume when it finishes."],
  [/Deposits reopen in a minute\./g, "Saving resumes when it finishes."],
  [/Withdrawals reopen in a minute\./g, "Withdrawals resume when it finishes."],
  [/\bget free devnet SOL\b/g, "get devnet SOL"],
  [
    /Every dollar in this circle arrived after the last draw, so the draw moved back one round\. From now on, all of it counts\./g,
    "No savings qualified for this draw yet, so it was postponed by one interval. All current savings now count in it.",
  ],
];

/** A message from an action or the server, in the app's current wording. */
export function currentCopy(message: string): string {
  return RETIRED_COPY.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), message);
}

/** Where Phantom's devnet switch is. LuckySave runs on devnet; Phantom starts on mainnet. */
export const PHANTOM_DEVNET_HINT = "Settings → Developer Settings → Testnet Mode on, network Solana Devnet";

/** Best-effort human message for anything thrown by wallets, RPC or the program. */
export function humanizeError(err: unknown): string {
  const name = programErrorName(err);
  if (name) return BY_NAME.get(name)!.message;
  const anchor = anchorErrorName(err);
  if (anchor) return ANCHOR_BY_NAME.get(anchor)!.message;
  const text = errorText(err);
  if (/user rejected|rejected the request|declined|cancel/i.test(text)) return "You cancelled the request.";
  // A new circle or grant draw whose random id was just taken (its address already exists).
  if (/already in use/i.test(text)) return "That number was just taken. Please try again.";
  if (/insufficient funds|insufficient lamports|no record of a prior credit/i.test(text))
    return "Your account needs a little devnet SOL for network fees. Tap “Get test dollars”, or get devnet SOL at faucet.solana.com.";
  if (/TokenAccountNotFound|could not find account|AccountNotInitialized|3012/i.test(text))
    return "You don't have any test dollars yet. Tap “Get test dollars” first.";
  if (/blockhash not found|block height exceeded|expired/i.test(text))
    return "The network took too long. Please try again.";
  if (/failed to fetch|network|ECONN|timeout/i.test(text)) return "We couldn't reach the network. Please try again.";
  if (/wallet not connected|WalletNotConnected/i.test(text)) return "Connect Phantom first.";
  const short = (err as { message?: string })?.message;
  return short && short.length < 160 ? short : "Something went wrong. Please try again.";
}

/**
 * Like humanizeError, for a transaction Phantom signed and sent. Phantom
 * starts on mainnet, where this devnet transaction's blockhash, accounts and
 * SOL don't exist, so it fails with errors that look like a slow network or an
 * empty account. Those get the devnet switch as the likely fix; program errors
 * and cancellations do not.
 */
export function walletErrorMessage(err: unknown): string {
  if (programErrorName(err) || anchorErrorName(err)) return humanizeError(err);
  const text = errorText(err);
  if (/user rejected|rejected the request|declined|cancel/i.test(text)) return humanizeError(err);
  if (/blockhash not found|block height exceeded/i.test(text)) {
    return `Phantom couldn't send this test-network transaction. It is probably on mainnet: switch it to devnet (${PHANTOM_DEVNET_HINT}), then try again.`;
  }
  if (/no record of a prior credit|insufficient funds|insufficient lamports|AccountNotFound|could not find account|simulation failed|unexpected error/i.test(text)) {
    return `${humanizeError(err)} If Phantom is on mainnet, switch it to devnet: ${PHANTOM_DEVNET_HINT}.`;
  }
  return humanizeError(err);
}

// Turns program, wallet, RPC and Pollar failures into plain-language messages.

/** Program error names in declaration order (Anchor custom codes start at 6000). */
export const PROGRAM_ERRORS: { name: string; message: string }[] = [
  { name: "PoolFull", message: "The pool is full right now (64 savers). Please try again later." },
  { name: "DrawInProgress", message: "A draw is happening right now. Deposits and withdrawals reopen in a minute." },
  { name: "DrawNotReady", message: "The next draw is not open yet." },
  { name: "NoPrize", message: "There is no prize to draw yet." },
  { name: "NoSavers", message: "Nobody is saving in the pool yet." },
  { name: "TargetSlotNotReached", message: "The winning block has not been produced yet. Try again in a few seconds." },
  { name: "DrawExpired", message: "The draw window passed. The draw needs to be re-armed." },
  { name: "RearmNotAllowed", message: "The draw cannot be re-armed yet." },
  { name: "InsufficientBalance", message: "That is more than your savings balance." },
  { name: "SaverNotFound", message: "We couldn't find savings for this account." },
  { name: "Unauthorized", message: "This account isn't allowed to do that." },
  { name: "UnallocatedFundsMissing", message: "Your deposit hasn't arrived in the pool yet. Please try again shortly." },
  { name: "AmountTooSmall", message: "The minimum amount is $0.10." },
  { name: "MathOverflow", message: "That amount is too large." },
  { name: "InvalidSlotHashes", message: "The draw couldn't read the network's block hashes. Please try again." },
];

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

/** Best-effort human message for anything thrown by wallets, RPC or the program. */
export function humanizeError(err: unknown): string {
  const name = programErrorName(err);
  if (name) return BY_NAME.get(name)!.message;
  const text = errorText(err);
  if (/user rejected|rejected the request|declined|cancel/i.test(text)) return "You cancelled the request.";
  if (/insufficient funds|insufficient lamports|no record of a prior credit/i.test(text))
    return "Your account needs a little SOL for network fees. Tap “Get test dollars” to get some.";
  if (/TokenAccountNotFound|could not find account|AccountNotInitialized|3012/i.test(text))
    return "You don't have any test dollars yet. Tap “Get test dollars” first.";
  if (/blockhash not found|block height exceeded|expired/i.test(text))
    return "The network took too long. Please try again.";
  if (/failed to fetch|network|ECONN|timeout/i.test(text)) return "We couldn't reach the network. Please try again.";
  if (/wallet not connected|WalletNotConnected/i.test(text)) return "Connect Phantom first.";
  const short = (err as { message?: string })?.message;
  return short && short.length < 160 ? short : "Something went wrong. Please try again.";
}

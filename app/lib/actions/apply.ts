/**
 * The "apply for a grant" Solana Action (blink), framework-agnostic so it can
 * be unit-tested with a fake Connection. app/api/actions/apply/route.ts wires
 * it up, and the grant page's wallet apply calls the same POST.
 *
 *   GET  /api/actions/apply?draw=<FairDraw address>             -> ActionGetResponse: grant, criteria,
 *                                                                  "N x $X", applicants, time left
 *   POST /api/actions/apply?draw=<FairDraw address>  { account } -> an enter_fair_draw transaction,
 *                                                                  partially signed by the relayer
 *
 * Every entry needs the draw's relayer as a co-signer (it applies its rate
 * limits first), so the server builds the transaction itself and signs it
 * before returning it: exactly one enter_fair_draw(entrant = account), with
 * `account` as the signer (via 0) and the fee payer, the relayer as the
 * co-signer, and the server's own recent blockhash. The wallet adds its
 * signature and sends it. The server never signs a transaction a client sent,
 * so a wallet can only ever apply for itself, and the relayer (read-only, not
 * the fee payer) spends nothing.
 *
 * Only draws that use the app's test dollars and whose relayer is this
 * server's key are served; a wallet the organizer removed is refused.
 */
import type { ActionGetResponse, ActionPostRequest, ActionPostResponse, ActionsJson, CompletedAction } from "@solana/actions";
import { LAMPORTS_PER_SOL, PublicKey, type Connection, type Keypair } from "@solana/web3.js";
import { cleanName } from "../circles";
import { isMockMode } from "../config";
import {
  applyBlinkApiUrl,
  entryProblem,
  FAIR_STAGE_LABELS,
  fairStage,
  fairTitle,
  fetchFairDraw,
  FOREIGN_RELAYER_MESSAGE,
  grantPath,
  parseFairDrawAddress,
  type FairDrawView,
} from "../fair";
import { formatCountdown, formatUsdShort, shortAddress } from "../format";
import { ENV_USDC_MINT } from "../program";
import { buildCosignedEntry, removedWallets, serializePartiallySigned } from "../server/fair";
import { actionError, actionJson, requestOrigin, SHORT_CACHE } from "./spec";

/** Image served from app/public (the same artwork as the join blink). */
export const APPLY_ICON_PATH = "/blinks/luckysave-join.png";
/** The applicant pays the fee and must keep its rent-exempt minimum (~0.00089 SOL) after it. */
export const MIN_FEE_LAMPORTS = Math.round(0.001 * LAMPORTS_PER_SOL);

/** actions.json rule: https://site/grants/<address> -> https://site/api/actions/apply?draw=<address>. */
export const APPLY_ACTIONS_RULE: ActionsJson["rules"][number] = {
  pathPattern: "/grants/*",
  apiPath: "/api/actions/apply?draw=*",
};

/** The answer of a co-signing budget: ok, or when to try again. */
export type CosignBudget = { ok: true } | { ok: false; retryAfterSec: number };

export type ApplyDeps = {
  connection: Connection;
  /** Defaults to the env (demo mode when NEXT_PUBLIC_PROGRAM_ID or NEXT_PUBLIC_POOL_ID is missing). */
  mockMode?: boolean;
  /** Unix seconds (for tests). */
  nowSecs?: number;
  /** The app's test-dollar mint (defaults to NEXT_PUBLIC_USDC_MINT). */
  mint?: PublicKey;
  /** The server key that co-signs entries (the relayer); null when it is not configured. */
  relayer: Keypair | null;
  /**
   * Asked right before the relayer co-signs `account`'s entry to `draw` (its
   * rate limits: per wallet, per IP, per draw and in total). Defaults to yes.
   */
  mayCosign?: (p: { account: string; draw: string }) => CosignBudget;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "3 grants of $2" or "10 places (no money involved)". */
export function describeOffer(draw: Pick<FairDrawView, "amountPerWinner" | "winnersWanted">): string {
  return draw.amountPerWinner > BigInt(0)
    ? `${plural(draw.winnersWanted, "grant")} of ${formatUsdShort(draw.amountPerWinner)}`
    : `${plural(draw.winnersWanted, "place")} (no money involved)`;
}

function timeLeft(draw: FairDrawView, nowSecs: number): string {
  const stage = fairStage(draw, nowSecs);
  return stage === "accepting" ? `applications close in ${formatCountdown(draw.closesAt - nowSecs)}` : FAIR_STAGE_LABELS[stage].toLowerCase();
}

export function describeGrant(draw: FairDrawView, nowSecs: number): string {
  const criteria = cleanName(draw.criteria);
  const money =
    draw.amountPerWinner > BigInt(0)
      ? "On devnet, grants are sponsor-funded test dollars, paid straight to each recipient's account."
      : "The organizer hands out the places; the pick itself happens on-chain.";
  return (
    `${describeOffer(draw)} · ${plural(draw.entrants.length, "applicant")} · ${timeLeft(draw, nowSecs)}. ` +
    `Who can apply: ${criteria || "the organizer published no criteria"}. ` +
    `There's no entry fee, only a tiny devnet network fee; LuckySave's server co-signs each application after its rate limit. ` +
    `When applications close, the applicant list is locked before any random number exists, ` +
    `then the recipients are picked from two later Solana block hashes, and anyone can re-check the result. ${money} ` +
    `Posted by ${shortAddress(draw.organizer)}; the name and criteria are the organizer's own words.`
  );
}

/**
 * The Apply card. `appRelayer` is this server's co-signing key (null when it
 * has none: then nobody can apply through this site); leave it out to skip
 * that check.
 */
export function buildApplyAction(p: { origin: string; draw: FairDrawView; nowSecs: number; appRelayer?: string | null }): ActionGetResponse {
  const { draw } = p;
  const action: ActionGetResponse = {
    type: "action",
    icon: `${p.origin}${APPLY_ICON_PATH}`,
    title: `Apply: ${fairTitle(draw)}`,
    description: describeGrant(draw, p.nowSecs),
    label: "Apply",
    links: { actions: [{ type: "transaction", label: "Apply", href: applyBlinkApiUrl(p.origin, draw.address) }] },
  };
  if (p.appRelayer === null) {
    action.disabled = true;
    action.error = { message: "This site can't co-sign applications right now, so nobody can apply through it. Please try again later." };
    return action;
  }
  const problem = entryProblem(draw, "", p.nowSecs, p.appRelayer);
  if (problem) {
    action.disabled = true;
    action.error = { message: `${problem.message} See the result at ${p.origin}${grantPath(draw.address)}.` };
  }
  return action;
}

/**
 * The draw a request names in `?draw=`, checked: it exists, uses the app's
 * test dollars and is co-signed by this server's key. Or an ActionError response.
 */
async function loadDraw(req: Request, deps: ApplyDeps): Promise<FairDrawView | Response> {
  const address = parseFairDrawAddress(new URL(req.url).searchParams.get("draw"));
  if (!address) return actionError("This grant link is broken: it needs the grant draw's address (?draw=...).");
  const draw = await fetchFairDraw(deps.connection, address);
  if (!draw) return actionError("This grant draw doesn't exist on Solana devnet.", 404);
  if (draw.mint !== (deps.mint ?? ENV_USDC_MINT).toBase58()) {
    return actionError("This grant draw doesn't use LuckySave's test dollars, so this blink can't show it.");
  }
  if (deps.relayer && draw.relayer !== deps.relayer.publicKey.toBase58()) return actionError(FOREIGN_RELAYER_MESSAGE);
  return draw;
}

const DEMO_MESSAGE = "Demo mode: this LuckySave site isn't connected to Solana, so there are no grant draws to apply to.";

export async function applyGet(req: Request, deps: ApplyDeps): Promise<Response> {
  if (deps.mockMode ?? isMockMode) return actionError(DEMO_MESSAGE);
  try {
    const draw = await loadDraw(req, deps);
    if (draw instanceof Response) return draw;
    const action = buildApplyAction({
      origin: requestOrigin(req),
      draw,
      nowSecs: deps.nowSecs ?? Math.floor(Date.now() / 1000),
      appRelayer: deps.relayer?.publicKey.toBase58() ?? null,
    });
    return actionJson(action, { cache: SHORT_CACHE });
  } catch (err) {
    console.error("[luckysave] apply blink GET failed:", err);
    return actionError("We couldn't load this grant draw from Solana devnet. Please try again in a moment.", 502);
  }
}

async function readAccount(req: Request): Promise<PublicKey | null> {
  try {
    const body = (await req.json()) as Partial<ActionPostRequest> | null;
    return new PublicKey(String(body?.account ?? ""));
  } catch {
    return null;
  }
}

export async function applyPost(req: Request, deps: ApplyDeps): Promise<Response> {
  const origin = requestOrigin(req);
  if (deps.mockMode ?? isMockMode) return actionError(DEMO_MESSAGE);
  const account = await readAccount(req);
  if (!account) return actionError('Invalid "account": connect a Solana wallet and try again.');
  if (!PublicKey.isOnCurve(account.toBytes())) return actionError("This address can't sign transactions. Use a regular Solana wallet.");
  const relayer = deps.relayer;
  if (!relayer) return actionError("This site can't co-sign applications right now, so nobody can apply through it. Please try again later.", 503);
  if (account.equals(relayer.publicKey)) return actionError("This account can't apply.");

  try {
    const draw = await loadDraw(req, deps);
    if (draw instanceof Response) return draw;
    const nowSecs = deps.nowSecs ?? Math.floor(Date.now() / 1000);
    const title = fairTitle(draw);
    const page = `${origin}${grantPath(draw.address)}`;
    const wallet = account.toBase58();
    const problem = entryProblem(draw, wallet, nowSecs, relayer.publicKey.toBase58());
    if (problem) return actionError(`${problem.message} See ${page}.`, problem.code === "AlreadyEntered" ? 409 : 400);

    const connection = deps.connection;
    const [removed, lamports] = await Promise.all([removedWallets(connection, draw), connection.getBalance(account, "confirmed")]);
    // Removals after the first 50 are not on the account, and the program would let those wallets back in.
    if (removed.has(wallet)) return actionError(`The organizer removed this wallet from this grant draw, so it can't apply again. See ${page}.`, 403);
    // The wallet pays its own (tiny) fee: the relayer co-signs, but it never pays for a wallet's entry.
    if (lamports < MIN_FEE_LAMPORTS) {
      return actionError(`You need a little devnet SOL for the network fee. Get some at ${origin}/app (or faucet.solana.com), then try again.`);
    }
    const budget = deps.mayCosign?.({ account: wallet, draw: draw.address }) ?? { ok: true };
    if (!budget.ok) {
      return actionError(`Too many applications right now. Please try again in ${budget.retryAfterSec} seconds.`, 429);
    }

    const { transaction } = await buildCosignedEntry(connection, relayer, draw, account);
    const completed: CompletedAction = {
      type: "completed",
      icon: `${origin}${APPLY_ICON_PATH}`,
      title: `You applied: ${title}`,
      label: "Applied",
      description:
        `You're on the applicant list. When applications close, the list is locked and the recipients are picked ` +
        `from two later block hashes. Follow the draw and re-check it at ${page}.`,
    };
    const payload: ActionPostResponse = {
      type: "transaction",
      transaction: serializePartiallySigned(transaction),
      message:
        `Apply to ${title} (${describeOffer(draw)}). Only this wallet can be entered. ` +
        `LuckySave's server has co-signed it; your wallet signs and pays a tiny devnet network fee.`,
      links: { next: { type: "inline", action: completed } },
    };
    return actionJson(payload);
  } catch (err) {
    console.error("[luckysave] apply blink POST failed:", err);
    return actionError("We couldn't prepare your application on Solana devnet. Please try again in a moment.", 500);
  }
}

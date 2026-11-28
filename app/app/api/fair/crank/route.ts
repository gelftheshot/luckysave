/**
 * GET or POST /api/fair/crank: moves grant draws along when a step is due
 * (lib/fair.ts nextFairStep), one step per draw per call:
 *   - commit_fair_draw for any Open draw past its deadline that has
 *     applicants, whatever the vault holds: the lock offers only the grants
 *     the vault can pay (possibly none) and locks the applicant list (hashed);
 *   - reveal_fair_draw once both block hashes exist; when the window has
 *     passed (RevealExpired) it re-arms with rearm_fair_draw instead;
 *   - pay_fair_winner for up to 4 unpaid recipients per call, in one
 *     transaction; if it fails (one recipient's token account may be unable
 *     to receive: its owner changed, or it is frozen), one by one, so that
 *     recipient does not hold up the others.
 * All of these are permissionless: anyone can send them from their own wallet.
 * The relayer only pays the fees, plus the rent of a recipient's USDC account
 * when it does not exist yet (about 0.002 SOL). Closing a draw is the
 * organizer's call, so the crank never does it.
 *
 * Two modes:
 *   ?draw=<FairDraw address>   one draw (the grant page calls this while it is open)
 *     200 { ok: true, action: "none" | "commit" | "reveal" | "rearm" | "pay", draw, stage,
 *           message?, signature?, paid?: number[] (pick positions), paidSignatures?: string[] (one per
 *           entry of `paid`, when they were paid one by one), remaining?: number,
 *           wait?: FairWait, slot?: string, retryAfterSec?, mock?: true }
 *     4xx/5xx { ok: false, error, code? }   code: FOREIGN_MINT, NOT_FOUND, CRANK_BUDGET, RATE_LIMITED,
 *                                           or a program error name
 *   no draw parameter          every due draw that uses the app's test dollars, for a scheduler
 *                              (a reveal nobody sends can be re-rolled, so call it every 30 s or less)
 *     200 { ok: true, mode: "all", checked, due, steps: [one-draw answers, each with its draw],
 *           remaining: due draws left for the next call, message?, retryAfterSec?, mock?: true }
 *   It reads the draws with three getProgramAccounts calls (Open, Committed, Revealed), then takes
 *   at most 8 draws per call (reveals and re-arms first, then locks, then payments), and starts no
 *   new step after 35 seconds. One sweep at a time: another call within 5 seconds is told to wait.
 *
 * Bounded like /api/crank, per server instance: 30 requests a minute per IP,
 * one step per draw every 2 seconds, only draws that use the app's test
 * dollars, 300 server-paid steps an hour in total and 30 per draw (so one
 * draw cannot use up the relayer's budget), and payments that create token
 * accounts only while the relayer keeps its SOL reserve (15 such payment
 * transactions an hour). A step that fails before landing costs nothing and
 * does not use up the budget. A POST must be sent as JSON (requireJson).
 */
import type { Program } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey, type Connection, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import { isMockMode } from "@/lib/config";
import { humanizeError, programErrorName } from "@/lib/errors";
import {
  buildCommitFairDrawIx,
  buildPayFairWinnerIx,
  buildRearmFairDrawIx,
  buildRevealFairDrawIx,
  fairStage,
  fetchFairDraw,
  fetchFairDraws,
  nextFairStep,
  parseFairDrawAddress,
  revealReadyAfterSlot,
  type FairDrawView,
  type FairStatus,
  type FairWait,
} from "@/lib/fair";
import { formatCountdown } from "@/lib/format";
import { ENV_USDC_MINT, getProgram } from "@/lib/program";
import { sendAndConfirm, serverConnection } from "@/lib/server/chain";
import { getRelayer, RELAYER_RESERVE_LAMPORTS } from "@/lib/server/env";
import { dueFairDraws, FAIR_FOREIGN_MINT_MESSAGE, fairErrorBody, usesAppMint } from "@/lib/server/fair";
import { clientIp, fail, json, rateLimit, refundRateLimit, requireJson, takeLimits } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 60;

const HOUR = 60 * 60_000;
/** Recipients paid per transaction (each payment may also create the recipient's token account). */
const PAY_BATCH = 4;
/** Server-paid steps: in total, and per draw (both per hour). */
const STEPS_PER_HOUR = 300;
const STEPS_PER_DRAW_PER_HOUR = 30;
/** The all-due-draws mode: draws per call, and no new step after this long. */
const SWEEP_MAX_DRAWS = 8;
const SWEEP_TIME_MS = 35_000;
const SWEEP_EVERY_MS = 5_000;
/** The statuses the crank can move (a Closed draw is done). */
const ACTIVE: FairStatus[] = ["open", "committed", "revealed"];

type Outcome = { status: number; body: Record<string, unknown> };
type Ctx = { connection: Connection; program: Program; relayer: Keypair };

function waitMessage(draw: FairDrawView, wait: FairWait, nowSecs: number, slot: bigint): string {
  switch (wait) {
    case "accepting":
      return `Applications close in ${formatCountdown(draw.closesAt - nowSecs)}.`;
    case "no_applicants":
      return "Nobody is on the list, so there is nothing to lock. The organizer can close the draw to get the funds back.";
    case "waiting_for_blocks": {
      const ready = revealReadyAfterSlot(draw);
      return `The list is locked. Waiting for blocks ${draw.targetSlot} and ${ready} (${ready - slot + BigInt(1)} slots to go).`;
    }
    case "complete":
      return draw.amountPerWinner === BigInt(0) || draw.winners.length === 0 ? "The pick is done." : "Every recipient has been paid.";
    default:
      return "This draw is finished.";
  }
}

/** Sends `ixs` with the relayer as the only signer and fee payer. */
async function send(ctx: Ctx, ixs: TransactionInstruction[]) {
  return sendAndConfirm(ctx.connection, ixs, [ctx.relayer]);
}

/** A failed step as an answer (it did not land). */
function errorOutcome(err: unknown, draw: string): Outcome {
  const known = fairErrorBody(err);
  if (known) return { status: known.status, body: { ...known.body, draw } };
  console.error("[luckysave] fair crank step failed:", err);
  const code = programErrorName(err);
  return { status: code ? 400 : 500, body: { ok: false, draw, error: humanizeError(err), ...(code ? { code } : {}) } };
}

/** reveal_fair_draw, or rearm_fair_draw when the program says the window passed. `refund` gives back the budget of a step that did not land. */
async function reveal(ctx: Ctx, draw: FairDrawView, base: Record<string, unknown>, refund: () => void): Promise<Outcome> {
  try {
    const signature = await send(ctx, [await buildRevealFairDrawIx(ctx.program, { draw })]);
    const stage = draw.amountPerWinner > BigInt(0) && draw.winnersWanted > 0 ? "paying" : "complete";
    return { status: 200, body: { ...base, action: "reveal", signature, stage, message: "The recipients are picked." } };
  } catch (err) {
    const name = programErrorName(err);
    if (name === "TargetSlotNotReached" || name === "FairNotCommitted") {
      refund();
      const message = name === "FairNotCommitted" ? "The recipients were just picked." : "Almost there.";
      return { status: 200, body: { ...base, action: "none", message, retryAfterSec: 2 } };
    }
    if (name !== "RevealExpired") throw err;
    // Block A left the SlotHashes window: commit to a new future slot (the locked list does not change).
    const signature = await send(ctx, [await buildRearmFairDrawIx(ctx.program, { draw })]);
    return { status: 200, body: { ...base, action: "rearm", signature, message: "The pick window passed, so the draw was re-armed with new blocks." } };
  }
}

/** One step for one draw (already checked: it exists and uses the app's mint). Never throws. */
async function step(ctx: Ctx, draw: FairDrawView, now: number, slot: bigint): Promise<Outcome> {
  const key = draw.address;
  const next = nextFairStep(draw, now, slot);
  const base = { ok: true, draw: key, stage: fairStage(draw, now) };
  if (next.kind === "none") {
    return { status: 200, body: { ...base, action: "none", wait: next.wait, message: waitMessage(draw, next.wait, now, slot), slot: slot.toString() } };
  }

  // Every step below is a server-paid transaction: within the hourly budget, and within this draw's share of it.
  const budget = takeLimits([
    { key: "fair-crank:all", max: STEPS_PER_HOUR, windowMs: HOUR },
    { key: `fair-crank-draw:${key}`, max: STEPS_PER_DRAW_PER_HOUR, windowMs: HOUR },
  ]);
  if (!budget.ok) {
    const perDraw = budget.limit.key !== "fair-crank:all";
    return {
      status: 429,
      body: {
        ok: false,
        draw: key,
        error: perDraw
          ? "The server has run many steps for this grant draw this hour, so this one needs a wallet to finish it."
          : "The server has run many grant draw steps this hour, so this one needs a wallet to finish it.",
        code: "CRANK_BUDGET",
        retryAfterSec: budget.retryAfterSec,
      },
    };
  }
  const charged = [...budget.keys];
  const refund = () => {
    charged.forEach(refundRateLimit);
    charged.length = 0;
  };

  try {
    if (next.kind === "commit") {
      try {
        const signature = await send(ctx, [await buildCommitFairDrawIx(ctx.program, { draw })]);
        return { status: 200, body: { ...base, action: "commit", signature, stage: "picking", message: "The applicant list is locked." } };
      } catch (err) {
        const name = programErrorName(err);
        // The chain clock can lag wall time by a few seconds, and someone else may have locked it first.
        if (name === "DeadlineNotReached" || name === "FairNotOpen") {
          refund();
          const message = name === "FairNotOpen" ? "The list was just locked." : "Applications close in a few seconds.";
          return { status: 200, body: { ...base, action: "none", message, retryAfterSec: 2 } };
        }
        throw err;
      }
    }

    if (next.kind === "reveal") return await reveal(ctx, draw, base, refund);

    if (next.kind === "rearm") {
      try {
        const signature = await send(ctx, [await buildRearmFairDrawIx(ctx.program, { draw })]);
        return { status: 200, body: { ...base, action: "rearm", signature, message: "The pick window passed, so the draw was re-armed with new blocks." } };
      } catch (err) {
        // Not expired after all (skipped slots keep older hashes in the window): pick now.
        if (programErrorName(err) === "FairRearmNotAllowed") return await reveal(ctx, draw, base, refund);
        throw err;
      }
    }

    // Pay the next recipients. A missing token account is created, its rent paid by the relayer.
    const batch = next.winnerIndexes.slice(0, PAY_BATCH);
    const mint = new PublicKey(draw.mint);
    const accounts = batch.map((i) => getAssociatedTokenAddressSync(mint, new PublicKey(draw.entrants[draw.winners[i]].wallet), true));
    const infos = await ctx.connection.getMultipleAccountsInfo(accounts, "confirmed");
    if (infos.some((info) => info === null)) {
      const lamports = await ctx.connection.getBalance(ctx.relayer.publicKey, "confirmed");
      if (lamports < RELAYER_RESERVE_LAMPORTS) {
        refund();
        return {
          status: 503,
          body: { ok: false, draw: key, error: "The server is saving its fee budget, so a wallet needs to send these payments.", code: "CRANK_BUDGET" },
        };
      }
      const opens = rateLimit("fair-crank-new-accounts:all", 15, HOUR);
      if (!opens.ok) {
        refund();
        return {
          status: 429,
          body: {
            ok: false,
            draw: key,
            error: "The server has set up many recipients' accounts this hour, so a wallet needs to send these payments.",
            code: "CRANK_BUDGET",
            retryAfterSec: opens.retryAfterSec,
          },
        };
      }
      charged.push("fair-crank-new-accounts:all");
    }
    const ixs = await Promise.all(batch.map((winnerIndex) => buildPayFairWinnerIx(ctx.program, { payer: ctx.relayer.publicKey, draw, winnerIndex })));
    const paidOutcome = (paid: number[], signature: string, paidSignatures?: string[]): Outcome => {
      const remaining = next.winnerIndexes.length - paid.length;
      const unpaidHere = batch.length - paid.length;
      return {
        status: 200,
        body: {
          ...base,
          action: "pay",
          signature,
          paid,
          ...(paidSignatures ? { paidSignatures } : {}),
          remaining,
          stage: remaining > 0 ? "paying" : "complete",
          message:
            `Paid ${paid.length} recipient${paid.length === 1 ? "" : "s"}.` +
            (unpaidHere > 0 ? ` ${unpaidHere} couldn't be paid yet: their token account can't receive the grant right now.` : ""),
        },
      };
    };
    try {
      return paidOutcome(batch, await send(ctx, ixs));
    } catch (err) {
      if (programErrorName(err) === "AlreadyPaid") {
        refund();
        return { status: 200, body: { ...base, action: "none", message: "Someone just paid a recipient. Try again in a moment.", retryAfterSec: 2 } };
      }
      if (batch.length === 1) throw err;
      // One recipient whose token account can't receive must not hold up the others: pay them one by one.
      const paid: number[] = [];
      const signatures: string[] = [];
      for (const [k, winnerIndex] of batch.entries()) {
        try {
          signatures.push(await send(ctx, [ixs[k]]));
          paid.push(winnerIndex);
        } catch {
          // This one can't be paid now (it stays unpaid; anyone can pay it later, until the organizer closes the draw).
        }
      }
      if (paid.length === 0) throw err;
      return paidOutcome(paid, signatures[signatures.length - 1], signatures);
    }
  } catch (err) {
    // A step that failed did not land: give its budget back.
    refund();
    return errorOutcome(err, key);
  }
}

function tooManyFromIp(req: Request): Response | null {
  const perIp = rateLimit(`fair-crank-ip:${clientIp(req)}`, 30, 60_000);
  return perIp.ok ? null : fail(429, `Too many requests. Try again in ${perIp.retryAfterSec}s.`, { code: "RATE_LIMITED", retryAfterSec: perIp.retryAfterSec });
}

/** ?draw=<address>: one step for one draw. */
async function crankOne(address: PublicKey, relayer: Keypair): Promise<Response> {
  const key = address.toBase58();
  const lock = rateLimit(`fair-crank:${key}`, 1, 2_000);
  if (!lock.ok) return json({ ok: true, action: "none", draw: key, message: "Already on it, try again in a moment.", retryAfterSec: 2 });
  try {
    const connection = serverConnection();
    const draw = await fetchFairDraw(connection, address);
    if (!draw) return fail(404, "That grant draw doesn't exist.", { code: "NOT_FOUND" });
    if (!usesAppMint(draw)) return fail(409, FAIR_FOREIGN_MINT_MESSAGE, { code: "FOREIGN_MINT" });
    const now = Math.floor(Date.now() / 1000);
    const slot = BigInt(await connection.getSlot("confirmed"));
    const out = await step({ connection, program: getProgram(connection), relayer }, draw, now, slot);
    return json(out.body, out.status);
  } catch (err) {
    const out = errorOutcome(err, key);
    return json(out.body, out.status);
  }
}

/** No draw parameter: one step for each due draw, most urgent first, strictly bounded. */
async function crankAll(relayer: Keypair): Promise<Response> {
  const sweep = rateLimit("fair-crank-sweep", 1, SWEEP_EVERY_MS);
  if (!sweep.ok) {
    return json({ ok: true, mode: "all", steps: [], message: "A sweep just ran. Try again in a few seconds.", retryAfterSec: sweep.retryAfterSec });
  }
  try {
    const connection = serverConnection();
    const ctx: Ctx = { connection, program: getProgram(connection), relayer };
    const [lists, slotNumber] = await Promise.all([
      Promise.all(ACTIVE.map((status) => fetchFairDraws(connection, { mint: ENV_USDC_MINT, status }))),
      connection.getSlot("confirmed"),
    ]);
    const draws = lists.flat().filter(usesAppMint);
    const now = Math.floor(Date.now() / 1000);
    const slot = BigInt(slotNumber);
    const due = dueFairDraws(draws, now, slot);
    const started = Date.now();
    const steps: Record<string, unknown>[] = [];
    for (const { draw } of due.slice(0, SWEEP_MAX_DRAWS)) {
      if (Date.now() - started > SWEEP_TIME_MS) break;
      // The same per-draw lock as a page's crank, so the two never send the same step twice.
      if (!rateLimit(`fair-crank:${draw.address}`, 1, 2_000).ok) {
        steps.push({ ok: true, draw: draw.address, action: "none", message: "Already on it." });
        continue;
      }
      steps.push((await step(ctx, draw, now, slot)).body);
    }
    return json({ ok: true, mode: "all", checked: draws.length, due: due.length, steps, remaining: due.length - steps.length });
  } catch (err) {
    console.error("[luckysave] fair crank sweep failed:", err);
    return fail(502, "We couldn't read the grant draws from Solana devnet. Please try again in a moment.");
  }
}

async function crank(req: Request): Promise<Response> {
  const raw = new URL(req.url).searchParams.get("draw");
  const all = raw === null || raw.trim() === "";
  if (isMockMode) {
    return json({ ok: true, action: "none", mock: true, message: "Demo mode: nothing to crank.", ...(all ? { mode: "all", steps: [] } : {}) });
  }
  const address = all ? null : parseFairDrawAddress(raw);
  if (!all && !address) return fail(400, "That grant draw address isn't valid. Use ?draw=<address>, or no parameter for every due draw.");
  const relayer = getRelayer();
  if (!relayer) return fail(503, "The server's relayer key is not configured.");
  const limited = tooManyFromIp(req);
  if (limited) return limited;
  return address ? crankOne(address, relayer) : crankAll(relayer);
}

export async function POST(req: Request) {
  return requireJson(req) ?? crank(req);
}

export async function GET(req: Request) {
  return crank(req);
}

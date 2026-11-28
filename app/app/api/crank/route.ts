/**
 * POST /api/crank?pool=<circle id> (GET works too, for a cron): run start_draw
 * or draw when due. `pool` defaults to the featured circle (NEXT_PUBLIC_POOL_ID).
 * Both instructions are permissionless; the relayer only pays the fees and
 * the DrawRecord rent. When the draw window has passed (DrawExpired) it
 * re-arms. Anyone can also do this from the UI with their own wallet.
 * A POST must be sent as JSON (see requireJson); a GET needs no body.
 *
 * The featured circle gets a devnet sponsor prize (lib/server/sponsor.ts):
 * when a draw has emptied its prize pot and someone is saving, the crank adds
 * it with `fund_prize` from the faucet wallet (in the same transaction as, and
 * before, `start_draw` when the draw is due), and right after each draw it
 * funds the next one. So a due draw always has a prize, as long as the faucet
 * wallet holds more than the ten grants it keeps for testers. Each gift
 * carries the SPL Memo "LuckySave sponsor: LuckySave devnet sponsor" in the
 * same transaction, so the pages name the sponsor like any other.
 *
 * Draws also run on their own: a scheduled GitHub Actions job
 * (.github/workflows/crank.yml) GETs this route every 15 minutes.
 *
 * Anyone can create a circle, so for circles other than the featured one the
 * server pays for a bounded number of draws (`draw` creates the DrawRecord,
 * about 0.02 SOL of rent), only while the relayer keeps its SOL reserve for
 * Google savers, and only in circles that use the app's mint. Otherwise it
 * answers 409/429/503: the watching pages retry, and a saver's wallet can
 * finish the draw meanwhile. A draw attempt that fails costs nothing, so it
 * does not use up the budget. Every caller is limited to 30 requests a minute
 * per IP (per server instance).
 */
import type { Program } from "@anchor-lang/core";
import { PublicKey, type Connection, type Keypair } from "@solana/web3.js";
import { isMockMode } from "@/lib/config";
import { programErrorName } from "@/lib/errors";
import {
  buildDrawIx,
  buildRearmDrawIx,
  buildStartDrawIx,
  canRearm,
  drawReadyAfterSlot,
  fetchPool,
  getProgram,
  nextCrankStep,
  type PoolView,
} from "@/lib/program";
import { sendAndConfirm, serverConnection } from "@/lib/server/chain";
import { circleFromParam, FOREIGN_MINT_MESSAGE, usesAppMint } from "@/lib/server/circle";
import { getRelayer, RELAYER_RESERVE_LAMPORTS } from "@/lib/server/env";
import { clientIp, errorResponse, fail, json, rateLimit, refundRateLimit, requireJson } from "@/lib/server/http";
import { prepareSponsorPrize } from "@/lib/server/sponsor";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Server-paid draws for other circles, per server instance: at most one per
 * circle every 100 seconds (less than the 2-minute demo interval, so a demo
 * circle gets every draw) and 30 an hour in total.
 */
const CIRCLE_DRAW_EVERY_MS = 100_000;
const CIRCLE_DRAWS_PER_HOUR = 30;

/** After a featured draw, fund the next prize right away, so the pages never show an empty pot. Best effort. */
async function sponsorNextPrize(
  connection: Connection,
  program: Program,
  address: PoolView["address"],
  relayer: Keypair,
): Promise<string | undefined> {
  try {
    const after = await fetchPool(connection, new PublicKey(address));
    const sponsor = after ? await prepareSponsorPrize(connection, program, after, relayer) : null;
    if (!sponsor) return undefined;
    try {
      await sendAndConfirm(connection, sponsor.ixs, sponsor.signers);
      return sponsor.amount.toString();
    } catch (err) {
      sponsor.release();
      console.error("[luckysave] sponsor prize failed:", err);
      return undefined;
    }
  } catch {
    return undefined;
  }
}

async function crank(req: Request): Promise<Response> {
  if (isMockMode) return json({ ok: true, action: "none", mock: true, message: "Demo mode: nothing to crank." });
  const circle = circleFromParam(new URL(req.url).searchParams.get("pool"));
  if (!circle) return fail(400, "That circle id isn't valid. Use the circle's number, like ?pool=7.");
  const relayer = getRelayer();
  if (!relayer) return fail(503, "The server's relayer key is not configured.");
  const perIp = rateLimit(`crank-ip:${clientIp(req)}`, 30, 60_000);
  if (!perIp.ok) {
    return fail(429, `Too many requests. Try again in ${perIp.retryAfterSec}s.`, {
      code: "RATE_LIMITED",
      retryAfterSec: perIp.retryAfterSec,
    });
  }
  const pool = circle.poolId.toString();
  const limit = rateLimit(`crank:${pool}`, 1, 2_000);
  if (!limit.ok) return json({ ok: true, action: "none", pool, message: "Already cranking, try again in a moment." });

  try {
    const connection = serverConnection();
    const program = getProgram(connection);
    const state = await fetchPool(connection, circle.address);
    if (!state) {
      return fail(404, circle.featured ? "The savings pool is not set up on this network yet." : "That circle doesn't exist.");
    }
    if (!usesAppMint(circle, state)) return fail(409, FOREIGN_MINT_MESSAGE, { code: "FOREIGN_MINT" });
    const slot = BigInt(await connection.getSlot("confirmed"));
    const now = Math.floor(Date.now() / 1000);

    // The featured circle's empty prize pot gets the devnet sponsor prize first (with start_draw when due).
    const sponsor = circle.featured ? await prepareSponsorPrize(connection, program, state, relayer) : null;
    if (sponsor) {
      const due = now >= state.nextDrawAt;
      // fund_prize and its name memo, then start_draw: the prize is in the pot before the draw freezes it.
      const ixs = [...sponsor.ixs];
      if (due) ixs.push(await buildStartDrawIx(program, { caller: relayer.publicKey, pool: state }));
      let signature: string;
      try {
        signature = await sendAndConfirm(connection, ixs, sponsor.signers);
      } catch (err) {
        sponsor.release();
        // The chain clock can lag wall time by a few seconds; the whole transaction (prize included) is retried.
        if (programErrorName(err) === "DrawNotReady") {
          return json({ ok: true, action: "none", pool, message: "The draw opens in a few seconds." });
        }
        throw err;
      }
      const sponsored = sponsor.amount.toString();
      if (!due) {
        return json({ ok: true, action: "sponsored", pool, signature, sponsored, message: "A sponsor prize was added for the next draw." });
      }
      const after = await fetchPool(connection, circle.address).catch(() => null);
      if (after?.status === "open") {
        return json({ ok: true, action: "postponed", pool, signature, sponsored, nextDrawAt: after.nextDrawAt });
      }
      return json({ ok: true, action: "start_draw", pool, signature, sponsored, round: state.round + 1 });
    }

    const step = nextCrankStep(state, now, slot);

    if (step === null) {
      let message = "Nothing to do yet.";
      if (state.status === "drawing") {
        // `draw` mixes the hashes of two blocks: the first at or after target_slot and the first at or after target_slot + 8.
        const ready = drawReadyAfterSlot(state);
        message = `Waiting for blocks ${state.targetSlot} and ${ready} (${ready - slot + BigInt(1)} slots to go).`;
      }
      else if (state.totalPrincipal === BigInt(0)) message = "Nobody is saving yet.";
      else if (state.prizePot === BigInt(0)) message = "The prize pot is empty.";
      else message = `The next draw opens in ${Math.max(0, state.nextDrawAt - now)}s.`;
      return json({ ok: true, action: "none", pool, status: state.status, message, slot: slot.toString() });
    }

    if (step === "start_draw") {
      try {
        const ix = await buildStartDrawIx(program, { caller: relayer.publicKey, pool: state });
        const signature = await sendAndConfirm(connection, [ix], [relayer]);
        // start_draw postpones instead when no money was held through the last draw.
        const after = await fetchPool(connection, circle.address).catch(() => null);
        if (after?.status === "open") {
          return json({ ok: true, action: "postponed", pool, signature, nextDrawAt: after.nextDrawAt });
        }
        return json({ ok: true, action: "start_draw", pool, signature, round: state.round + 1 });
      } catch (err) {
        // The chain clock can lag wall time by a few seconds.
        if (programErrorName(err) === "DrawNotReady") {
          return json({ ok: true, action: "none", pool, message: "The draw opens in a few seconds." });
        }
        throw err;
      }
    }

    // `draw` makes the relayer pay the DrawRecord rent: keep that bounded for circles anyone can create.
    const charged: string[] = [];
    if (!circle.featured) {
      const lamports = await connection.getBalance(relayer.publicKey, "confirmed");
      if (lamports < RELAYER_RESERVE_LAMPORTS) {
        return fail(503, "The server is saving its fee budget, so this draw needs a wallet to finish it.", {
          code: "CRANK_BUDGET",
        });
      }
      const perCircle = rateLimit(`crank-draw:${pool}`, 1, CIRCLE_DRAW_EVERY_MS);
      if (!perCircle.ok) {
        return fail(
          429,
          `The server ran this circle's last draw moments ago. It can finish this one in about ${perCircle.retryAfterSec}s, or a wallet can finish it now.`,
          { code: "CRANK_BUDGET", retryAfterSec: perCircle.retryAfterSec },
        );
      }
      const overall = rateLimit("crank-draw:circles", CIRCLE_DRAWS_PER_HOUR, 60 * 60_000);
      if (!overall.ok) {
        refundRateLimit(`crank-draw:${pool}`);
        return fail(429, "The server has run many circles' draws this hour, so this one needs a wallet to finish it.", {
          code: "CRANK_BUDGET",
          retryAfterSec: overall.retryAfterSec,
        });
      }
      charged.push(`crank-draw:${pool}`, "crank-draw:circles");
    }

    try {
      const ix = await buildDrawIx(program, { caller: relayer.publicKey, pool: state });
      const signature = await sendAndConfirm(connection, [ix], [relayer]);
      const sponsored = circle.featured ? await sponsorNextPrize(connection, program, state.address, relayer) : undefined;
      return json({ ok: true, action: "draw", pool, signature, round: state.round + 1, ...(sponsored ? { sponsored } : {}) });
    } catch (err) {
      // A draw that did not happen paid no rent: give its budget back.
      charged.forEach(refundRateLimit);
      const name = programErrorName(err);
      if (name === "TargetSlotNotReached") return json({ ok: true, action: "none", pool, message: "Almost there." });
      if (name === "DrawExpired" && canRearm(state, BigInt(await connection.getSlot("confirmed")))) {
        const ix = await buildRearmDrawIx(program, { caller: relayer.publicKey, pool: state });
        const signature = await sendAndConfirm(connection, [ix], [relayer]);
        return json({ ok: true, action: "rearm_draw", pool, signature, message: "The draw window passed, so it was re-armed." });
      }
      throw err;
    }
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(req: Request) {
  return requireJson(req) ?? crank(req);
}

export async function GET(req: Request) {
  return crank(req);
}

/**
 * POST /api/crank (GET works too, for a cron): run start_draw or draw when due.
 * Both instructions are permissionless; the relayer only pays the fees and the
 * DrawRecord rent. When the draw window has passed (DrawExpired) it re-arms.
 * Anyone can also do this from the UI with their own wallet.
 */
import { isMockMode } from "@/lib/config";
import { programErrorName } from "@/lib/errors";
import { buildDrawIx, buildRearmDrawIx, buildStartDrawIx, canRearm, fetchPool, getProgram, nextCrankStep } from "@/lib/program";
import { sendAndConfirm, serverConnection } from "@/lib/server/chain";
import { getRelayer } from "@/lib/server/env";
import { errorResponse, fail, json, rateLimit } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 60;

async function crank(): Promise<Response> {
  if (isMockMode) return json({ ok: true, action: "none", mock: true, message: "Demo mode: nothing to crank." });
  const relayer = getRelayer();
  if (!relayer) return fail(503, "The server's relayer key is not configured.");
  const limit = rateLimit("crank", 1, 2_000);
  if (!limit.ok) return json({ ok: true, action: "none", message: "Already cranking, try again in a moment." });

  try {
    const connection = serverConnection();
    const program = getProgram(connection);
    const pool = await fetchPool(connection);
    if (!pool) return fail(503, "The savings pool is not set up on this network yet.");
    const slot = BigInt(await connection.getSlot("confirmed"));
    const now = Math.floor(Date.now() / 1000);
    const step = nextCrankStep(pool, now, slot);

    if (step === null) {
      let message = "Nothing to do yet.";
      if (pool.status === "drawing") message = `Waiting for block ${pool.targetSlot} (${pool.targetSlot - slot + BigInt(1)} to go).`;
      else if (pool.totalPrincipal === BigInt(0)) message = "Nobody is saving yet.";
      else if (pool.prizePot === BigInt(0)) message = "The prize pot is empty.";
      else message = `The next draw opens in ${Math.max(0, pool.nextDrawAt - now)}s.`;
      return json({ ok: true, action: "none", status: pool.status, message, slot: slot.toString() });
    }

    if (step === "start_draw") {
      try {
        const ix = await buildStartDrawIx(program, { caller: relayer.publicKey, pool });
        const signature = await sendAndConfirm(connection, [ix], [relayer]);
        return json({ ok: true, action: "start_draw", signature, round: pool.round + 1 });
      } catch (err) {
        // The chain clock can lag wall time by a few seconds.
        if (programErrorName(err) === "DrawNotReady") {
          return json({ ok: true, action: "none", message: "The draw opens in a few seconds." });
        }
        throw err;
      }
    }

    try {
      const ix = await buildDrawIx(program, { caller: relayer.publicKey, pool });
      const signature = await sendAndConfirm(connection, [ix], [relayer]);
      return json({ ok: true, action: "draw", signature, round: pool.round + 1 });
    } catch (err) {
      const name = programErrorName(err);
      if (name === "TargetSlotNotReached") return json({ ok: true, action: "none", message: "Almost there." });
      if (name === "DrawExpired" && canRearm(pool, BigInt(await connection.getSlot("confirmed")))) {
        const ix = await buildRearmDrawIx(program, { caller: relayer.publicKey, pool });
        const signature = await sendAndConfirm(connection, [ix], [relayer]);
        return json({ ok: true, action: "rearm_draw", signature, message: "The draw window passed, so it was re-armed." });
      }
      throw err;
    }
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST() {
  return crank();
}

export async function GET() {
  return crank();
}

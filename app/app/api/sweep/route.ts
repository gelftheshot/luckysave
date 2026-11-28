/**
 * POST /api/sweep: move a saver's deposit box into their savings.
 *   body: { owner: string (Solana address), pool?: string (circle id; default NEXT_PUBLIC_POOL_ID) }
 *
 * Google-login (Pollar) savers pay USDC into their own deposit box, the PDA
 * ["deposit", pool, owner] (docs/SPEC.md "Deposit box"). `sweep_deposit(owner)`
 * moves the box's whole balance into the circle's vault and credits it to
 * `owner`. It is permissionless: the box's address decides who is credited,
 * not the caller, so this route needs no access token and the relayer only pays
 * the network fee.
 *
 * Checked before sending, so a sweep that cannot succeed costs nothing (the
 * send is also simulated by preflight): the box holds money (DepositBoxEmpty:
 * still landing, retry), the circle is not drawing (DrawInProgress: retry after
 * the draw), the box holds at least $1 (AmountTooSmall: top it up), and a new
 * saver has a place (PoolFull). Money that cannot be swept yet stays in the
 * box, and it can only ever be credited to its owner. `waiting` in every answer
 * is what the box holds, in base units.
 *
 * Rate limits, per server instance: 30 requests a minute per IP, and one sweep
 * a second per box. The body must be sent as JSON (see requireJson), and the
 * server only sweeps in circles that use the app's mint (anyone can create a
 * mint for free, and each sweep costs the relayer a fee).
 */
import { PublicKey } from "@solana/web3.js";
import { isMockMode } from "@/lib/config";
import { MAX_SAVERS, MIN_DEPOSIT } from "@/lib/constants";
import { programErrorName } from "@/lib/errors";
import { formatUsd } from "@/lib/format";
import { buildSweepDepositIx, depositBoxFor, fetchPool, fetchTokenAccountAmount, getProgram } from "@/lib/program";
import { sendAndConfirm, serverConnection } from "@/lib/server/chain";
import { circleFromParam, FOREIGN_MINT_MESSAGE, usesAppMint } from "@/lib/server/circle";
import { getRelayer } from "@/lib/server/env";
import { clientIp, errorResponse, fail, json, rateLimit, readJson, requireJson } from "@/lib/server/http";
import { isSolanaAddress } from "@/lib/server/pollar";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  const notJson = requireJson(req);
  if (notJson) return notJson;
  if (isMockMode) return fail(503, "Demo mode: this deployment is not connected to a savings pool.");
  const relayer = getRelayer();
  if (!relayer) return fail(503, "The server's relayer key is not configured.");

  const body = await readJson(req);
  if (!body) return fail(400, "Invalid request body.");
  const rawOwner = typeof body.owner === "string" ? body.owner.trim() : "";
  if (!isSolanaAddress(rawOwner)) return fail(400, "That isn't a valid Solana address.");
  const circle = circleFromParam(body.pool);
  if (!circle) return fail(400, "That circle id isn't valid.");

  const perIp = rateLimit(`sweep-ip:${clientIp(req)}`, 30, 60_000);
  if (!perIp.ok) {
    return fail(429, `Too many requests. Try again in ${perIp.retryAfterSec}s.`, {
      code: "RATE_LIMITED",
      retryAfterSec: perIp.retryAfterSec,
    });
  }
  const poolId = circle.poolId.toString();
  const perBox = rateLimit(`sweep:${poolId}:${rawOwner}`, 1, 1_000);
  if (!perBox.ok) {
    return fail(429, "This deposit box is being added right now. Try again in a moment.", {
      code: "RATE_LIMITED",
      retry: true,
      retryAfterSec: 1,
    });
  }

  try {
    const owner = new PublicKey(rawOwner);
    const connection = serverConnection();
    const pool = await fetchPool(connection, circle.address);
    if (!pool) {
      return fail(circle.featured ? 503 : 404, circle.featured ? "The savings pool is not set up on this network yet." : "That circle doesn't exist.");
    }
    if (!usesAppMint(circle, pool)) return fail(409, FOREIGN_MINT_MESSAGE, { code: "FOREIGN_MINT" });
    const box = depositBoxFor(pool, owner);
    const waiting = await fetchTokenAccountAmount(connection, box.tokenAccount);
    const where = { pool: poolId, owner: rawOwner, depositBox: box.address.toBase58() };
    const about = { ...where, waiting: waiting.toString() };

    if (waiting === BigInt(0)) {
      return fail(409, "Nothing has arrived in your deposit box yet. A payment can take a few seconds.", {
        code: "DepositBoxEmpty",
        retry: true,
        ...about,
      });
    }
    if (pool.status === "drawing") {
      return fail(409, `A draw is happening right now. Your ${formatUsd(waiting)} waits safely in your deposit box and is added right after it.`, {
        code: "DrawInProgress",
        retry: true,
        ...about,
      });
    }
    if (waiting < MIN_DEPOSIT) {
      return fail(
        400,
        `Your deposit box holds ${formatUsd(waiting)}. Savings start at $1, so add at least ${formatUsd(MIN_DEPOSIT - waiting)} more and it is all added together.`,
        { code: "AmountTooSmall", ...about },
      );
    }
    if (!pool.savers.some((s) => s.owner === rawOwner) && pool.savers.length >= MAX_SAVERS) {
      return fail(409, `This circle is full (${MAX_SAVERS} savers). Your ${formatUsd(waiting)} waits safely in your deposit box until a place frees up.`, {
        code: "PoolFull",
        ...about,
      });
    }

    const ix = await buildSweepDepositIx(getProgram(connection), { payer: relayer.publicKey, pool, owner });
    try {
      const signature = await sendAndConfirm(connection, [ix], [relayer]);
      return json({ ok: true, status: "swept", signature, amount: waiting.toString(), ...where, waiting: "0" });
    } catch (err) {
      // Another sweep (a second tab, the owner, anyone) emptied the box first: the money is in their savings.
      if (programErrorName(err) === "DepositBoxEmpty") return json({ ok: true, status: "already_swept", ...where, waiting: "0" });
      throw err;
    }
  } catch (err) {
    return errorResponse(err);
  }
}

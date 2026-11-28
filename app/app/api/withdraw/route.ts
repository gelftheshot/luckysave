/**
 * POST /api/withdraw: withdraw for a Pollar (Google-login) saver.
 *   Authorization: Bearer <Pollar access token>
 *   body: { amount: string (base units) | "all", pool?: string (circle id; default NEXT_PUBLIC_POOL_ID) }
 *
 * The relayer key signs `withdraw` for the verified owner. The program only
 * pays out to ATA(owner, mint), so the server cannot send funds anywhere else,
 * and it only lets the relayer act for `managed` savers (ones it credited) in
 * circles whose relayer is this server's key.
 *
 * Limits, per server instance: 20 requests a minute per IP before Pollar is
 * asked, 5 withdrawals a minute per user, and 3 a day per user that make the
 * relayer pay to create the destination token account (about 0.002 SOL each,
 * which an owner who closes that account gets back).
 */
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { withdrawProblem } from "@/lib/circles";
import { isMockMode } from "@/lib/config";
import { buildWithdrawIx, fetchPool, getProgram } from "@/lib/program";
import { sendAndConfirm, serverConnection } from "@/lib/server/chain";
import { circleFromParam } from "@/lib/server/circle";
import { getRelayer } from "@/lib/server/env";
import { bearerToken, clientIp, errorResponse, fail, json, rateLimit, readJson, refundRateLimit } from "@/lib/server/http";
import { verifyPollarUser } from "@/lib/server/pollar";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  if (isMockMode) return fail(503, "Demo mode: this deployment is not connected to a savings pool.");
  const relayer = getRelayer();
  if (!relayer) return fail(503, "The server's relayer key is not configured.");

  const body = await readJson(req);
  if (!body) return fail(400, "Invalid request body.");
  const token = bearerToken(req) ?? (typeof body.token === "string" ? body.token : null);
  if (!token) return fail(401, "Please sign in with Google first.");
  const rawAmount = typeof body.amount === "string" ? body.amount.trim() : "";
  if (rawAmount !== "all" && !/^\d{1,20}$/.test(rawAmount)) return fail(400, "Enter an amount to withdraw.");
  const circle = circleFromParam(body.pool);
  if (!circle) return fail(400, "That circle id isn't valid.");
  const perIp = rateLimit(`withdraw-ip:${clientIp(req)}`, 20, 60_000);
  if (!perIp.ok) return fail(429, `Too many requests. Try again in ${perIp.retryAfterSec}s.`, { code: "RATE_LIMITED" });

  try {
    const user = await verifyPollarUser(token);
    const limit = rateLimit(`withdraw:${user.solanaAddress}`, 5, 60_000);
    if (!limit.ok) return fail(429, `Too many withdrawals. Try again in ${limit.retryAfterSec}s.`);

    const owner = new PublicKey(user.solanaAddress);
    const connection = serverConnection();
    const pool = await fetchPool(connection, circle.address);
    if (!pool) {
      return fail(circle.featured ? 503 : 404, circle.featured ? "The savings pool is not set up on this network yet." : "That circle doesn't exist.");
    }
    if (pool.relayer !== relayer.publicKey.toBase58()) {
      return fail(
        409,
        "This circle doesn't use LuckySave's server key, so the app can't withdraw for you here. Your money can only go to your own account; ask the circle's creator.",
        { code: "FOREIGN_RELAYER" },
      );
    }
    if (pool.status === "drawing") {
      return fail(409, "A draw is happening right now. Withdrawals reopen in a minute.", { code: "DrawInProgress" });
    }
    const saver = pool.savers.find((s) => s.owner === owner.toBase58());
    if (!saver || saver.balance <= BigInt(0)) return fail(404, "You don't have any savings in this circle yet.");
    if (!saver.managed) {
      return fail(403, "These savings were added from a wallet, so only that wallet can withdraw them.", { code: "Unauthorized" });
    }

    const amount = rawAmount === "all" ? saver.balance : BigInt(rawAmount);
    const problem = withdrawProblem(amount, saver.balance);
    if (problem) return fail(400, problem);

    // The program creates the owner's token account if needed, paid by the signer (here the relayer).
    const ata = getAssociatedTokenAddressSync(new PublicKey(pool.mint), owner, true);
    const newAccountKey = `withdraw-new-ata:${owner.toBase58()}`;
    const createsAccount = !(await connection.getAccountInfo(ata, "confirmed"));
    if (createsAccount) {
      const opens = rateLimit(newAccountKey, 3, 24 * 60 * 60_000);
      if (!opens.ok) {
        return fail(429, "We've set up your account to receive dollars several times today already. Please try again tomorrow.", {
          code: "RATE_LIMITED",
        });
      }
    }

    const ix = await buildWithdrawIx(getProgram(connection), { signer: relayer.publicKey, owner, pool, amount });
    try {
      const signature = await sendAndConfirm(connection, [ix], [relayer]);
      return json({ ok: true, signature, amount: amount.toString(), owner: owner.toBase58() });
    } catch (err) {
      if (createsAccount) refundRateLimit(newAccountKey);
      throw err;
    }
  } catch (err) {
    return errorResponse(err);
  }
}

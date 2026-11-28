/**
 * POST /api/withdraw: withdraw for a Pollar (Google-login) saver.
 *   Authorization: Bearer <Pollar access token>
 *   body: { amount: string (base units) | "all" }
 *
 * The relayer key signs `withdraw` for the verified owner. The program only
 * pays out to ATA(owner, mint), so the server cannot send funds anywhere else.
 */
import { PublicKey } from "@solana/web3.js";
import { isMockMode } from "@/lib/config";
import { buildWithdrawIx, fetchPool, getProgram } from "@/lib/program";
import { sendAndConfirm, serverConnection } from "@/lib/server/chain";
import { getRelayer } from "@/lib/server/env";
import { bearerToken, errorResponse, fail, json, rateLimit, readJson } from "@/lib/server/http";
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
  if (rawAmount !== "all" && !/^\d+$/.test(rawAmount)) return fail(400, "Enter an amount to withdraw.");

  try {
    const user = await verifyPollarUser(token);
    const limit = rateLimit(`withdraw:${user.solanaAddress}`, 5, 60_000);
    if (!limit.ok) return fail(429, `Too many withdrawals. Try again in ${limit.retryAfterSec}s.`);

    const owner = new PublicKey(user.solanaAddress);
    const connection = serverConnection();
    const pool = await fetchPool(connection);
    if (!pool) return fail(503, "The savings pool is not set up on this network yet.");
    if (pool.status === "drawing") {
      return fail(409, "A draw is happening right now. Withdrawals reopen in a minute.", { code: "DrawInProgress" });
    }
    const saver = pool.savers.find((s) => s.owner === owner.toBase58());
    if (!saver || saver.balance <= BigInt(0)) return fail(404, "You don't have any savings in the pool yet.");

    const amount = rawAmount === "all" ? saver.balance : BigInt(rawAmount);
    if (amount <= BigInt(0)) return fail(400, "Enter an amount to withdraw.");
    if (amount > saver.balance) return fail(400, "That is more than your savings balance.");

    const ix = await buildWithdrawIx(getProgram(connection), { signer: relayer.publicKey, owner, pool, amount });
    const signature = await sendAndConfirm(connection, [ix], [relayer]);
    return json({ ok: true, signature, amount: amount.toString(), owner: owner.toBase58() });
  } catch (err) {
    return errorResponse(err);
  }
}

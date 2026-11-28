/**
 * POST /api/deposit-box: open the signed-in Google saver's deposit box in a circle.
 *   Authorization: Bearer <Pollar access token>
 *   body: { pool?: string (circle id; default NEXT_PUBLIC_POOL_ID) }
 *
 * A deposit box is the PDA ["deposit", pool, owner] (docs/SPEC.md). USDC paid
 * to it lands in its token account, ATA(box, mint), and only `sweep_deposit`
 * can move it: into this circle, credited to `owner`. That token account has to
 * exist before the first payment (a payment service may not create one for a
 * program address), so the relayer creates it here with the Associated Token
 * program's idempotent instruction. That costs the relayer about 0.002 SOL of
 * rent, once per saver and circle; the account never holds the relayer's money.
 *
 * The box is the verified user's own (the address comes from the Pollar token,
 * never from the body), and only in circles that use this server's relayer: the
 * only circles where the app offers Google saving, because withdrawals need it.
 * Rent is bounded: 10 openings an hour per user, 60 an hour for circles other
 * than the featured one, and only while the relayer keeps its SOL reserve.
 */
import { createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { isMockMode } from "@/lib/config";
import { depositBoxFor, fetchPool } from "@/lib/program";
import { sendAndConfirm, serverConnection } from "@/lib/server/chain";
import { circleFromParam, FOREIGN_MINT_MESSAGE, usesAppMint } from "@/lib/server/circle";
import { getRelayer, RELAYER_RESERVE_LAMPORTS } from "@/lib/server/env";
import { bearerToken, clientIp, errorResponse, fail, json, rateLimit, readJson, refundRateLimit } from "@/lib/server/http";
import { verifyPollarUser } from "@/lib/server/pollar";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  if (isMockMode) return fail(503, "Demo mode: this deployment is not connected to a savings pool.");
  const relayer = getRelayer();
  if (!relayer) return fail(503, "The server's relayer key is not configured.");

  const body = (await readJson(req)) ?? {};
  const token = bearerToken(req) ?? (typeof body.token === "string" ? body.token : null);
  if (!token) return fail(401, "Please sign in with Google first.");
  const circle = circleFromParam(body.pool);
  if (!circle) return fail(400, "That circle id isn't valid.");
  const perIp = rateLimit(`box-ip:${clientIp(req)}`, 30, 60_000);
  if (!perIp.ok) return fail(429, `Too many requests. Try again in ${perIp.retryAfterSec}s.`, { code: "RATE_LIMITED" });

  try {
    const user = await verifyPollarUser(token);
    const owner = new PublicKey(user.solanaAddress);
    const connection = serverConnection();
    const pool = await fetchPool(connection, circle.address);
    if (!pool) {
      return fail(circle.featured ? 503 : 404, circle.featured ? "The savings pool is not set up on this network yet." : "That circle doesn't exist.");
    }
    if (pool.relayer !== relayer.publicKey.toBase58()) {
      return fail(
        409,
        "This circle doesn't use LuckySave's server key, so saving with Google sign-in isn't available in it. Connect Phantom to save here.",
        { code: "FOREIGN_RELAYER" },
      );
    }
    if (!usesAppMint(circle, pool)) return fail(409, FOREIGN_MINT_MESSAGE, { code: "FOREIGN_MINT" });

    const box = depositBoxFor(pool, owner);
    const about = { pool: circle.poolId.toString(), owner: owner.toBase58(), depositBox: box.address.toBase58(), tokenAccount: box.tokenAccount.toBase58() };
    if (await connection.getAccountInfo(box.tokenAccount, "confirmed")) return json({ ok: true, status: "exists", ...about });

    // Opening a box costs rent: keep it bounded. Charges are given back when nothing was paid.
    const charged = [`box-open:${owner.toBase58()}`];
    const perUser = rateLimit(charged[0], 10, 60 * 60_000);
    if (!perUser.ok) return fail(429, `Too many new deposit boxes. Try again in ${perUser.retryAfterSec}s.`, { code: "RATE_LIMITED" });
    if (!circle.featured) {
      const lamports = await connection.getBalance(relayer.publicKey, "confirmed");
      const overall = lamports >= RELAYER_RESERVE_LAMPORTS ? rateLimit("box-open:circles", 60, 60 * 60_000) : null;
      if (!overall?.ok) {
        charged.forEach(refundRateLimit);
        return fail(503, "The server can't open new deposit boxes in this circle right now. Please try again later.", {
          code: "BOX_BUDGET",
        });
      }
      charged.push("box-open:circles");
    }

    const ix = createAssociatedTokenAccountIdempotentInstruction(relayer.publicKey, box.tokenAccount, box.address, new PublicKey(pool.mint));
    try {
      const signature = await sendAndConfirm(connection, [ix], [relayer]);
      return json({ ok: true, status: "opened", signature, ...about });
    } catch (err) {
      charged.forEach(refundRateLimit);
      // Opened by a parallel request in the meantime: fine.
      if (await connection.getAccountInfo(box.tokenAccount, "confirmed")) return json({ ok: true, status: "exists", ...about });
      throw err;
    }
  } catch (err) {
    return errorResponse(err);
  }
}

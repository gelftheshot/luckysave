/**
 * POST /api/credit: credit a Pollar (Google-login) saver's deposit (the fallback route).
 *   Authorization: Bearer <Pollar access token>
 *   body: { signature: string, amount?: string, pool?: string (circle id; default NEXT_PUBLIC_POOL_ID) }
 *
 * 1. Verify the access token with Pollar's Server API and get the user's Solana
 *    address. Users who signed in with their own wallet are refused: they save
 *    with `deposit` themselves.
 * 2. Check the circle: it must exist and use this server's relayer key.
 * 3. Fetch the payment transaction once (the client retries while it lands)
 *    and confirm that it is a plain payment: it must not call the LuckySave
 *    program (a `deposit` or `sweep_deposit` already credited its money on
 *    chain), the user's own token accounts must have lost what they sent (net,
 *    so moving money between their own accounts proves nothing), and it must
 *    have reached this circle's vault, or, for the featured circle only, the
 *    relayer's deposit address (the fallback when Pollar refuses an off-curve
 *    destination; the server then forwards it into the vault in the same
 *    transaction as the credit). A payment to that shared address is not tied
 *    to a circle, so other circles accept only direct vault payments, and it is
 *    accepted for a day only, so a later change of NEXT_PUBLIC_POOL_ID cannot
 *    credit old payments again.
 * 4. Call credit_deposit(owner, amount, sha256(signature bytes)). The receipt PDA
 *    makes the same payment impossible to credit twice in a circle.
 *
 * Each credit makes the relayer pay a receipt's rent (about 0.0017 SOL), so it
 * is bounded per server instance: 20 requests a minute per IP (before Pollar is
 * asked), 30 lookups per user every 10 minutes, 10 credits per user and 60 in
 * total an hour, and none while the relayer is under its SOL reserve.
 *
 * GET /api/credit?pool=<id>: where Pollar savers should send their dollars.
 */
import { createTransferCheckedInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha2";
import bs58 from "bs58";
import { isMockMode } from "@/lib/config";
import { MIN_DEPOSIT, USDC_DECIMALS } from "@/lib/constants";
import { buildCreditDepositIx, fetchPool, getProgram, PROGRAM_ID, receiptExists } from "@/lib/program";
import { sendAndConfirm, serverConnection, tokenDeltas } from "@/lib/server/chain";
import { circleFromParam } from "@/lib/server/circle";
import { getRelayer, RELAYER_RESERVE_LAMPORTS } from "@/lib/server/env";
import { bearerToken, clientIp, errorResponse, fail, json, rateLimit, readJson, refundRateLimit, takeLimits } from "@/lib/server/http";
import { isExternalWallet, verifyPollarUser } from "@/lib/server/pollar";

export const runtime = "nodejs";
export const maxDuration = 60;

const HOUR = 60 * 60_000;
/** A payment to the shared fallback address can be credited for this long. */
const FORWARD_MAX_AGE_SECS = 24 * 60 * 60;

export async function GET(req: Request) {
  const circle = circleFromParam(new URL(req.url).searchParams.get("pool"));
  if (!circle) return fail(400, "That circle id isn't valid.");
  const relayer = getRelayer();
  return json({
    ok: true,
    mock: isMockMode,
    depositAddress: circle.address.toBase58(),
    // Only the featured circle accepts payments forwarded from this address.
    fallbackAddress: relayer && circle.featured ? relayer.publicKey.toBase58() : null,
  });
}

export async function POST(req: Request) {
  if (isMockMode) return fail(503, "Demo mode: this deployment is not connected to a savings pool.");
  const relayer = getRelayer();
  if (!relayer) return fail(503, "The server's relayer key is not configured.");

  const body = await readJson(req);
  if (!body) return fail(400, "Invalid request body.");
  const token = bearerToken(req) ?? (typeof body.token === "string" ? body.token : null);
  if (!token) return fail(401, "Please sign in with Google first.");

  const signature = typeof body.signature === "string" ? body.signature.trim() : "";
  let sigBytes: Uint8Array;
  try {
    sigBytes = bs58.decode(signature);
  } catch {
    return fail(400, "That doesn't look like a payment reference.");
  }
  if (sigBytes.length !== 64) return fail(400, "That doesn't look like a payment reference.");
  const claimed = typeof body.amount === "string" && /^\d+$/.test(body.amount) ? BigInt(body.amount) : null;
  const circle = circleFromParam(body.pool);
  if (!circle) return fail(400, "That circle id isn't valid.");

  // Before Pollar is asked to check a token (with the server's secret key).
  const perIp = rateLimit(`credit-ip:${clientIp(req)}`, 20, 60_000);
  if (!perIp.ok) return fail(429, `Too many requests. Try again in ${perIp.retryAfterSec}s.`, { code: "RATE_LIMITED" });

  try {
    // 1. Who is this?
    const user = await verifyPollarUser(token);
    if (isExternalWallet(user)) {
      return fail(403, "This sign-in uses your own wallet, so save from that wallet instead (it signs the deposit itself).", {
        code: "EXTERNAL_WALLET",
      });
    }
    const owner = new PublicKey(user.solanaAddress);
    const lookups = rateLimit(`credit-user:${owner.toBase58()}`, 30, 10 * 60_000);
    if (!lookups.ok) return fail(429, `Too many attempts. Try again in ${lookups.retryAfterSec}s.`, { code: "RATE_LIMITED" });

    // 2. Which circle? Only one that uses this server's relayer can be credited by it.
    const connection = serverConnection();
    const pool = await fetchPool(connection, circle.address);
    if (!pool) {
      return fail(circle.featured ? 503 : 404, circle.featured ? "The savings pool is not set up on this network yet." : "That circle doesn't exist.");
    }
    if (pool.relayer !== relayer.publicKey.toBase58()) {
      return fail(
        409,
        "This circle doesn't use LuckySave's server key, so the app can't add Google sign-in deposits to it. A payment you sent is in the circle's vault; only its creator can sort it out.",
        { code: "FOREIGN_RELAYER" },
      );
    }

    const paymentId = sha256(sigBytes);
    if (await receiptExists(connection, paymentId, circle.address)) {
      return json({ ok: true, status: "already_credited", owner: owner.toBase58() });
    }

    // 3. Did the money really arrive, from this user, as a plain payment? One look; the client retries.
    const tx = await connection.getParsedTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (!tx) return fail(404, "We can't see that payment yet. It may still be on its way.", { retry: true });
    if (tx.meta?.err) return fail(400, "That payment failed on the network, so nothing was moved.");
    // A transaction that calls the program (a deposit, a sweep, a credit) already moved its money into
    // savings on chain. Without the program, every dollar it put in the vault is unallocated.
    if (tx.transaction.message.accountKeys.some((k) => k.pubkey.equals(PROGRAM_ID))) {
      return fail(400, "That isn't a plain payment, so there is nothing to add.");
    }

    const deltas = tokenDeltas(tx, pool.mint);
    const fallbackAta = getAssociatedTokenAddressSync(new PublicKey(pool.mint), relayer.publicKey);
    const vaultIn = deltas.get(pool.vault)?.delta ?? BigInt(0);
    const fallbackIn = deltas.get(fallbackAta.toBase58())?.delta ?? BigInt(0);
    // Net over all of the user's token accounts of this mint: what actually left them.
    let net = BigInt(0);
    for (const d of deltas.values()) if (d.owner === owner.toBase58()) net += d.delta;
    const userOut = -net;

    const forward = circle.featured && vaultIn <= BigInt(0) && fallbackIn > BigInt(0);
    const received = forward ? fallbackIn : vaultIn;
    if (received <= BigInt(0)) return fail(400, "That payment didn't go to this circle.");
    if (userOut <= BigInt(0)) return fail(403, "That payment wasn't sent from your account.");
    if (forward && (tx.blockTime ?? 0) < Math.floor(Date.now() / 1000) - FORWARD_MAX_AGE_SECS) {
      return fail(400, "That payment is more than a day old, so it can't be added here automatically. Please contact the team.");
    }
    const amount = received < userOut ? received : userOut;
    if (claimed !== null && claimed !== amount) return fail(400, "The amount doesn't match the payment.");
    if (amount < MIN_DEPOSIT) return fail(400, "The minimum deposit is $1, so this payment can't be added to your savings.");
    if (pool.status === "drawing") {
      return fail(409, "A draw is happening right now. Your dollars are safe; we'll add them in a minute.", {
        retry: true,
        code: "DrawInProgress",
      });
    }

    // Each credit creates a receipt account whose rent the relayer pays.
    const budget = takeLimits([
      { key: `credit-send:${owner.toBase58()}`, max: 10, windowMs: HOUR },
      { key: "credit-send:all", max: 60, windowMs: HOUR },
    ]);
    if (!budget.ok) {
      return fail(429, "The server has added many deposits this hour. Your dollars are safe; try “Finish deposit” later.", {
        code: "CREDIT_BUDGET",
        retryAfterSec: budget.retryAfterSec,
      });
    }
    if ((await connection.getBalance(relayer.publicKey, "confirmed")) < RELAYER_RESERVE_LAMPORTS) {
      budget.keys.forEach(refundRateLimit);
      return fail(503, "The server is low on network fees right now. Your dollars are safe; try “Finish deposit” later.", {
        code: "CREDIT_BUDGET",
      });
    }

    // 4. Credit it (forwarding first when it landed at the fallback address).
    const program = getProgram(connection);
    const ixs: TransactionInstruction[] = [];
    if (forward) {
      const decimals = deltas.get(fallbackAta.toBase58())?.decimals ?? USDC_DECIMALS;
      ixs.push(
        createTransferCheckedInstruction(
          fallbackAta,
          new PublicKey(pool.mint),
          new PublicKey(pool.vault),
          relayer.publicKey,
          amount,
          decimals,
        ),
      );
    }
    ixs.push(await buildCreditDepositIx(program, { relayer: relayer.publicKey, pool, owner, amount, paymentId }));

    try {
      const creditSignature = await sendAndConfirm(connection, ixs, [relayer]);
      return json({
        ok: true,
        status: "credited",
        signature: creditSignature,
        amount: amount.toString(),
        owner: owner.toBase58(),
        forwarded: forward,
      });
    } catch (err) {
      budget.keys.forEach(refundRateLimit);
      // A concurrent request may have credited the same payment first.
      if (await receiptExists(connection, paymentId, circle.address)) {
        return json({ ok: true, status: "already_credited", owner: owner.toBase58() });
      }
      throw err;
    }
  } catch (err) {
    return errorResponse(err);
  }
}

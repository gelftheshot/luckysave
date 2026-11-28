/**
 * POST /api/credit: credit a Pollar (Google-login) saver's deposit.
 *   Authorization: Bearer <Pollar access token>
 *   body: { signature: string, amount?: string }
 *
 * 1. Verify the access token with Pollar's Server API and get the user's Solana address.
 * 2. Fetch the payment transaction and confirm it moved `amount` of the pool mint
 *    from that address to the vault (or to the relayer's deposit address, the
 *    fallback when Pollar refuses an off-curve destination; the server then
 *    forwards it into the vault in the same transaction as the credit).
 * 3. Call credit_deposit(owner, amount, sha256(signature bytes)). The receipt PDA
 *    makes the same payment impossible to credit twice.
 *
 * GET /api/credit: where Pollar savers should send their dollars.
 */
import { createTransferCheckedInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha2";
import bs58 from "bs58";
import { isMockMode } from "@/lib/config";
import { MIN_DEPOSIT, USDC_DECIMALS } from "@/lib/constants";
import { buildCreditDepositIx, fetchPool, getProgram, POOL_ADDRESS, receiptExists } from "@/lib/program";
import { sendAndConfirm, serverConnection, tokenDeltas, waitForParsedTransaction } from "@/lib/server/chain";
import { getRelayer } from "@/lib/server/env";
import { bearerToken, errorResponse, fail, json, readJson } from "@/lib/server/http";
import { verifyPollarUser } from "@/lib/server/pollar";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET() {
  const relayer = getRelayer();
  return json({
    ok: true,
    mock: isMockMode,
    depositAddress: POOL_ADDRESS.toBase58(),
    fallbackAddress: relayer ? relayer.publicKey.toBase58() : null,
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

  try {
    // 1. Who is this?
    const user = await verifyPollarUser(token);
    const owner = new PublicKey(user.solanaAddress);

    const connection = serverConnection();
    const pool = await fetchPool(connection);
    if (!pool) return fail(503, "The savings pool is not set up on this network yet.");

    const paymentId = sha256(sigBytes);
    if (await receiptExists(connection, paymentId)) {
      return json({ ok: true, status: "already_credited", owner: owner.toBase58() });
    }

    // 2. Did the money really arrive, from this user?
    const tx = await waitForParsedTransaction(connection, signature, 25_000);
    if (!tx) return fail(404, "We can't see that payment yet. It may still be on its way.", { retry: true });
    if (tx.meta?.err) return fail(400, "That payment failed on the network, so nothing was moved.");

    const deltas = tokenDeltas(tx, pool.mint);
    const fallbackAta = getAssociatedTokenAddressSync(new PublicKey(pool.mint), relayer.publicKey);
    const vaultIn = deltas.get(pool.vault)?.delta ?? BigInt(0);
    const fallbackIn = deltas.get(fallbackAta.toBase58())?.delta ?? BigInt(0);
    let userOut = BigInt(0);
    for (const d of deltas.values()) if (d.owner === owner.toBase58() && d.delta < BigInt(0)) userOut -= d.delta;

    const forward = vaultIn <= BigInt(0) && fallbackIn > BigInt(0);
    const received = forward ? fallbackIn : vaultIn;
    if (received <= BigInt(0)) return fail(400, "That payment didn't go to LuckySave.");
    if (userOut <= BigInt(0)) return fail(403, "That payment wasn't sent from your account.");
    const amount = received < userOut ? received : userOut;
    if (claimed !== null && claimed !== amount) return fail(400, "The amount doesn't match the payment.");
    if (amount < MIN_DEPOSIT) return fail(400, "The minimum deposit is $0.10.");
    if (pool.status === "drawing") {
      return fail(409, "A draw is happening right now. Your dollars are safe; we'll add them in a minute.", {
        retry: true,
        code: "DrawInProgress",
      });
    }

    // 3. Credit it (forwarding first when it landed at the fallback address).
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
      // A concurrent request may have credited the same payment first.
      if (await receiptExists(connection, paymentId)) {
        return json({ ok: true, status: "already_credited", owner: owner.toBase58() });
      }
      throw err;
    }
  } catch (err) {
    return errorResponse(err);
  }
}

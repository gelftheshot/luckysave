/**
 * POST /api/faucet: send demo test dollars (devnet USDC) to an address.
 *   body: { address: string, sol?: boolean }
 *
 * Sends from the faucet wallet (FAUCET_SECRET_KEY, defaults to the relayer):
 * mints when the faucet is the mint authority (a mock mint), otherwise
 * transfers from its own token account, which must be pre-funded (for Circle's
 * devnet USDC, from faucet.circle.com). With `sol: true` (Phantom savers) it
 * also tops up a little SOL for network fees. Rate-limited per address and IP.
 */
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  getMint,
} from "@solana/spl-token";
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, type TransactionInstruction } from "@solana/web3.js";
import { isMockMode } from "@/lib/config";
import { USDC_UNIT } from "@/lib/constants";
import { ENV_USDC_MINT, fetchPool, fetchTokenBalance } from "@/lib/program";
import { sendAndConfirm, serverConnection } from "@/lib/server/chain";
import { getFaucet, serverEnv } from "@/lib/server/env";
import { clientIp, errorResponse, fail, json, rateLimit, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_HOLDING = BigInt(100) * USDC_UNIT;
const SOL_TOP_UP = Math.round(0.02 * LAMPORTS_PER_SOL);

export async function POST(req: Request) {
  const faucet = getFaucet();
  if (!faucet) return fail(503, "The test-dollar faucet is not configured on this server.");

  const body = await readJson(req);
  let recipient: PublicKey;
  try {
    recipient = new PublicKey(String(body?.address ?? ""));
  } catch {
    return fail(400, "That account address is not valid.");
  }

  const byAddress = rateLimit(`faucet:addr:${recipient.toBase58()}`, 1, 10 * 60_000);
  if (!byAddress.ok) return fail(429, `You just got test dollars. Try again in ${Math.ceil(byAddress.retryAfterSec / 60)} min.`);
  const byIp = rateLimit(`faucet:ip:${clientIp(req)}`, 5, 60 * 60_000);
  if (!byIp.ok) return fail(429, "Too many faucet requests from your network. Try again later.");

  try {
    const connection = serverConnection();
    // Use the pool's own mint when the pool exists, so the faucet always matches it.
    const pool = isMockMode ? null : await fetchPool(connection).catch(() => null);
    const mint = pool ? new PublicKey(pool.mint) : ENV_USDC_MINT;

    const held = await fetchTokenBalance(connection, recipient, mint);
    if (held >= MAX_HOLDING) return fail(429, "You already have plenty of test dollars.");

    const amount = BigInt(serverEnv.faucetAmountUsd) * USDC_UNIT;
    const mintInfo = await getMint(connection, mint);
    const recipientAta = getAssociatedTokenAddressSync(mint, recipient, true);
    const ixs: TransactionInstruction[] = [
      createAssociatedTokenAccountIdempotentInstruction(faucet.publicKey, recipientAta, recipient, mint),
    ];

    if (mintInfo.mintAuthority?.equals(faucet.publicKey)) {
      ixs.push(createMintToInstruction(mint, recipientAta, faucet.publicKey, amount));
    } else {
      const faucetAta = getAssociatedTokenAddressSync(mint, faucet.publicKey);
      const faucetBalance = await fetchTokenBalance(connection, faucet.publicKey, mint);
      if (faucetBalance < amount) return fail(503, "The faucet is out of test dollars. Please tell the team.");
      ixs.push(createTransferCheckedInstruction(faucetAta, mint, recipientAta, faucet.publicKey, amount, mintInfo.decimals));
    }

    let sol = 0;
    if (body?.sol === true) {
      const [recipientLamports, faucetLamports] = await Promise.all([
        connection.getBalance(recipient, "confirmed"),
        connection.getBalance(faucet.publicKey, "confirmed"),
      ]);
      if (recipientLamports < 0.01 * LAMPORTS_PER_SOL && faucetLamports > 0.5 * LAMPORTS_PER_SOL) {
        ixs.push(SystemProgram.transfer({ fromPubkey: faucet.publicKey, toPubkey: recipient, lamports: SOL_TOP_UP }));
        sol = SOL_TOP_UP / LAMPORTS_PER_SOL;
      }
    }

    const signature = await sendAndConfirm(connection, ixs, [faucet]);
    return json({ ok: true, signature, amount: amount.toString(), sol });
  } catch (err) {
    return errorResponse(err);
  }
}

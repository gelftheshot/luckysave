/**
 * POST /api/faucet: send demo test dollars (devnet USDC) to an address.
 *   Content-Type: application/json
 *   body: { address: string, sol?: boolean, pool?: string (circle id whose page asks; default NEXT_PUBLIC_POOL_ID),
 *           mint?: string (optional; must be the app's mint) }
 *
 * Sends from the faucet wallet (FAUCET_SECRET_KEY, defaults to the relayer):
 * mints when the faucet is the mint authority (a mock mint), otherwise
 * transfers from its own token account, which must be pre-funded (for Circle's
 * devnet USDC, from faucet.circle.com). With `sol: true` (Phantom savers) it
 * also tops up 0.05 SOL, for fees and for creating a circle, to a wallet that
 * has less than 0.01 SOL.
 *
 * Only the app's own test dollars, NEXT_PUBLIC_USDC_MINT. Any other mint is
 * refused with 400: a `mint` in the body, or a circle (the featured one
 * included) whose pool uses another mint. Anyone can create a mint whose
 * authority is the faucet's public key and would otherwise get unlimited mints
 * (and the faucet's SOL) through it.
 *
 * Every grant costs the faucet SOL (about 0.002 for a new token account, plus
 * fees and the optional top-up), so it is bounded per server instance: one
 * grant per address every 10 minutes, 20 an hour per IP (judges and venues
 * share networks), 40 an hour in total, and 10 SOL top-ups an hour. It also keeps SOL floors (faucetFloors in
 * lib/server/env.ts); when the faucet is the relayer, they sit above the
 * relayer's reserve, which pays for Google savers' withdrawals and the draws.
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
import { circleFromParam } from "@/lib/server/circle";
import { faucetFloors, getFaucet, getRelayer, serverEnv } from "@/lib/server/env";
import { clientIp, errorResponse, fail, json, rateLimit, readJson, refundRateLimit, requireJson, takeLimits } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 60;

const HOUR = 60 * 60_000;
const MAX_HOLDING = BigInt(100) * USDC_UNIT;
/** SOL sent to a Phantom saver who has almost none: enough to create a circle (about 0.031 SOL of rent) plus fees. */
const SOL_TOP_UP = Math.round(0.05 * LAMPORTS_PER_SOL);
/** Only a wallet with less than this gets a SOL top-up. */
const SOL_TOP_UP_BELOW = Math.round(0.01 * LAMPORTS_PER_SOL);
const GRANTS_PER_HOUR = 40;
/** Grants per IP an hour: high enough for a team or a hackathon venue behind one network address. */
const GRANTS_PER_IP_PER_HOUR = 20;
const SOL_TOP_UPS_PER_HOUR = 10;

const OTHER_MINT_MESSAGE = "The faucet only hands out LuckySave's test dollars, so it can't help with this one.";

/** True when `raw` names a mint other than the app's (missing or empty names none). */
function asksForAnotherMint(raw: unknown): boolean {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) return false;
  return typeof raw !== "string" || raw.trim() !== ENV_USDC_MINT.toBase58();
}

export async function POST(req: Request) {
  const notJson = requireJson(req);
  if (notJson) return notJson;
  const faucet = getFaucet();
  if (!faucet) return fail(503, "The test-dollar faucet is not configured on this server.");

  const body = await readJson(req);
  const circle = circleFromParam(body?.pool);
  if (!circle) return fail(400, "That circle id isn't valid.");
  if (asksForAnotherMint(body?.mint)) return fail(400, OTHER_MINT_MESSAGE, { code: "FOREIGN_MINT" });
  let recipient: PublicKey;
  try {
    recipient = new PublicKey(String(body?.address ?? ""));
  } catch {
    return fail(400, "That account address is not valid.");
  }
  // Wallets are on the curve; program addresses (a circle's vault owner, a deposit box) are not.
  if (!PublicKey.isOnCurve(recipient.toBytes())) return fail(400, "Test dollars can only go to a wallet address.");

  const limits = takeLimits([
    { key: `faucet:addr:${recipient.toBase58()}`, max: 1, windowMs: 10 * 60_000 },
    { key: `faucet:ip:${clientIp(req)}`, max: GRANTS_PER_IP_PER_HOUR, windowMs: HOUR },
    { key: "faucet:all", max: GRANTS_PER_HOUR, windowMs: HOUR },
  ]);
  if (!limits.ok) {
    const minutes = Math.max(1, Math.ceil(limits.retryAfterSec / 60));
    if (limits.limit.key.startsWith("faucet:addr:")) return fail(429, `You just got test dollars. Try again in ${minutes} min.`);
    if (limits.limit.key.startsWith("faucet:ip:")) return fail(429, "Too many faucet requests from your network. Try again later.");
    return fail(429, `The faucet has handed out a lot of test dollars this hour. Try again in ${minutes} min.`);
  }
  // Nothing was sent: the address and the hourly total get their grant back (the IP keeps its hit).
  const giveBack = () => limits.keys.filter((k) => !k.startsWith("faucet:ip:")).forEach(refundRateLimit);

  try {
    const connection = serverConnection();
    const pool = isMockMode ? null : await fetchPool(connection, circle.address).catch(() => null);
    // Only the app's mint, in every circle: the featured circle's pool must use it too.
    if (pool && pool.mint !== ENV_USDC_MINT.toBase58()) {
      giveBack();
      return fail(400, "This circle doesn't use LuckySave's test dollars, so the faucet can't help here.", { code: "FOREIGN_MINT" });
    }
    const mint = ENV_USDC_MINT;

    const relayer = getRelayer();
    const floor = faucetFloors(relayer !== null && relayer.publicKey.equals(faucet.publicKey));
    const [faucetLamports, held] = await Promise.all([
      connection.getBalance(faucet.publicKey, "confirmed"),
      fetchTokenBalance(connection, recipient, mint),
    ]);
    if (faucetLamports < floor.min) {
      giveBack();
      return fail(503, "The faucet is low on network fees right now. Please tell the team.", { code: "FAUCET_LOW_SOL" });
    }
    if (held >= MAX_HOLDING) {
      giveBack();
      return fail(429, "You already have plenty of test dollars.");
    }

    const amount = serverEnv.faucetAmount;
    const mintInfo = await getMint(connection, mint);
    const recipientAta = getAssociatedTokenAddressSync(mint, recipient);
    const ixs: TransactionInstruction[] = [
      createAssociatedTokenAccountIdempotentInstruction(faucet.publicKey, recipientAta, recipient, mint),
    ];

    if (mintInfo.mintAuthority?.equals(faucet.publicKey)) {
      ixs.push(createMintToInstruction(mint, recipientAta, faucet.publicKey, amount));
    } else {
      const faucetAta = getAssociatedTokenAddressSync(mint, faucet.publicKey);
      const faucetBalance = await fetchTokenBalance(connection, faucet.publicKey, mint);
      if (faucetBalance < amount) {
        giveBack();
        return fail(503, "The faucet is out of test dollars. Please tell the team.", { code: "FAUCET_EMPTY" });
      }
      ixs.push(createTransferCheckedInstruction(faucetAta, mint, recipientAta, faucet.publicKey, amount, mintInfo.decimals));
    }

    let sol = 0;
    let solCharged = false;
    /** The wallet needs SOL for fees, but the faucet can't spare any right now. */
    let solUnavailable = false;
    if (body?.sol === true) {
      const recipientLamports = await connection.getBalance(recipient, "confirmed");
      if (recipientLamports < SOL_TOP_UP_BELOW) {
        if (faucetLamports > floor.topUps && rateLimit("faucet:sol", SOL_TOP_UPS_PER_HOUR, HOUR).ok) {
          solCharged = true;
          ixs.push(SystemProgram.transfer({ fromPubkey: faucet.publicKey, toPubkey: recipient, lamports: SOL_TOP_UP }));
          sol = SOL_TOP_UP / LAMPORTS_PER_SOL;
        } else {
          solUnavailable = true;
        }
      }
    }

    try {
      const signature = await sendAndConfirm(connection, ixs, [faucet]);
      return json({ ok: true, signature, amount: amount.toString(), sol, solUnavailable });
    } catch (err) {
      giveBack();
      if (solCharged) refundRateLimit("faucet:sol");
      throw err;
    }
  } catch (err) {
    return errorResponse(err);
  }
}

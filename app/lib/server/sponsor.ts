/**
 * The featured circle's devnet sponsor prize. Every draw pays out the whole
 * prize pot, and on devnet there is no yield to refill it, so without this the
 * featured circle would show a $0 prize and never draw again. When its pot is
 * empty and someone is saving, the crank adds SPONSOR_PRIZE_USD (default $1)
 * from the faucet wallet with the program's own `fund_prize`, at most once per
 * round. It stands in for the interest savings would earn on mainnet, and the
 * app labels the prize as sponsor-funded. Savers' deposits are never touched.
 *
 * The gift is signed with a name, like any sponsor's (lib/sponsor.ts): an SPL
 * Memo "LuckySave sponsor: LuckySave devnet sponsor", signed by the sponsor
 * wallet, in the same transaction as `fund_prize`. So the circle page and the
 * winners wall can say who paid for the prize, from the chain alone.
 *
 * The faucet wallet also hands out test dollars, and at 10-minute draws the
 * sponsor prize alone would spend $6 an hour, so it always leaves ten faucet
 * grants ($20 at the default $2) for testers: below that the prize pauses
 * until the wallet is topped up, and the faucet keeps working.
 */
import type { Program } from "@anchor-lang/core";
import { PublicKey, type Connection, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import { buildFundPrizeIx, fetchTokenBalance, type PoolView } from "../program";
import { buildSponsorMemoIx } from "../sponsor";
import { getFaucet, serverEnv } from "./env";
import { refundRateLimit, takeLimits } from "./http";

const HOUR = 60 * 60_000;
const ZERO = BigInt(0);
/** Faucet grants the sponsor prize always leaves in the wallet, for testers. */
const GRANTS_KEPT_FOR_TESTERS = BigInt(10);
/** The public name on the app's sponsor prizes (memo "LuckySave sponsor: LuckySave devnet sponsor"). */
export const APP_SPONSOR_NAME = "LuckySave devnet sponsor";

/** Test dollars (base units) the sponsor prize never spends: ten faucet grants. */
export function keptForFaucet(): bigint {
  return serverEnv.faucetAmount * GRANTS_KEPT_FOR_TESTERS;
}

export type SponsorPrize = {
  /** `fund_prize`, then the memo that names the sponsor: send both in one transaction, in this order. */
  ixs: TransactionInstruction[];
  /** Fee payer first, then the sponsor (one key when they are the same). */
  signers: Keypair[];
  amount: bigint;
  /** Gives the round's sponsorship back, when the transaction did not go through. */
  release: () => void;
};

/**
 * An open circle with savers and an empty prize pot (and a sponsor prize
 * configured). It does not wait for eligible savers: when every dollar arrived
 * since the last draw, `start_draw` postpones instead of drawing, which makes
 * that money count, and the prize stays in the pot for the next draw. Without
 * a prize `start_draw` fails with NoPrize, so that money would never count.
 */
export function needsSponsorPrize(pool: Pick<PoolView, "status" | "prizePot" | "totalPrincipal">): boolean {
  return serverEnv.sponsorPrize > ZERO && pool.status === "open" && pool.prizePot === ZERO && pool.totalPrincipal > ZERO;
}

/**
 * The sponsor prize's instructions (`fund_prize` and its name memo), or null
 * when it is not needed, was already added this round (per server instance),
 * the hourly budget (12) is used up, or paying it would leave the sponsor
 * (faucet) wallet with less than ten faucet grants of test dollars.
 */
export async function prepareSponsorPrize(
  connection: Connection,
  program: Program,
  pool: PoolView,
  feePayer: Keypair,
): Promise<SponsorPrize | null> {
  const sponsor = getFaucet();
  if (!sponsor || !needsSponsorPrize(pool)) return null;
  const limits = takeLimits([
    { key: `sponsor:${pool.address}:${pool.round}`, max: 1, windowMs: 6 * HOUR },
    { key: "sponsor:all", max: 12, windowMs: HOUR },
  ]);
  if (!limits.ok) return null;
  const release = () => limits.keys.forEach(refundRateLimit);

  const amount = serverEnv.sponsorPrize;
  const held = await fetchTokenBalance(connection, sponsor.publicKey, new PublicKey(pool.mint));
  if (held < amount + keptForFaucet()) {
    release();
    return null;
  }
  const fund = await buildFundPrizeIx(program, { funder: sponsor.publicKey, pool, amount });
  const memo = buildSponsorMemoIx(APP_SPONSOR_NAME, sponsor.publicKey);
  return { ixs: [fund, memo], signers: [feePayer, sponsor], amount, release };
}

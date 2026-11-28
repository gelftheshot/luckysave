// Server-only configuration. Secrets come from the environment and are never
// sent to the browser (none of these names start with NEXT_PUBLIC_).
import { Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { config } from "../config";
import { USDC_DECIMALS, USDC_UNIT } from "../constants";

function parseSecretKey(raw: string | undefined, name: string): Keypair | null {
  if (!raw || !raw.trim()) return null;
  try {
    const bytes = JSON.parse(raw) as unknown;
    if (!Array.isArray(bytes) || bytes.length !== 64 || bytes.some((b) => typeof b !== "number")) throw new Error("shape");
    return Keypair.fromSecretKey(Uint8Array.from(bytes as number[]));
  } catch {
    // A fixed message only: JSON.parse errors quote the input, which here is a secret key.
    console.error(`[luckysave] ${name} is invalid (expected a JSON array of 64 numbers).`);
    return null;
  }
}

/** "5" or "2.5" (whole dollars, up to 6 decimals) in USDC base units; `fallback` when empty or invalid. */
export function usdFromEnv(raw: string | undefined, fallback: bigint): bigint {
  const value = raw?.trim() ?? "";
  const m = /^(\d{1,9})(?:\.(\d{1,6}))?$/.exec(value);
  if (!m) return fallback;
  return BigInt(m[1]) * USDC_UNIT + BigInt((m[2] ?? "").padEnd(USDC_DECIMALS, "0"));
}

let relayer: Keypair | null | undefined;
let faucet: Keypair | null | undefined;

/** Server key that may credit_deposit and sign withdraw for Pollar savers. */
export function getRelayer(): Keypair | null {
  if (relayer === undefined) relayer = parseSecretKey(process.env.RELAYER_SECRET_KEY, "RELAYER_SECRET_KEY");
  return relayer;
}

/**
 * Faucet wallet (optional); defaults to the relayer. Also funds the featured
 * circle's devnet sponsor prize. A separate key keeps faucet traffic away from
 * the relayer's SOL (fees for Google savers) and USDC (fallback deposits).
 */
export function getFaucet(): Keypair | null {
  if (faucet === undefined) faucet = parseSecretKey(process.env.FAUCET_SECRET_KEY, "FAUCET_SECRET_KEY") ?? getRelayer();
  return faucet;
}

/**
 * SOL the relayer keeps for what only it can do: Google savers' withdrawals,
 * deposit-box sweeps and the featured circle's draws. Below it the server stops
 * paying for other circles' draws and deposit boxes and for fallback credit
 * receipts. The faucet stops earlier (see app/api/faucet).
 */
export const RELAYER_RESERVE_LAMPORTS = 0.5 * LAMPORTS_PER_SOL;

export const serverEnv = {
  /** Optional private RPC for the server; falls back to NEXT_PUBLIC_RPC_URL. */
  rpcUrl: process.env.RPC_URL?.trim() || config.rpcUrl,
  pollarSecretKey: process.env.POLLAR_SECRET_KEY?.trim() || "",
  pollarServerUrl: (process.env.POLLAR_SERVER_URL?.trim() || "https://server.api.pollar.xyz").replace(/\/+$/, ""),
  /** Test dollars sent per faucet request, in base units (FAUCET_AMOUNT_USD, default $5). */
  faucetAmount: usdFromEnv(process.env.FAUCET_AMOUNT_USD, BigInt(5) * USDC_UNIT),
  /**
   * The featured circle's devnet sponsor prize, in base units (SPONSOR_PRIZE_USD,
   * default $1; 0 turns it off): when a draw has emptied the prize pot, the
   * crank adds this from the faucet wallet, standing in for the interest
   * savings would earn on mainnet.
   */
  sponsorPrize: usdFromEnv(process.env.SPONSOR_PRIZE_USD, USDC_UNIT),
};

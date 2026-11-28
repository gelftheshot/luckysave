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
 * Faucet wallet: FAUCET_SECRET_KEY when it is set and valid, otherwise the
 * relayer (the default). It also funds the featured circle's devnet sponsor
 * prize. A separate key keeps faucet traffic away from the relayer's SOL
 * (fees for Google savers) and USDC (fallback deposits).
 */
export function getFaucet(): Keypair | null {
  if (faucet === undefined) faucet = parseSecretKey(process.env.FAUCET_SECRET_KEY, "FAUCET_SECRET_KEY") ?? getRelayer();
  return faucet;
}

/** Whole lamports in `sol` SOL. */
function lamports(sol: number): number {
  return Math.round(sol * LAMPORTS_PER_SOL);
}

/**
 * SOL the relayer keeps for what only it can do: Google savers' withdrawals,
 * deposit-box sweeps and the featured circle's draws (about 0.02 SOL of
 * DrawRecord rent each). Below it the server stops paying for other circles'
 * draws and deposit boxes and for fallback credit receipts. A faucet that
 * shares the relayer's key stops above it (see faucetFloors).
 */
export const RELAYER_RESERVE_LAMPORTS = lamports(0.3);

export type FaucetFloors = {
  /** Below this the faucet refuses every request. */
  min: number;
  /** Only above this does it add a SOL top-up for a Phantom wallet. */
  topUps: number;
};

/**
 * The faucet's SOL floors. When the faucet is the relayer (no separate
 * FAUCET_SECRET_KEY), both sit above the relayer's reserve, so test dollars
 * and SOL top-ups never eat into it: a grant costs about 0.002 SOL (the
 * recipient's token account) and a top-up 0.05 SOL. A separate faucet key only
 * keeps enough for its own grants.
 */
export function faucetFloors(sharedWithRelayer: boolean): FaucetFloors {
  return sharedWithRelayer
    ? { min: RELAYER_RESERVE_LAMPORTS + lamports(0.05), topUps: RELAYER_RESERVE_LAMPORTS + lamports(0.2) }
    : { min: lamports(0.05), topUps: lamports(0.5) };
}

export const serverEnv = {
  /** Optional private RPC for the server; falls back to NEXT_PUBLIC_RPC_URL. */
  rpcUrl: process.env.RPC_URL?.trim() || config.rpcUrl,
  pollarSecretKey: process.env.POLLAR_SECRET_KEY?.trim() || "",
  pollarServerUrl: (process.env.POLLAR_SERVER_URL?.trim() || "https://server.api.pollar.xyz").replace(/\/+$/, ""),
  /** Test dollars sent per faucet request, in base units (FAUCET_AMOUNT_USD, default $2). */
  faucetAmount: usdFromEnv(process.env.FAUCET_AMOUNT_USD, BigInt(2) * USDC_UNIT),
  /**
   * The featured circle's devnet sponsor prize, in base units (SPONSOR_PRIZE_USD,
   * default $1; 0 turns it off): when a draw has emptied the prize pot, the
   * crank adds this from the faucet wallet, standing in for the interest
   * savings would earn on mainnet.
   */
  sponsorPrize: usdFromEnv(process.env.SPONSOR_PRIZE_USD, USDC_UNIT),
};

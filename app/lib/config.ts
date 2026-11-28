import { PublicKey } from "@solana/web3.js";
import { DEFAULT_PROGRAM_ID, DEFAULT_RPC_URL, DEVNET_USDC_MINT } from "./constants";

// NEXT_PUBLIC_* values must be read with literal property access so Next.js
// can inline them into the client bundle.
const RAW = {
  rpcUrl: process.env.NEXT_PUBLIC_RPC_URL,
  programId: process.env.NEXT_PUBLIC_PROGRAM_ID,
  poolId: process.env.NEXT_PUBLIC_POOL_ID,
  usdcMint: process.env.NEXT_PUBLIC_USDC_MINT,
  pollarKey: process.env.NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY,
};

function validPubkey(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new PublicKey(value.trim()).toBase58();
  } catch {
    return null;
  }
}

function validU64(value: string | undefined): bigint | null {
  if (!value || !/^\d{1,20}$/.test(value.trim())) return null;
  const n = BigInt(value.trim());
  return n <= BigInt("18446744073709551615") ? n : null;
}

const programId = validPubkey(RAW.programId);
const poolId = validU64(RAW.poolId);

export const config = {
  rpcUrl: RAW.rpcUrl?.trim() || DEFAULT_RPC_URL,
  /** Falls back to the spec's program id so PDAs can still be shown in demo mode. */
  programId: programId ?? DEFAULT_PROGRAM_ID,
  poolId: poolId ?? BigInt(1),
  usdcMint: validPubkey(RAW.usdcMint) ?? DEVNET_USDC_MINT,
  pollarKey: RAW.pollarKey?.trim() || "",
};

/**
 * Demo mode: the program or pool env vars are missing (or invalid), so the UI
 * renders clearly labelled sample data instead of reading the chain.
 */
export const isMockMode = programId === null || poolId === null;

/** Google sign-in through Pollar is available only with a publishable key. */
export const pollarEnabled = config.pollarKey.length > 0;

/**
 * Whether `mint` is LuckySave's test-dollar mint (NEXT_PUBLIC_USDC_MINT).
 * Anyone can create a circle or a grant draw with a token they mint
 * themselves; the app shows amounts as dollars only for this one.
 */
export function isAppMint(mint: string | null | undefined): boolean {
  return mint === config.usdcMint;
}

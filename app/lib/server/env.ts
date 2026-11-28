// Server-only configuration. Secrets come from the environment and are never
// sent to the browser (none of these names start with NEXT_PUBLIC_).
import { Keypair } from "@solana/web3.js";
import { config } from "../config";

function parseSecretKey(raw: string | undefined, name: string): Keypair | null {
  if (!raw || !raw.trim()) return null;
  try {
    const bytes = JSON.parse(raw) as unknown;
    if (!Array.isArray(bytes) || bytes.length !== 64 || bytes.some((b) => typeof b !== "number")) {
      throw new Error("expected a JSON array of 64 numbers");
    }
    return Keypair.fromSecretKey(Uint8Array.from(bytes as number[]));
  } catch (err) {
    console.error(`[luckysave] ${name} is invalid: ${(err as Error).message}`);
    return null;
  }
}

let relayer: Keypair | null | undefined;
let faucet: Keypair | null | undefined;

/** Server key that may credit_deposit and sign withdraw for Pollar savers. */
export function getRelayer(): Keypair | null {
  if (relayer === undefined) relayer = parseSecretKey(process.env.RELAYER_SECRET_KEY, "RELAYER_SECRET_KEY");
  return relayer;
}

/** Faucet wallet (optional); defaults to the relayer. */
export function getFaucet(): Keypair | null {
  if (faucet === undefined) faucet = parseSecretKey(process.env.FAUCET_SECRET_KEY, "FAUCET_SECRET_KEY") ?? getRelayer();
  return faucet;
}

export const serverEnv = {
  /** Optional private RPC for the server; falls back to NEXT_PUBLIC_RPC_URL. */
  rpcUrl: process.env.RPC_URL?.trim() || config.rpcUrl,
  pollarSecretKey: process.env.POLLAR_SECRET_KEY?.trim() || "",
  pollarServerUrl: (process.env.POLLAR_SERVER_URL?.trim() || "https://server.api.pollar.xyz").replace(/\/+$/, ""),
  /** Test dollars sent per faucet request (whole dollars). */
  faucetAmountUsd: Number(process.env.FAUCET_AMOUNT_USD || "10") || 10,
};

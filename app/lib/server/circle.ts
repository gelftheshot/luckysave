import type { PublicKey } from "@solana/web3.js";
import { cleanName, parsePoolId } from "../circles";
import { isMockMode } from "../config";
import { findPoolPda } from "../pda";
import { ENV_USDC_MINT, fetchPool, POOL_ADDRESS, POOL_ID, PROGRAM_ID, type PoolView } from "../program";
import { serverConnection } from "./chain";

export type CircleRef = { poolId: bigint; address: PublicKey; featured: boolean };

/**
 * Whether the server spends its own SOL on this circle (draws, sweeps, deposit
 * boxes): the featured circle always, any other circle only when it uses the
 * app's mint (NEXT_PUBLIC_USDC_MINT, which circles created in the app use).
 * Anyone can create a mint and a circle that uses it, so a circle with someone
 * else's mint gets no sweep or crank from the server; its savers can still do
 * all of it with their own wallets. The faucet is stricter: it only ever hands
 * out the app's mint, in the featured circle too (app/api/faucet).
 */
export function usesAppMint(circle: Pick<CircleRef, "featured">, pool: Pick<PoolView, "mint">): boolean {
  return circle.featured || pool.mint === ENV_USDC_MINT.toBase58();
}

export const FOREIGN_MINT_MESSAGE =
  "This circle doesn't use LuckySave's test dollars, so the server can't do this for it. Savers can still do it from their own wallet.";

/**
 * The circle a request is about, from a `pool` query/body value (the u64
 * circle id, like the blink's `?pool=`). Missing means the featured circle
 * (NEXT_PUBLIC_POOL_ID); anything else that is not a u64 is null.
 */
export function circleFromParam(raw: unknown): CircleRef | null {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
    return { poolId: POOL_ID, address: POOL_ADDRESS, featured: true };
  }
  const poolId = typeof raw === "string" || typeof raw === "number" || typeof raw === "bigint" ? parsePoolId(String(raw)) : null;
  if (poolId === null) return null;
  return { poolId, address: findPoolPda(PROGRAM_ID, poolId), featured: poolId === POOL_ID };
}

/**
 * A circle's display name for link previews (WhatsApp, X): read from chain
 * with a short timeout, so a slow RPC never holds up the page. Null on any
 * failure, in demo mode, or for a circle without a name.
 */
export async function circleNameForPreview(poolId: bigint, timeoutMs = 2_500): Promise<string | null> {
  if (isMockMode) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    const pool = await Promise.race([fetchPool(serverConnection(), findPoolPda(PROGRAM_ID, poolId)), timeout]);
    return pool ? cleanName(pool.name) || null : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

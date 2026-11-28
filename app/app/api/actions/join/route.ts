/**
 * Solana Action (blink): join a LuckySave circle in one click.
 *
 *   GET     /api/actions/join?pool=<u64>                 title, icon, live stats, "Save 1 / 5 / x USDC"
 *   POST    /api/actions/join?pool=<u64>&amount=<usdc>   body { account } -> unsigned `deposit` transaction
 *   OPTIONS                                              CORS preflight
 *
 * `pool` defaults to NEXT_PUBLIC_POOL_ID. Logic lives in lib/actions/join.ts;
 * docs/BLINKS.md explains the demo. Each request reads the chain, and a random
 * `pool` misses the edge cache, so callers are limited per IP (per server
 * instance): 60 GETs and 20 POSTs a minute.
 */
import { joinGet, joinPost } from "@/lib/actions/join";
import { actionError, actionOptions } from "@/lib/actions/spec";
import { serverConnection } from "@/lib/server/chain";
import { clientIp, rateLimit } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 30;

function tooMany(req: Request, kind: "get" | "post"): Response | null {
  const res = rateLimit(`blink-${kind}:${clientIp(req)}`, kind === "get" ? 60 : 20, 60_000);
  return res.ok ? null : actionError(`Too many requests. Please try again in ${res.retryAfterSec} seconds.`, 429);
}

export async function GET(req: Request) {
  return tooMany(req, "get") ?? joinGet(req, { connection: serverConnection() });
}

export async function POST(req: Request) {
  return tooMany(req, "post") ?? joinPost(req, { connection: serverConnection() });
}

export function OPTIONS() {
  return actionOptions();
}

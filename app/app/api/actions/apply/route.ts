/**
 * Solana Action (blink): apply for a Fair Grants draw in one click.
 *
 *   GET     /api/actions/apply?draw=<FairDraw address>   title, criteria, "N x $X", applicants, time left
 *   POST    /api/actions/apply?draw=<FairDraw address>   body { account } -> enter_fair_draw transaction,
 *                                                        partially signed by the relayer
 *   OPTIONS                                              CORS preflight
 *
 * Logic lives in lib/actions/apply.ts. The program needs the draw's relayer
 * to co-sign every entry, so the server builds the entry itself (one
 * enter_fair_draw, the wallet as signer and fee payer, the server's own
 * blockhash) and partially signs it after these limits; the wallet signs and
 * sends it. The grant page's wallet apply uses this same POST.
 *
 * Limits, per server instance: 60 GETs and 20 POSTs a minute per IP, and
 * co-signatures: 5 per wallet and 40 per draw every 10 minutes, 30 per IP and
 * 600 in total an hour (one caller or one draw cannot use them all up). An
 * application refused before the co-signature costs no budget.
 */
import { applyGet, applyPost, type CosignBudget } from "@/lib/actions/apply";
import { actionError, actionOptions } from "@/lib/actions/spec";
import { serverConnection } from "@/lib/server/chain";
import { getRelayer } from "@/lib/server/env";
import { clientIp, rateLimit, takeLimits } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 30;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function tooMany(req: Request, kind: "get" | "post"): Response | null {
  const res = rateLimit(`apply-${kind}:${clientIp(req)}`, kind === "get" ? 60 : 20, MINUTE);
  return res.ok ? null : actionError(`Too many requests. Please try again in ${res.retryAfterSec} seconds.`, 429);
}

/** The relayer's co-signing budget for one entry (taken only once every check has passed). */
function cosignBudget(ip: string) {
  return ({ account, draw }: { account: string; draw: string }): CosignBudget => {
    const res = takeLimits([
      { key: `apply-cosign:${account}`, max: 5, windowMs: 10 * MINUTE },
      { key: `apply-cosign-draw:${draw}`, max: 40, windowMs: 10 * MINUTE },
      { key: `apply-cosign-ip:${ip}`, max: 30, windowMs: HOUR },
      { key: "apply-cosign:all", max: 600, windowMs: HOUR },
    ]);
    return res.ok ? { ok: true } : { ok: false, retryAfterSec: res.retryAfterSec };
  };
}

export async function GET(req: Request) {
  return tooMany(req, "get") ?? applyGet(req, { connection: serverConnection(), relayer: getRelayer() });
}

export async function POST(req: Request) {
  return (
    tooMany(req, "post") ??
    applyPost(req, { connection: serverConnection(), relayer: getRelayer(), mayCosign: cosignBudget(clientIp(req)) })
  );
}

export function OPTIONS() {
  return actionOptions();
}

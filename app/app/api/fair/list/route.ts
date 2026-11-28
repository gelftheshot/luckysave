/**
 * GET /api/fair/list[?organizer=<address>]: the grant draws that use
 * LuckySave's test dollars, open ones first (soonest deadline first), then the
 * rest, newest first. Summaries only (no applicant lists): read one draw in
 * full with lib/fair.ts fetchFairDraw.
 *   200 { ok: true, mock: boolean, draws: FairDrawSummary[] }   (lib/server/fair.ts)
 *   4xx/5xx { ok: false, error }
 *
 * One getProgramAccounts call per 10 seconds per server instance (and per
 * organizer filter), and the edge may serve the answer for 10 seconds more.
 * In demo mode the list is empty and `mock` is true.
 */
import { isMockMode } from "@/lib/config";
import { fetchFairDraws, parseFairDrawAddress } from "@/lib/fair";
import { ENV_USDC_MINT } from "@/lib/program";
import { serverConnection } from "@/lib/server/chain";
import { getRelayer } from "@/lib/server/env";
import { sortFairDraws, toFairDrawSummary, type FairDrawSummary } from "@/lib/server/fair";
import { clientIp, errorResponse, fail, rateLimit } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 30;

const CACHE_MS = 10_000;
const CACHE_HEADER = "public, max-age=0, s-maxage=10, stale-while-revalidate=30";
const cache = new Map<string, { at: number; draws: FairDrawSummary[] }>();

function answer(draws: FairDrawSummary[]): Response {
  return Response.json({ ok: true, mock: isMockMode, draws }, { headers: { "cache-control": CACHE_HEADER } });
}

export async function GET(req: Request) {
  if (isMockMode) return answer([]);
  const raw = new URL(req.url).searchParams.get("organizer");
  const organizer = raw === null || raw.trim() === "" ? null : parseFairDrawAddress(raw);
  if (raw !== null && raw.trim() !== "" && !organizer) return fail(400, "That organizer address isn't valid.");

  const cacheKey = organizer?.toBase58() ?? "*";
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return answer(hit.draws);

  const perIp = rateLimit(`fair-list-ip:${clientIp(req)}`, 60, 60_000);
  if (!perIp.ok) return fail(429, `Too many requests. Try again in ${perIp.retryAfterSec}s.`, { code: "RATE_LIMITED" });

  try {
    const views = await fetchFairDraws(serverConnection(), { mint: ENV_USDC_MINT, ...(organizer ? { organizer } : {}) });
    const now = Math.floor(Date.now() / 1000);
    const relayer = getRelayer()?.publicKey.toBase58() ?? null;
    const draws = sortFairDraws(views).map((d) => toFairDrawSummary(d, now, relayer));
    if (cache.size > 200) cache.clear();
    cache.set(cacheKey, { at: Date.now(), draws });
    return answer(draws);
  } catch (err) {
    return errorResponse(err);
  }
}

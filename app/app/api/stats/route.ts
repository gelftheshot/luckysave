/**
 * GET /api/stats: the program's public numbers for the stats strip (savers,
 * circles, completed draws, dollars saved, prizes paid), read from the chain.
 * Only circles that use the app's test dollars (NEXT_PUBLIC_USDC_MINT) count:
 * anyone can create a circle with a token they mint themselves.
 *
 * The public devnet RPC rate-limits, so requests never fan out: each server
 * instance reads the chain at most once a minute (two getProgramAccounts
 * calls, lib/stats.ts), the CDN shares the answer for a minute more, and when
 * a read fails the last good numbers are served, marked stale.
 */
import { isMockMode } from "@/lib/config";
import { ENV_USDC_MINT, POOL_DISCRIMINATOR, PROGRAM_ID } from "@/lib/program";
import { serverConnection } from "@/lib/server/chain";
import { cachedLoader, fetchProgramStats, statsToJson } from "@/lib/stats";
import { DRAW_RECORD_DISCRIMINATOR } from "@/lib/winners";

export const runtime = "nodejs";
export const maxDuration = 30;

const CACHE = "s-maxage=60, stale-while-revalidate=300";

const loadStats = cachedLoader(
  () =>
    fetchProgramStats(serverConnection(), {
      programId: PROGRAM_ID,
      poolDiscriminator: POOL_DISCRIMINATOR,
      drawRecordDiscriminator: DRAW_RECORD_DISCRIMINATOR,
      mint: ENV_USDC_MINT,
    }),
  { ttlMs: 60_000, retryMs: 15_000 },
);

export async function GET() {
  // Demo mode has nothing on chain to count.
  if (isMockMode) return Response.json({ ok: true, mock: true, stats: null }, { headers: { "cache-control": CACHE } });
  try {
    const { data, stale } = await loadStats();
    return Response.json({ ok: true, mock: false, stale, stats: statsToJson(data) }, { headers: { "cache-control": CACHE } });
  } catch (err) {
    console.error("[luckysave] stats failed:", err instanceof Error ? err.message : err);
    return Response.json(
      { ok: false, error: "The live numbers are unavailable right now." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}

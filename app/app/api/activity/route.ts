/**
 * GET /api/activity: the program's recent public activity for the "Live
 * activity" feed (lib/activity.ts), decoded from the Anchor events in each
 * transaction's logs.
 *
 * Bounded RPC use: each server instance refreshes at most every 30 seconds
 * (one getSignaturesForAddress, then only the transactions it has not decoded
 * yet, at most 20, in batches of 5 that stop at a "too many requests"), the
 * circles at most once a minute (one getProgramAccounts), and the CDN shares
 * each answer. When a refresh fails, the last good feed is served, marked
 * stale.
 *
 * Amounts are shown as dollars, so the circles are only those that use the
 * app's test dollars (NEXT_PUBLIC_USDC_MINT), and an event with an amount is
 * listed only for them, or for a grant draw with that mint (lib/activity.ts
 * showsInFeed). Without the circles the feed can't tell, so it doesn't load.
 */
import { EventParser } from "@anchor-lang/core";
import { Connection } from "@solana/web3.js";
import { fetchActivityFeed, type CircleRef, type TxCache } from "@/lib/activity";
import { isMockMode } from "@/lib/config";
import { ENV_USDC_MINT, getProgram, POOL_DISCRIMINATOR, PROGRAM_ID } from "@/lib/program";
import { serverEnv } from "@/lib/server/env";
import { cachedLoader, fetchPoolStatsRows } from "@/lib/stats";

export const runtime = "nodejs";
export const maxDuration = 30;

const CACHE = "s-maxage=30, stale-while-revalidate=120";

const txCache: TxCache = new Map();

/**
 * Its own connection that does not retry "429 Too Many Requests" (web3.js
 * otherwise retries five times): the feed stops early with what it has and
 * serves the rest on a later refresh, instead of piling up requests.
 */
let feedConnection: Connection | null = null;
function connection(): Connection {
  if (!feedConnection) feedConnection = new Connection(serverEnv.rpcUrl, { commitment: "confirmed", disableRetryOnRateLimit: true });
  return feedConnection;
}

const loadCircles = cachedLoader(
  async (): Promise<ReadonlyMap<string, CircleRef>> => {
    const rows = await fetchPoolStatsRows(connection(), {
      programId: PROGRAM_ID,
      poolDiscriminator: POOL_DISCRIMINATOR,
      mint: ENV_USDC_MINT,
    });
    return new Map(rows.map((r) => [r.address, { address: r.address, poolId: r.poolId.toString(), name: r.name }]));
  },
  { ttlMs: 60_000, retryMs: 30_000 },
);

const loadFeed = cachedLoader(
  async () => {
    const conn = connection();
    // The app's circles decide which amounts are dollars: a failure here fails the refresh (the last good
    // feed is served instead). After one good read, loadCircles serves its last answer when the RPC fails.
    const circles = (await loadCircles()).data;
    const parser = new EventParser(PROGRAM_ID, getProgram(conn).coder);
    return fetchActivityFeed({
      connection: conn,
      programId: PROGRAM_ID,
      parser,
      mint: ENV_USDC_MINT.toBase58(),
      circles,
      cache: txCache,
    });
  },
  { ttlMs: 30_000, retryMs: 15_000 },
);

export async function GET() {
  // Demo mode has nothing on chain to show.
  if (isMockMode) return Response.json({ ok: true, mock: true, items: [] }, { headers: { "cache-control": CACHE } });
  try {
    const { data, at, stale } = await loadFeed();
    return Response.json(
      { ok: true, mock: false, stale, updatedAt: Math.floor(at / 1000), items: data },
      { headers: { "cache-control": CACHE } },
    );
  } catch (err) {
    console.error("[luckysave] activity failed:", err instanceof Error ? err.message : err);
    return Response.json(
      { ok: false, error: "Recent activity is unavailable right now." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}

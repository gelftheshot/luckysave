import { ImageResponse } from "next/og";
import { parsePoolId } from "@/lib/circles";
import { config, isMockMode } from "@/lib/config";
import { findPoolPda } from "@/lib/pda";
import { fetchPool, PROGRAM_ID, type PoolView } from "@/lib/program";
import { serverConnection } from "@/lib/server/chain";
import { circlePreview, withTimeout } from "@/lib/share-card";
import { circleImage, LIVE_CACHE, loadAssets, RETRY_CACHE, type CircleImageData } from "./_share/images";

// The link preview of /c/<id>: the circle's name, prize pot, savers and next draw. WhatsApp, Telegram,
// Slack, X (through twitter-image.tsx) and others unfurl invite links with it. The numbers are shown as
// dollars, so a circle with a token other than LuckySave's test dollars gets only its name.

export const runtime = "nodejs";
// Live numbers: rendered per request, and the Cache-Control header lets the CDN keep each one a minute.
export const dynamic = "force-dynamic";

export const alt = "A LuckySave prize circle: its prize pot, savers and next draw, and a link to join";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Long enough for a public RPC on a slow day, short enough for a link preview that won't wait. */
const RPC_TIMEOUT_MS = 4_000;

async function load(poolId: bigint): Promise<PoolView | null> {
  try {
    const pool = await withTimeout(fetchPool(serverConnection(), findPoolPda(PROGRAM_ID, poolId)), RPC_TIMEOUT_MS);
    return pool === "timeout" ? null : pool;
  } catch {
    return null;
  }
}

export default async function Image({ params }: { params: Promise<{ poolId: string }> }) {
  const poolId = parsePoolId((await params).poolId);
  const [pool, assets] = await Promise.all([poolId !== null && !isMockMode ? load(poolId) : null, loadAssets()]);
  const data: CircleImageData =
    pool && poolId !== null
      ? { ...circlePreview(pool, config.usdcMint, Math.floor(Date.now() / 1000)), poolId }
      : { state: "fallback", poolId };
  return new ImageResponse(circleImage(data, assets), {
    ...size,
    headers: { "cache-control": data.state === "fallback" ? RETRY_CACHE : LIVE_CACHE },
  });
}

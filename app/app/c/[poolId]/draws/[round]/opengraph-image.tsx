import { ImageResponse } from "next/og";
import { circleTitle, parsePoolId } from "@/lib/circles";
import { config, isMockMode } from "@/lib/config";
import { findPoolPda } from "@/lib/pda";
import { fetchDrawRecord, fetchPool, PROGRAM_ID } from "@/lib/program";
import { serverConnection } from "@/lib/server/chain";
import { pictureText, winPreview, withTimeout } from "@/lib/share-card";
import { FINAL_CACHE, LIVE_CACHE, loadAssets, RETRY_CACHE, winImage, type WinImageData } from "../../_share/images";

// The link preview of /c/<id>/draws/<round>: who won, the prize and "Verified on Solana". Shared wins
// from the winners wall and the draw page unfurl with it. The prize is shown in dollars, so a circle with
// a token other than LuckySave's test dollars gets no prize on its picture.

export const runtime = "nodejs";
// Rendered per request, so a draw that hasn't happened yet is never cached as "not drawn"; the
// Cache-Control header lets the CDN keep a finished draw, which never changes.
export const dynamic = "force-dynamic";

export const alt = "A LuckySave prize draw: the prize, the winner, and a link to verify the draw yourself";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const RPC_TIMEOUT_MS = 5_000;

function parseRound(raw: string): number | null {
  return /^\d{1,10}$/.test(raw) && Number(raw) >= 1 && Number(raw) <= 0xffffffff ? Number(raw) : null;
}

async function load(poolId: bigint, round: number): Promise<WinImageData> {
  try {
    const connection = serverConnection();
    const pool = findPoolPda(PROGRAM_ID, poolId);
    const result = await withTimeout(
      Promise.all([fetchDrawRecord(connection, round, pool), fetchPool(connection, pool).catch(() => null)]),
      RPC_TIMEOUT_MS,
    );
    if (result === "timeout") return { state: "unknown", round };
    const [draw, view] = result;
    const circle = pictureText(view ? circleTitle(view) : "", `Circle #${poolId}`);
    const preview = winPreview(draw, view, config.usdcMint);
    return preview.state === "unknown" ? { state: "unknown", round } : { ...preview, round, circle };
  } catch {
    return { state: "unknown", round };
  }
}

export default async function Image({ params }: { params: Promise<{ poolId: string; round: string }> }) {
  const raw = await params;
  const poolId = parsePoolId(raw.poolId);
  const round = parseRound(raw.round);
  const [data, assets] = await Promise.all([
    poolId !== null && round !== null && !isMockMode ? load(poolId, round) : Promise.resolve<WinImageData>({ state: "unknown", round }),
    loadAssets(),
  ]);
  const cache = data.state === "found" ? FINAL_CACHE : data.state === "other_token" ? LIVE_CACHE : RETRY_CACHE;
  return new ImageResponse(winImage(data, assets), { ...size, headers: { "cache-control": cache } });
}

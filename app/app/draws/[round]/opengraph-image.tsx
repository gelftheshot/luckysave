import { ImageResponse } from "next/og";
import type { ReactElement } from "react";
import { circleTitle } from "@/lib/circles";
import { isMockMode } from "@/lib/config";
import { formatDate, formatUsdShort, shortAddress } from "@/lib/format";
import { fetchDrawRecord, fetchPool, POOL_ADDRESS, type DrawRecordView } from "@/lib/program";
import { serverConnection } from "@/lib/server/chain";

// The link preview of /draws/<round> (the featured circle's draws): who won, the prize, and
// "verify it yourself". WhatsApp, Telegram, Slack and others unfurl the page with it.

export const runtime = "nodejs";
// Rendered per request, so a draw that hasn't happened yet is never cached as "not drawn";
// the Cache-Control header below lets the CDN keep a finished draw, which never changes.
export const dynamic = "force-dynamic";

export const alt = "A LuckySave prize draw: who won, the prize, and a link to verify the draw yourself";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const C = {
  ink: "#0f1f1c",
  muted: "#5a6a65",
  line: "#e6e3da",
  brand: "#0b6e57",
  gold: "#9a6110",
  goldSoft: "#fcf2dc",
  paper: "#f6f5f1",
  brandSoft: "#e3f2ec",
};

const SITE_HOST = process.env.VERCEL_PROJECT_PRODUCTION_URL || "luckysave-lovat.vercel.app";
const FOUND_CACHE = "public, max-age=86400, s-maxage=31536000, immutable";
const PENDING_CACHE = "public, max-age=0, s-maxage=30, stale-while-revalidate=30";

type Loaded = { state: "found"; draw: DrawRecordView; circle: string } | { state: "missing"; circle: string } | { state: "unknown" };

/** A circle name for the picture: emoji would need a network fetch while rendering, so they are dropped. */
function pictureName(name: string): string {
  return name.replace(/\p{Extended_Pictographic}|️|‍/gu, "").replace(/\s+/g, " ").trim() || "LuckySave";
}

async function load(round: number): Promise<Loaded> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const connection = serverConnection();
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), 6_000);
    });
    const result = await Promise.race([
      Promise.all([fetchDrawRecord(connection, round, POOL_ADDRESS), fetchPool(connection, POOL_ADDRESS).catch(() => null)]),
      timeout,
    ]);
    if (result === "timeout") return { state: "unknown" };
    const [draw, pool] = result;
    const circle = pictureName(pool ? circleTitle(pool) : "LuckySave");
    return draw ? { state: "found", draw, circle } : { state: "missing", circle };
  } catch {
    return { state: "unknown" };
  } finally {
    clearTimeout(timer);
  }
}

function parseRound(raw: string): number | null {
  return /^\d{1,10}$/.test(raw) && Number(raw) >= 1 && Number(raw) <= 0xffffffff ? Number(raw) : null;
}

export default async function Image({ params }: { params: Promise<{ round: string }> }) {
  const round = parseRound((await params).round);
  const loaded: Loaded = round !== null && !isMockMode ? await load(round) : { state: "unknown" };
  const label = round === null ? "LuckySave" : `Draw #${round}${loaded.state === "unknown" ? "" : ` · ${loaded.circle}`}`;

  let body: ReactElement;
  if (loaded.state === "found") {
    const { draw } = loaded;
    const savers = `${draw.savers.length} saver${draw.savers.length === 1 ? "" : "s"}`;
    body = (
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ fontSize: 34, color: C.muted }}>{label}</div>
        <div style={{ fontSize: 164, color: C.gold, letterSpacing: -3, lineHeight: 1.05, marginTop: 6 }}>{formatUsdShort(draw.prize)}</div>
        <div style={{ fontSize: 36, color: C.ink, marginTop: 10 }}>{`won by saver ${shortAddress(draw.winner)}, chosen from ${savers}`}</div>
        <div style={{ fontSize: 26, color: C.muted, marginTop: 14 }}>
          {`${formatDate(draw.drawnAt)} · a sponsor-funded prize: deposits are never used for prizes`}
        </div>
      </div>
    );
  } else {
    body = (
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ fontSize: 34, color: C.muted }}>{label}</div>
        <div style={{ fontSize: 88, color: C.ink, letterSpacing: -2, lineHeight: 1.1, marginTop: 10 }}>
          {loaded.state === "missing" ? "Not drawn yet" : "Prize draws anyone can verify"}
        </div>
        <div style={{ fontSize: 32, color: C.muted, marginTop: 18 }}>
          {"Save together, and one saver wins each sponsor-funded prize. Every draw is recorded on Solana."}
        </div>
      </div>
    );
  }

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 68px",
          color: C.ink,
          backgroundColor: C.paper,
          backgroundImage: `linear-gradient(135deg, ${C.goldSoft} 0%, ${C.paper} 55%, ${C.brandSoft} 100%)`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: 60,
                height: 60,
                borderRadius: 18,
                backgroundColor: C.brand,
                color: "white",
                fontSize: 32,
              }}
            >
              L
            </div>
            <div style={{ fontSize: 38, marginLeft: 18, letterSpacing: -1 }}>LuckySave</div>
          </div>
          <div
            style={{
              display: "flex",
              padding: "10px 24px",
              borderRadius: 999,
              border: `2px solid ${C.line}`,
              backgroundColor: "white",
              color: C.muted,
              fontSize: 24,
            }}
          >
            {isMockMode ? "Demo preview · sample data" : "Solana devnet · test dollars"}
          </div>
        </div>

        {body}

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              padding: "16px 30px",
              borderRadius: 999,
              backgroundColor: C.brand,
              color: "white",
              fontSize: 32,
            }}
          >
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 12.5 9.5 18 20 6.5" />
            </svg>
            <div style={{ marginLeft: 14 }}>Verify it yourself</div>
          </div>
          <div style={{ fontSize: 26, color: C.muted }}>{round === null ? SITE_HOST : `${SITE_HOST}/draws/${round}`}</div>
        </div>
      </div>
    ),
    { ...size, headers: { "cache-control": loaded.state === "found" ? FOUND_CACHE : PENDING_CACHE } },
  );
}

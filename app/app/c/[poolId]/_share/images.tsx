/**
 * The link-preview pictures of a circle (/c/<id>) and of one of its draws
 * (/c/<id>/draws/<round>), drawn by next/og (Satori: flexbox and inline
 * styles only, every element with several children is display: flex). The
 * opengraph-image files load the data from chain and call these; the
 * twitter-image files re-export them, so X gets the same picture.
 *
 * Server only: it reads the logo and backgrounds from public/images. A file
 * that can't be read only drops that decoration, never the picture.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ReactElement, ReactNode } from "react";
import { publicOrigin } from "@/lib/actions/urls";
import { isMockMode } from "@/lib/config";
import type { CircleCard, WinCard } from "@/lib/share-card";

const C = {
  ink: "#0f1f1c",
  muted: "#5a6a65",
  line: "#e6e3da",
  brand: "#0b6e57",
  brandDeep: "#064e3e",
  brandSoft: "#e3f2ec",
  gold: "#9a6110",
  goldSoft: "#fcf2dc",
  paper: "#f6f5f1",
};

/** The site's host for the footer, e.g. luckysave-lovat.vercel.app. */
const SITE_HOST = publicOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL).replace(/^https:\/\//, "");

/** Cache-Control for a picture of live numbers: the CDN keeps it a minute. */
export const LIVE_CACHE = "public, max-age=0, s-maxage=60, stale-while-revalidate=300";
/** For a fallback picture (slow RPC, a draw not made yet): try again soon. */
export const RETRY_CACHE = "public, max-age=0, s-maxage=30, stale-while-revalidate=30";
/** A finished draw never changes. */
export const FINAL_CACHE = "public, max-age=86400, s-maxage=31536000, immutable";

// ---------- assets ----------

export type Assets = { mark: string | null; circleBackground: string | null; winBackground: string | null };

let assets: Promise<Assets> | undefined;

async function dataUrl(file: Promise<Buffer>, type: string): Promise<string | null> {
  try {
    return `data:${type};base64,${(await file).toString("base64")}`;
  } catch {
    return null;
  }
}

/** The jar logo and two coin backgrounds from public/images, read once per server instance. */
export function loadAssets(): Promise<Assets> {
  assets ??= Promise.all([
    dataUrl(readFile(join(process.cwd(), "public/images/mark.png")), "image/png"),
    dataUrl(readFile(join(process.cwd(), "public/images/card-bg-2.jpg")), "image/jpeg"),
    dataUrl(readFile(join(process.cwd(), "public/images/card-bg-4.jpg")), "image/jpeg"),
  ]).then(([mark, circleBackground, winBackground]) => ({ mark, circleBackground, winBackground }));
  return assets;
}

// ---------- frame ----------

type FrameProps = {
  mark: string | null;
  background: string | null;
  children: ReactNode;
  footer: ReactNode;
  /** The pill at the top right (by default the network and "test dollars"). */
  pill?: string;
};

function Frame({ mark, background, children, footer, pill }: FrameProps) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "50px 64px",
        color: C.ink,
        backgroundColor: C.paper,
        backgroundImage: background ? `url(${background})` : `linear-gradient(135deg, ${C.goldSoft} 0%, ${C.paper} 55%, ${C.brandSoft} 100%)`,
        backgroundSize: "100% 100%",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          {mark ? (
            <div style={{ display: "flex", width: 64, height: 64, backgroundImage: `url(${mark})`, backgroundSize: "64px 64px" }} />
          ) : (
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
          )}
          <div style={{ fontSize: 40, marginLeft: 12, letterSpacing: -1, color: C.brandDeep }}>LuckySave</div>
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
          {pill ?? (isMockMode ? "Demo preview · sample data" : "Solana devnet · test dollars")}
        </div>
      </div>
      {children}
      {footer}
    </div>
  );
}

function Footer({ action, right }: { action: ReactNode; right: string }) {
  return (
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
        {action}
      </div>
      <div style={{ display: "flex", fontSize: 24, color: C.muted }}>{right}</div>
    </div>
  );
}

function CheckIcon() {
  return (
    <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 12.5 9.5 18 20 6.5" />
    </svg>
  );
}

function ArrowIcon() {
  return (
    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

function Stat({ label, value, tone = "ink" }: { label: string; value: string; tone?: "ink" | "gold" }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        minWidth: 230,
        padding: "18px 28px",
        marginRight: 20,
        borderRadius: 26,
        border: `2px solid ${C.line}`,
        backgroundColor: "rgba(255,255,255,0.88)",
      }}
    >
      <div style={{ display: "flex", fontSize: 24, color: C.muted }}>{label}</div>
      <div style={{ display: "flex", fontSize: 58, letterSpacing: -2, color: tone === "gold" ? C.gold : C.ink, marginTop: 2 }}>{value}</div>
    </div>
  );
}

/** A picture's "not LuckySave's test dollars" lines: shown instead of any amount. */
function OtherToken({ what }: { what: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", marginTop: 26 }}>
      <div style={{ display: "flex", fontSize: 40, color: C.gold }}>{"Not LuckySave's test dollars"}</div>
      <div style={{ display: "flex", fontSize: 28, color: C.muted, marginTop: 10 }}>
        {`This circle saves another token, so ${what} isn't shown in dollars here.`}
      </div>
    </div>
  );
}

/** Circle names are up to 32 bytes: a long one gets a smaller size so it stays on one line. */
const nameSize = (name: string) => (name.length <= 18 ? 78 : name.length <= 24 ? 66 : 54);

// ---------- the circle ----------

export type CircleImageData =
  | { state: "found"; poolId: bigint; card: CircleCard }
  /** A circle with a token other than the app's mint: its name, and no amounts. */
  | { state: "other_token"; poolId: bigint; name: string }
  | { state: "fallback"; poolId: bigint | null };

/** /c/<id>: the circle's name, prize pot, savers and next draw, with the time those numbers were read. */
export function circleImage(data: CircleImageData, assets: Assets): ReactElement {
  const link = data.poolId === null ? SITE_HOST : `${SITE_HOST}/c/${data.poolId}`;
  const footer = (
    <Footer
      action={
        <>
          <div style={{ marginRight: 14 }}>{data.state === "other_token" ? "See this circle" : "Join this circle"}</div>
          <ArrowIcon />
        </>
      }
      right={link}
    />
  );

  if (data.state === "other_token") {
    return (
      <Frame mark={assets.mark} background={assets.circleBackground} footer={footer} pill={isMockMode ? undefined : "Solana devnet"}>
        <div style={{ display: "flex", flexDirection: "column", maxWidth: 940 }}>
          <div style={{ fontSize: 30, color: C.muted }}>{`Prize circle #${data.poolId}`}</div>
          <div style={{ fontSize: nameSize(data.name), letterSpacing: -2, lineHeight: 1.05, marginTop: 6, color: C.ink }}>{data.name}</div>
          <OtherToken what="its money" />
        </div>
      </Frame>
    );
  }

  if (data.state === "fallback") {
    return (
      <Frame mark={assets.mark} background={assets.circleBackground} footer={footer}>
        <div style={{ display: "flex", flexDirection: "column", maxWidth: 920 }}>
          <div style={{ fontSize: 32, color: C.muted }}>{data.poolId === null ? "Prize circle" : `Prize circle #${data.poolId}`}</div>
          <div style={{ fontSize: 84, letterSpacing: -2, lineHeight: 1.05, marginTop: 10 }}>Save together. One saver wins each draw.</div>
          <div style={{ fontSize: 30, color: C.muted, marginTop: 18 }}>
            Your deposit is never used for prizes, and anyone can verify every draw in the browser.
          </div>
        </div>
      </Frame>
    );
  }

  const { card } = data;
  return (
    <Frame mark={assets.mark} background={assets.circleBackground} footer={footer}>
      <div style={{ display: "flex", flexDirection: "column", maxWidth: 940 }}>
        <div style={{ fontSize: 30, color: C.muted }}>{`Prize circle · ${card.schedule.toLowerCase()}`}</div>
        <div style={{ fontSize: nameSize(card.name), letterSpacing: -2, lineHeight: 1.05, marginTop: 6, color: C.ink }}>{card.name}</div>
        <div style={{ display: "flex", marginTop: 26 }}>
          <Stat label="Prize pot" value={card.pot} tone="gold" />
          <Stat label="Savers" value={card.savers} />
          <Stat label="Next draw" value={card.nextDraw} />
        </div>
        <div style={{ fontSize: 22, color: C.muted, marginTop: 14 }}>
          {`${card.saved} saved · deposits are never used for prizes · ${card.asOf}`}
        </div>
      </div>
    </Frame>
  );
}

// ---------- a draw ----------

export type WinImageData =
  | { state: "found"; round: number; circle: string; card: WinCard }
  | { state: "missing"; round: number; circle: string }
  /** A draw of a circle with a token other than the app's mint: no prize shown. */
  | { state: "other_token"; round: number; circle: string }
  | { state: "unknown"; round: number | null };

/** /c/<id>/draws/<round>: who won and how much, "Verified on Solana". */
export function winImage(data: WinImageData, assets: Assets): ReactElement {
  const footer = (
    <Footer
      action={
        <>
          <CheckIcon />
          <div style={{ marginLeft: 14 }}>{data.state === "found" ? "Verified on Solana" : "Verify it yourself"}</div>
        </>
      }
      right={SITE_HOST}
    />
  );

  if (data.state === "found") {
    const { card } = data;
    return (
      <Frame mark={assets.mark} background={assets.winBackground} footer={footer}>
        <div style={{ display: "flex", flexDirection: "column", maxWidth: 960 }}>
          <div style={{ fontSize: 34, color: C.muted }}>{`Draw #${data.round} · ${data.circle}`}</div>
          <div style={{ fontSize: 164, color: C.gold, letterSpacing: -4, lineHeight: 1.02, marginTop: 4 }}>{card.prize}</div>
          <div style={{ fontSize: 38, color: C.ink, marginTop: 6 }}>{card.line}</div>
          <div style={{ fontSize: 26, color: C.muted, marginTop: 14 }}>
            {`${card.date} · a sponsor-funded prize: deposits are never used for prizes`}
          </div>
        </div>
      </Frame>
    );
  }

  if (data.state === "other_token") {
    return (
      <Frame mark={assets.mark} background={assets.winBackground} footer={footer} pill={isMockMode ? undefined : "Solana devnet"}>
        <div style={{ display: "flex", flexDirection: "column", maxWidth: 940 }}>
          <div style={{ fontSize: 34, color: C.muted }}>{`Draw #${data.round} · ${data.circle}`}</div>
          <div style={{ fontSize: 72, letterSpacing: -2, lineHeight: 1.1, marginTop: 10 }}>A draw anyone can verify</div>
          <OtherToken what="its prize" />
        </div>
      </Frame>
    );
  }

  const label =
    data.state === "missing" ? `Draw #${data.round} · ${data.circle}` : data.round === null ? "LuckySave" : `Draw #${data.round}`;
  return (
    <Frame mark={assets.mark} background={assets.winBackground} footer={footer}>
      <div style={{ display: "flex", flexDirection: "column", maxWidth: 940 }}>
        <div style={{ fontSize: 34, color: C.muted }}>{label}</div>
        <div style={{ fontSize: 88, letterSpacing: -2, lineHeight: 1.1, marginTop: 10 }}>
          {data.state === "missing" ? "Not drawn yet" : "Prize draws anyone can verify"}
        </div>
        <div style={{ fontSize: 32, color: C.muted, marginTop: 18 }}>
          Save together, and one saver wins each sponsor-funded prize. Every draw is recorded on Solana.
        </div>
      </div>
    </Frame>
  );
}

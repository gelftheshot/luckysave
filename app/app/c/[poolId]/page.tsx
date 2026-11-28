import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { JoinQr } from "@/components/JoinQr";
import { circleUrl, publicOrigin } from "@/lib/actions/urls";
import { parsePoolId } from "@/lib/circles";
import { circleNameForPreview } from "@/lib/server/circle";
import { CircleClient } from "./circle-client";

// /c/<id> is also the circle's blink link: /actions.json maps it to /api/actions/join?pool=<id>
// for blink clients. People (WhatsApp, X without a blink client) land on this page.
//
// Each circle's page is rendered on its first visit and then served from the cache (ISR). Only link
// previews need the server (the circle's name, read from chain with a short timeout); the page itself
// loads the circle in the browser, so no visitor waits for an RPC call on the server. A minute keeps a
// brand-new circle's preview from showing "Circle #<id>" for long if the RPC didn't see it yet.
export const revalidate = 60;

export async function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ poolId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const poolId = parsePoolId((await params).poolId);
  if (poolId === null) return { title: "Circle not found" };
  const name = await circleNameForPreview(poolId);
  const label = name ?? `Circle #${poolId}`;
  const title = `Join ${label} on LuckySave`;
  const description =
    "A prize-linked savings circle on Solana devnet, with test tokens. Save together, withdraw while the circle is open, and one saver wins each draw's prize. Your deposit is never used for prizes.";
  // No `images` here: opengraph-image.tsx and twitter-image.tsx next to this page draw the circle's
  // live prize pot, savers and next draw, and Next only uses them when the page sets no images itself.
  return {
    title: label,
    description,
    openGraph: { title, description, url: `/c/${poolId}`, siteName: "LuckySave", type: "website" },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function CircleRoute({ params }: Props) {
  const poolId = parsePoolId((await params).poolId);
  if (poolId === null) notFound();
  // The QR code always points at the public site, so a phone can open it even from a local build.
  const joinUrl = circleUrl(publicOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL), poolId);
  return <CircleClient poolId={poolId.toString()} qr={<JoinQr url={joinUrl} poolId={poolId.toString()} />} />;
}

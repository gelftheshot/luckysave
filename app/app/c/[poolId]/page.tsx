import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { CirclePage } from "@/components/CircleView";
import { parsePoolId } from "@/lib/circles";
import { circleNameForPreview } from "@/lib/server/circle";

// /c/<id> is also the circle's blink link: /actions.json maps it to /api/actions/join?pool=<id>
// for blink clients. People (WhatsApp, X without a blink client) land on this page.

type Props = {
  params: Promise<{ poolId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

async function siteOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const poolId = parsePoolId((await params).poolId);
  if (poolId === null) return { title: "Circle not found" };
  const [name, origin] = await Promise.all([circleNameForPreview(poolId), siteOrigin()]);
  const label = name ?? `Circle #${poolId}`;
  const title = `Join ${label} on LuckySave`;
  const description =
    "Save in dollars together, withdraw anytime, and one saver wins the prize at each draw. Deposits are never used for prizes.";
  const image = { url: `${origin}/blinks/luckysave-join.png`, width: 1024, height: 1024, alt: "LuckySave" };
  return {
    title: label,
    description,
    openGraph: { title, description, url: `${origin}/c/${poolId}`, siteName: "LuckySave", type: "website", images: [image] },
    twitter: { card: "summary", title, description, images: [image.url] },
  };
}

export default async function CircleRoute({ params, searchParams }: Props) {
  const poolId = parsePoolId((await params).poolId);
  if (poolId === null) notFound();
  const created = (await searchParams).created === "1";
  return <CirclePage poolId={poolId.toString()} created={created} />;
}

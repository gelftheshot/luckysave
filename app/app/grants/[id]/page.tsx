import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GrantView } from "@/components/GrantView";
import { isAppMint, isMockMode } from "@/lib/config";
import { fetchFairDraw, parseFairDrawAddress, type FairDrawView } from "@/lib/fair";
import { describeGrants, grantTitle } from "@/lib/fairView";
import { serverConnection } from "@/lib/server/chain";

// /grants/<address> is also the draw's Apply blink: /actions.json maps it to /api/actions/apply?draw=<address>
// for blink clients. People land on this page, which reads the draw in the browser. Only link previews need
// the server (the draw's name and offer, read from chain with a short timeout), so each page is rendered on
// its first visit and then served from the cache for a minute.
export const revalidate = 60;

export async function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ id: string }> };

/** The draw for a link preview, or null on any failure, in demo mode, or after `timeoutMs`. */
async function drawForPreview(id: string, timeoutMs = 2_500): Promise<FairDrawView | null> {
  const address = parseFairDrawAddress(id);
  if (!address || isMockMode) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    return await Promise.race([fetchFairDraw(serverConnection(), address), timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  if (!parseFairDrawAddress(id)) return { title: "Grant draw not found" };
  const draw = await drawForPreview(id);
  const label = draw ? grantTitle(draw) : "Grant draw";
  // Amounts read as dollars, so a draw with a token other than LuckySave's test dollars gets none.
  if (draw && !isAppMint(draw.mint)) {
    const description =
      "A grant draw on Solana devnet that pays in a token other than LuckySave's test dollars, so LuckySave shows no amounts for it. Its applicant list and pick are public, and anyone can verify them in the browser.";
    return {
      title: label,
      description,
      openGraph: { title: label, description, url: `/grants/${id}`, siteName: "LuckySave", type: "website" },
      twitter: { card: "summary_large_image", title: label, description },
    };
  }
  const offer = draw ? `${describeGrants(draw)}. ` : "";
  const title = draw ? `Apply: ${label}` : "Apply for a grant on LuckySave";
  const description = `${offer}Fair Grants on Solana devnet, with test dollars: the applicant list is locked before any random number exists, the program picks and pays the recipients, and anyone can verify it in the browser.`;
  return {
    title: label,
    description,
    openGraph: { title, description, url: `/grants/${id}`, siteName: "LuckySave", type: "website" },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function GrantRoute({ params }: Props) {
  const address = parseFairDrawAddress((await params).id);
  if (!address) notFound();
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
      <GrantView address={address.toBase58()} />
    </div>
  );
}

import type { Metadata } from "next";
import type { ReactNode } from "react";

// The draw page itself is a client component, so its title comes from here.
export async function generateMetadata({ params }: { params: Promise<{ round: string }> }): Promise<Metadata> {
  const { round } = await params;
  if (!/^\d{1,10}$/.test(round) || Number(round) < 1) return { title: "Draw not found" };
  return {
    title: `Draw #${Number(round)}`,
    description: `Draw #${Number(round)} of LuckySave's main circle on Solana devnet: the prize, the winner, and a button that recomputes the winner in your browser.`,
  };
}

export default function DrawLayout({ children }: { children: ReactNode }) {
  return children;
}

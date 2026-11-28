import type { Metadata } from "next";
import type { ReactNode } from "react";

// The draw page itself is a client component, so its title comes from here.
export async function generateMetadata({ params }: { params: Promise<{ round: string }> }): Promise<Metadata> {
  const { round } = await params;
  return { title: /^\d{1,10}$/.test(round) && Number(round) >= 1 ? `Draw #${Number(round)}` : "Draw not found" };
}

export default function DrawLayout({ children }: { children: ReactNode }) {
  return children;
}

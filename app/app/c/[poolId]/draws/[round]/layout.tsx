import type { Metadata } from "next";
import type { ReactNode } from "react";

// The draw page itself is a client component, so its title comes from here.
export async function generateMetadata({ params }: { params: Promise<{ poolId: string; round: string }> }): Promise<Metadata> {
  const { poolId, round } = await params;
  const valid = /^\d{1,10}$/.test(round) && Number(round) >= 1 && /^\d{1,20}$/.test(poolId);
  return { title: valid ? `Draw #${Number(round)} · Circle #${poolId}` : "Draw not found" };
}

export default function CircleDrawLayout({ children }: { children: ReactNode }) {
  return children;
}

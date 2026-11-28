"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { DrawDetail } from "@/components/Draws";

export default function DrawPage() {
  const params = useParams<{ round: string }>();
  const raw = params?.round ?? "";
  const round = /^\d+$/.test(raw) && Number(raw) >= 1 && Number(raw) <= 0xffffffff ? Number(raw) : null;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
      <Link href="/draws" className="text-sm font-semibold text-brand hover:underline">
        ← All draws
      </Link>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">{round ? `Draw #${round}` : "Draw not found"}</h1>
      <div className="mt-6">{round ? <DrawDetail round={round} /> : <p className="text-muted">That isn&apos;t a valid draw number.</p>}</div>
    </div>
  );
}

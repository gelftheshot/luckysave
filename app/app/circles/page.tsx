import type { Metadata } from "next";
import Link from "next/link";
import { CirclesList } from "@/components/Circles";
import { StatsStrip } from "@/components/StatsStrip";

export const metadata: Metadata = {
  title: "Prize circles",
  description:
    "Save together with family, friends or your savings club on Solana devnet. Every circle has its own prize pot and draws anyone can verify; your deposit is never used for prizes.",
};

export default function CirclesPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Prize circles</h1>
          <p className="mt-2 max-w-xl text-muted">
            Save together with family, friends or your savings club. Each circle has its own prize pot and its own draws,
            and your deposit is never used for prizes.
          </p>
        </div>
        <div className="flex shrink-0 flex-col gap-1.5 sm:items-end">
          <Link
            href="/circles/new"
            className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-brand px-5 font-semibold text-white hover:bg-brand-deep"
          >
            Start a circle
          </Link>
          <p className="text-xs text-muted sm:max-w-56 sm:text-right">
            Creating a circle requires Phantom. Google users can join supported circles.
          </p>
        </div>
      </div>
      <div className="mt-6">
        <StatsStrip />
      </div>
      <div className="mt-8">
        <CirclesList />
      </div>
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { CirclesList } from "@/components/Circles";

export const metadata: Metadata = {
  title: "Prize circles",
  description: "Save together with family, friends or your savings club. Every circle has its own prize pot and draws anyone can re-check.",
};

export default function CirclesPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Prize circles</h1>
          <p className="mt-2 max-w-xl text-muted">
            Save together with family, friends or your savings club. Each circle has its own prize pot and its own draws,
            and deposits are never used for prizes.
          </p>
        </div>
        <Link
          href="/circles/new"
          className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-2xl bg-brand px-5 font-semibold text-white hover:bg-brand-deep"
        >
          Start a circle
        </Link>
      </div>
      <div className="mt-8">
        <CirclesList />
      </div>
    </div>
  );
}

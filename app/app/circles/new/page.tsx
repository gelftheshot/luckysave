import type { Metadata } from "next";
import Link from "next/link";
import { CreateCircleForm } from "@/components/CreateCircle";

export const metadata: Metadata = {
  title: "Start a circle",
  description: "Start a prize-linked savings circle for your family, friends or club.",
};

export default function NewCirclePage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:py-12">
      <Link href="/circles" className="text-sm font-semibold text-brand hover:underline">
        ← All circles
      </Link>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Start a prize circle</h1>
      <p className="mt-2 text-muted">
        A circle is a shared savings pot with its own prize. Everyone saves in dollars and can withdraw anytime, deposits
        are never used for prizes, and one saver wins the prize at each draw.
      </p>
      <div className="mt-8">
        <CreateCircleForm />
      </div>
    </div>
  );
}

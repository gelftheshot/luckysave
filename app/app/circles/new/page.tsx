import type { Metadata } from "next";
import Link from "next/link";
import { CreateCircleForm } from "@/components/CreateCircle";

export const metadata: Metadata = {
  title: "Start a circle",
  description:
    "Start a prize-linked savings circle on Solana devnet for your family, friends or club, and invite them with one link. Creating a circle requires Phantom.",
};

export default function NewCirclePage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:py-12">
      <Link href="/circles" className="text-sm font-semibold text-brand hover:underline">
        ← All circles
      </Link>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Start a prize circle</h1>
      <p className="mt-2 text-muted">
        A circle is a shared savings pot with its own prize. Savers withdraw while the circle is open (saving and
        withdrawals pause during a draw), their deposits are never used for prizes, and one saver wins the prize at each
        draw.
      </p>
      <div className="mt-8">
        <CreateCircleForm />
      </div>
    </div>
  );
}

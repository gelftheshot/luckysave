import type { Metadata } from "next";
import { DrawsList } from "@/components/Draws";

export const metadata: Metadata = {
  title: "Past draws",
  description:
    "Every LuckySave draw on Solana devnet, with its prize and winner. Open one to recompute the winner in your browser from the public record.",
};

export default function DrawsPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Past draws</h1>
      <p className="mt-2 text-muted">
        Every draw is recorded publicly. Open one to recompute the winner in your browser and check that it matches the
        published rule.
      </p>
      <div className="mt-6">
        <DrawsList />
      </div>
    </div>
  );
}

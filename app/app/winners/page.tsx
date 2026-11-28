import type { Metadata } from "next";
import { WinnersWall } from "@/components/WinnersWall";

export const metadata: Metadata = {
  title: "Winners",
  description:
    "Recent LuckySave winners in every prize circle. Each draw is recorded on Solana, and anyone can verify it in their browser. Prizes are sponsor-funded; deposits are never used for prizes.",
};

export default function WinnersPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:py-12">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Winners</h1>
      <p className="mt-2 max-w-2xl text-muted">
        Every prize goes to a saver through a draw anyone can verify. Open a win to re-run its draw in your browser, or
        share it: the link shows exactly how the winner was picked.
      </p>
      <div className="mt-6">
        <WinnersWall />
      </div>
    </div>
  );
}

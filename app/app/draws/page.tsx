import type { Metadata } from "next";
import { DrawsList } from "@/components/Draws";

export const metadata: Metadata = { title: "Past draws" };

export default function DrawsPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Past draws</h1>
      <p className="mt-2 text-muted">
        Every draw is recorded publicly. Open one to check, step by step, that the winner was picked fairly.
      </p>
      <div className="mt-6">
        <DrawsList />
      </div>
    </div>
  );
}

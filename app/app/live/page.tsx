import type { Metadata } from "next";
import { ActivityFeed } from "@/components/ActivityFeed";
import { LiveDraw } from "@/components/LiveDraw";

export const metadata: Metadata = { title: "Live draw" };

export default function LivePage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:py-12">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Live draw</h1>
      <p className="mt-2 text-muted">Watch the next draw happen in real time, then check it yourself.</p>
      <div className="mt-6">
        <LiveDraw />
      </div>
      <div className="mt-6">
        <ActivityFeed limit={12} />
      </div>
    </div>
  );
}

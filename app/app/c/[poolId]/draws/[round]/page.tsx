"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { DrawDetail } from "@/components/Draws";
import { CircleProvider } from "@/lib/circle-context";
import { circlePath, parsePoolId } from "@/lib/circles";

/** /c/<id>/draws/<round>: one draw of a circle, with "Verify this draw". */
export default function CircleDrawPage() {
  const params = useParams<{ poolId: string; round: string }>();
  const poolId = parsePoolId(params?.poolId);
  const raw = params?.round ?? "";
  const round = /^\d+$/.test(raw) && Number(raw) >= 1 && Number(raw) <= 0xffffffff ? Number(raw) : null;

  if (poolId === null) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
        <h1 className="text-3xl font-semibold tracking-tight">Circle not found</h1>
        <Link href="/circles" className="mt-3 inline-block font-semibold text-brand hover:underline">
          Browse circles
        </Link>
      </div>
    );
  }

  return (
    <CircleProvider poolId={poolId}>
      <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
        <Link href={circlePath(poolId)} className="text-sm font-semibold text-brand hover:underline">
          ← Back to the circle
        </Link>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">{round ? `Draw #${round}` : "Draw not found"}</h1>
        <div className="mt-6">{round ? <DrawDetail round={round} /> : <p className="text-muted">That isn&apos;t a valid draw number.</p>}</div>
      </div>
    </CircleProvider>
  );
}

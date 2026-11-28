"use client";

import Link from "next/link";
import { usePool } from "@/lib/hooks";
import { formatUsd, shortAddress } from "@/lib/format";
import { Countdown } from "./Countdown";
import { Card, Label, Skeleton } from "./ui";

export function PoolUnavailable({ error }: { error?: unknown }) {
  return (
    <Card>
      <p className="font-semibold">{error ? "We couldn't reach the savings pool right now." : "The savings pool isn't open on this network yet."}</p>
      <p className="mt-1 text-sm text-muted">
        {error ? "Check your connection; we'll keep trying." : "Once it is set up, the prize and countdown appear here."}
      </p>
    </Card>
  );
}

/** Live pool numbers for the landing page: prize pot, countdown, total saved, savers. */
export function PoolStats() {
  const { data: pool, error } = usePool();

  if (pool === null || (error && !pool)) return <PoolUnavailable error={error} />;

  return (
    <Card flush className="overflow-hidden">
      <div className="bg-gold-soft px-5 py-6 sm:px-7">
        <Label>This week&apos;s prize</Label>
        {pool ? (
          <p className="num mt-1 text-5xl font-semibold text-gold sm:text-6xl">{formatUsd(pool.prizePot)}</p>
        ) : (
          <Skeleton className="mt-2 h-14 w-48" />
        )}
        <p className="mt-2 text-sm text-gold/90">Paid from the interest on everyone&apos;s savings. Nobody loses a cent.</p>
      </div>
      <div className="px-5 py-6 sm:px-7">
        <Label>{pool?.status === "drawing" ? "The draw is happening" : "Next draw in"}</Label>
        <div className="mt-2">
          {!pool ? (
            <Skeleton className="h-14 w-56" />
          ) : pool.status === "drawing" ? (
            <Link href="/live" className="inline-flex animate-glow items-center gap-2 rounded-2xl bg-ink px-4 py-3 font-semibold text-white">
              Watch it live →
            </Link>
          ) : (
            <Countdown target={pool.nextDrawAt} />
          )}
        </div>
        <dl className="mt-6 grid grid-cols-3 gap-3 border-t border-line pt-5">
          <div>
            <dt className="text-xs font-medium text-muted">Total saved</dt>
            <dd className="num mt-1 text-lg font-semibold sm:text-2xl">{pool ? formatUsd(pool.totalPrincipal, { cents: false, compact: true }) : <Skeleton className="h-6 w-16" />}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted">Savers</dt>
            <dd className="num mt-1 text-lg font-semibold sm:text-2xl">{pool ? pool.savers.length : <Skeleton className="h-6 w-10" />}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted">Last prize</dt>
            <dd className="num mt-1 text-lg font-semibold sm:text-2xl">
              {pool ? (pool.round > 0 ? formatUsd(pool.lastPrize, { cents: false }) : "—") : <Skeleton className="h-6 w-14" />}
            </dd>
          </div>
        </dl>
        {pool && pool.round > 0 && (
          <p className="mt-4 text-sm text-muted">
            Draw #{pool.round} was won by saver {shortAddress(pool.lastWinner)}.{" "}
            <Link href={`/draws/${pool.round}`} className="font-semibold text-brand hover:underline">
              Check it was fair
            </Link>
          </p>
        )}
      </div>
    </Card>
  );
}

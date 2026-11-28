"use client";

import Link from "next/link";
import { useCircle } from "@/lib/circle-context";
import { describeInterval, prizeLabel } from "@/lib/circles";
import { usePool } from "@/lib/hooks";
import { formatUsd, formatUsdShort, shortAddress } from "@/lib/format";
import { useSession } from "@/lib/session";
import { Countdown } from "./Countdown";
import { Card, Label, Skeleton } from "./ui";

export function PoolUnavailable({ error }: { error?: unknown }) {
  const { featured } = useCircle();
  return (
    <Card>
      <p className="font-semibold">
        {error
          ? "We couldn't reach this savings circle right now."
          : featured
            ? "The savings pool isn't open on this network yet."
            : "This circle doesn't exist on this network."}
      </p>
      <p className="mt-1 text-sm text-muted">
        {error
          ? "Check your connection; we'll keep trying."
          : featured
            ? "Once it is set up, the prize and countdown appear here."
            : "Check the link, or browse all circles."}
      </p>
    </Card>
  );
}

/** Live numbers of the circle in context: prize pot, countdown, total saved, savers. */
export function PoolStats() {
  const { data: pool, error } = usePool();
  const { paths, featured } = useCircle();
  const { session } = useSession();

  if (pool === null || (error && !pool)) return <PoolUnavailable error={error} />;

  return (
    <Card flush className="overflow-hidden">
      <div className="bg-gold-soft px-5 py-6 sm:px-7">
        <Label>{pool ? prizeLabel(pool.drawIntervalSecs) : "Prize"}</Label>
        {pool ? (
          <p className="num mt-1 text-5xl font-semibold text-gold sm:text-6xl">{formatUsd(pool.prizePot)}</p>
        ) : (
          <Skeleton className="mt-2 h-14 w-48" />
        )}
        <p className="mt-2 text-sm text-gold/90">
          Sponsor-funded on devnet; on mainnet it comes from the interest on everyone&apos;s savings. Deposits are never used
          for prizes.
        </p>
      </div>
      <div className="px-5 py-6 sm:px-7">
        <Label>{pool?.status === "drawing" ? "The draw is happening" : "Next draw in"}</Label>
        <div className="mt-2">
          {!pool ? (
            <Skeleton className="h-14 w-56" />
          ) : pool.status === "drawing" ? (
            <Link href={paths.live} className="inline-flex animate-glow items-center gap-2 rounded-2xl bg-ink px-4 py-3 font-semibold text-white">
              Watch it live →
            </Link>
          ) : (
            <Countdown
              target={pool.nextDrawAt}
              doneLabel={
                pool.totalPrincipal === BigInt(0) ? (
                  "Waiting for savers"
                ) : pool.prizePot === BigInt(0) ? (
                  "Waiting for a prize"
                ) : (
                  <Link href={paths.live} className="text-brand hover:underline">
                    The draw is ready to run →
                  </Link>
                )
              }
            />
          )}
        </div>
        {pool && (
          <p className="mt-2 text-sm text-muted">
            Draws {describeInterval(pool.drawIntervalSecs)}
            {featured ? " on this devnet demo" : ""}.
          </p>
        )}
        <dl className="mt-6 grid grid-cols-3 gap-3 border-t border-line pt-5">
          <div>
            <dt className="text-xs font-medium text-muted">Total saved</dt>
            <dd className="num mt-1 text-lg font-semibold sm:text-2xl">{pool ? formatUsdShort(pool.totalPrincipal) : <Skeleton className="h-6 w-16" />}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted">Savers</dt>
            <dd className="num mt-1 text-lg font-semibold sm:text-2xl">{pool ? pool.savers.length : <Skeleton className="h-6 w-10" />}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted">Last prize</dt>
            <dd className="num mt-1 text-lg font-semibold sm:text-2xl">
              {pool ? (pool.round > 0 ? formatUsdShort(pool.lastPrize) : "—") : <Skeleton className="h-6 w-14" />}
            </dd>
          </div>
        </dl>
        {pool && pool.round > 0 && (
          <p className="mt-4 text-sm text-muted">
            Draw #{pool.round} was won by {session?.address === pool.lastWinner ? "you" : `saver ${shortAddress(pool.lastWinner)}`}.{" "}
            <Link href={paths.draw(pool.round)} className="font-semibold text-brand hover:underline">
              Check it was fair
            </Link>
          </p>
        )}
      </div>
    </Card>
  );
}

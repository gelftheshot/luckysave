"use client";

import Link from "next/link";
import { useState } from "react";
import { useSWRConfig } from "swr";
import { useCircle } from "@/lib/circle-context";
import { describeInterval, prizeLabel } from "@/lib/circles";
import { usePool } from "@/lib/hooks";
import { formatUsd, formatUsdShort, shortAddress } from "@/lib/format";
import { useSession } from "@/lib/session";
import { Countdown } from "./Countdown";
import { Button, Card, cx, Label, Skeleton } from "./ui";

/** Asks every live read on the page (circle, balances, draws) again. */
function useRetryAll() {
  const { mutate } = useSWRConfig();
  const [busy, setBusy] = useState(false);
  async function retry() {
    setBusy(true);
    try {
      await mutate(() => true);
    } finally {
      setBusy(false);
    }
  }
  return { busy, retry };
}

/** A read failed and nothing was loaded before it: say so, and offer to try again. */
export function PoolUnavailable({ error }: { error?: unknown }) {
  const { featured } = useCircle();
  const { busy, retry } = useRetryAll();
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
          ? "The network may be busy. Your savings are not affected."
          : featured
            ? "Once it is set up, the prize and countdown appear here."
            : "Check the link you were sent, or browse the circles."}
      </p>
      {error ? (
        <Button variant="secondary" className="mt-4 min-h-11 px-4 text-sm" busy={busy} onClick={() => void retry()}>
          Try again
        </Button>
      ) : (
        !featured && (
          <Link href="/circles" className="mt-4 inline-block font-semibold text-brand hover:underline">
            Browse circles
          </Link>
        )
      )}
    </Card>
  );
}

/** A refresh failed but older numbers are still on screen: say they may be out of date. */
export function StaleDataNotice({ className }: { className?: string }) {
  const { busy, retry } = useRetryAll();
  return (
    <div
      role="status"
      className={cx(
        "flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-2xl border border-gold/25 bg-gold-soft px-4 py-2 text-sm text-ink",
        className,
      )}
    >
      <span>Connection interrupted — showing the last loaded data.</span>
      <button
        type="button"
        onClick={() => void retry()}
        disabled={busy}
        className="min-h-9 font-semibold text-brand underline-offset-2 hover:underline disabled:text-muted"
      >
        {busy ? "Trying…" : "Try again"}
      </button>
    </div>
  );
}

/** Live numbers of the circle in context: prize pot, countdown, total saved, savers. Loads in the browser. */
export function PoolStats() {
  const { data: pool, error } = usePool();
  const { paths, featured } = useCircle();
  const { session } = useSession();

  if (pool === null || (error && !pool)) return <PoolUnavailable error={error} />;

  return (
    <Card flush className="overflow-hidden">
      {error && pool && <StaleDataNotice className="m-3 mb-0" />}
      <div className="bg-gold-soft px-4 py-6 min-[400px]:px-5 sm:px-7">
        <Label>{pool ? prizeLabel(pool.drawIntervalSecs) : "Prize"}</Label>
        {pool ? (
          <p className="num mt-1 break-words text-4xl font-semibold text-gold min-[400px]:text-5xl sm:text-6xl">
            {formatUsd(pool.prizePot)}
          </p>
        ) : (
          <Skeleton className="mt-2 h-12 w-44 max-w-full sm:h-14" />
        )}
        <p className="mt-2 text-sm text-gold/90">
          Demo prize funded separately with test tokens; your deposit is never used for prizes. Lending yield is planned.
        </p>
      </div>
      <div className="px-4 py-6 min-[400px]:px-5 sm:px-7">
        <Label>{pool?.status === "drawing" ? "The draw is happening" : "Next draw in"}</Label>
        <div className="mt-2">
          {!pool ? (
            <Skeleton className="h-12 w-56 max-w-full sm:h-14" />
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
        {pool ? (
          <p className="mt-2 text-sm text-muted">
            Draws {describeInterval(pool.drawIntervalSecs)}
            {featured ? " on this devnet demo" : ""}.
          </p>
        ) : (
          <Skeleton className="mt-3 h-4 w-48 max-w-full" />
        )}
        <dl className="mt-6 grid grid-cols-3 gap-3 border-t border-line pt-5">
          <div className="min-w-0">
            <dt className="text-xs font-medium text-muted">Total saved</dt>
            <dd className="num mt-1 truncate text-lg font-semibold sm:text-2xl">
              {pool ? formatUsdShort(pool.totalPrincipal) : <Skeleton className="h-6 w-16 max-w-full" />}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs font-medium text-muted">Savers</dt>
            <dd className="num mt-1 text-lg font-semibold sm:text-2xl">{pool ? pool.savers.length : <Skeleton className="h-6 w-10" />}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs font-medium text-muted">Last prize</dt>
            <dd className="num mt-1 truncate text-lg font-semibold sm:text-2xl">
              {pool ? (pool.round > 0 ? formatUsdShort(pool.lastPrize) : "—") : <Skeleton className="h-6 w-14 max-w-full" />}
            </dd>
          </div>
        </dl>
        {pool && pool.round > 0 && (
          <p className="mt-4 text-sm text-muted">
            Draw #{pool.round} was won by {session?.address === pool.lastWinner ? "you" : `saver ${shortAddress(pool.lastWinner)}`}.{" "}
            <Link href={paths.draw(pool.round)} className="font-semibold text-brand hover:underline">
              Check the draw calculation
            </Link>
          </p>
        )}
      </div>
    </Card>
  );
}

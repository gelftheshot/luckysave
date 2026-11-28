"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { circlePath, circleTitle, describeInterval } from "@/lib/circles";
import { isMockMode } from "@/lib/config";
import { MAX_SAVERS } from "@/lib/constants";
import { formatCountdown, formatUsd, formatUsdShort, shortAddress } from "@/lib/format";
import { useAppConfig, useCircles, useNowSecs } from "@/lib/hooks";
import { POOL_ADDRESS, type PoolView } from "@/lib/program";
import { useSession } from "@/lib/session";
import { Badge, Button, Card, cx, Skeleton } from "./ui";

/** The featured circle first, then the busiest: most saved, then the biggest prize. */
export function sortCircles(circles: PoolView[], featured: string): PoolView[] {
  return [...circles].sort((a, b) => {
    if ((a.address === featured) !== (b.address === featured)) return a.address === featured ? -1 : 1;
    if (a.totalPrincipal !== b.totalPrincipal) return a.totalPrincipal > b.totalPrincipal ? -1 : 1;
    if (a.prizePot !== b.prizePot) return a.prizePot > b.prizePot ? -1 : 1;
    return a.address < b.address ? -1 : 1;
  });
}

function NextDraw({ pool }: { pool: PoolView }) {
  const now = useNowSecs();
  if (pool.status === "drawing") return <span className="text-gold">Drawing now</span>;
  if (!now) return <Skeleton className="h-5 w-14" />;
  if (pool.nextDrawAt > now) return <>{formatCountdown(pool.nextDrawAt - now)}</>;
  // The countdown is over, but start_draw also needs savers and a prize.
  if (pool.totalPrincipal === BigInt(0)) return <span className="text-muted">Needs savers</span>;
  if (pool.prizePot === BigInt(0)) return <span className="text-muted">Needs a prize</span>;
  return <span className="text-brand">Due now</span>;
}

type RowProps = { pool: PoolView; featured: boolean; mine: boolean; me: string | null; googleOk: boolean | null };

function CircleRow({ pool, featured, mine, me, googleOk }: RowProps) {
  return (
    <li>
      <Link
        href={circlePath(pool.poolId)}
        className="block rounded-3xl border border-line bg-card p-5 shadow-sm transition-colors hover:border-ink/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand sm:p-6"
      >
        <div className="flex flex-col gap-3 min-[420px]:flex-row min-[420px]:items-start min-[420px]:justify-between min-[420px]:gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {featured && <Badge tone="brand">Featured</Badge>}
              {mine && <Badge tone="gold">Yours</Badge>}
              {googleOk === true && <Badge>Google sign-in</Badge>}
            </div>
            <h2 className="mt-2 break-words text-lg font-semibold leading-snug sm:text-xl">{circleTitle(pool)}</h2>
            <p className="mt-1 text-sm text-muted">
              Draws {describeInterval(pool.drawIntervalSecs)} · started by {mine ? "you" : shortAddress(pool.creator)}
            </p>
          </div>
          <div className="shrink-0 min-[420px]:text-right">
            <p className="text-xs font-medium text-muted">Prize pot</p>
            <p className="num text-2xl font-semibold text-gold sm:text-3xl">{formatUsd(pool.prizePot, { cents: pool.prizePot < BigInt(100_000_000) })}</p>
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-line pt-4">
          <div>
            <dt className="text-xs font-medium text-muted">Savers</dt>
            <dd className="num mt-0.5 font-semibold">
              {pool.savers.length}
              <span className="font-normal text-muted"> / {MAX_SAVERS}</span>
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted">Saved</dt>
            <dd className="num mt-0.5 font-semibold">{formatUsdShort(pool.totalPrincipal)}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted">Next draw</dt>
            <dd className="num mt-0.5 font-semibold">
              <NextDraw pool={pool} />
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-sm text-muted">
          {pool.round > 0 ? (
            <>
              Draw #{pool.round}: <span className="num font-semibold text-gold">{formatUsdShort(pool.lastPrize)}</span> won by{" "}
              {me !== null && pool.lastWinner === me ? "you" : shortAddress(pool.lastWinner)}
            </>
          ) : (
            "No draws yet"
          )}
        </p>
        <p className="mt-1 break-all font-mono text-[11px] text-muted">Circle #{pool.poolId.toString()}</p>
      </Link>
    </li>
  );
}

type Filter = "all" | "mine";

/** /circles: every prize circle on the program, featured first. */
export function CirclesList() {
  const { data: circles, error, isLoading, mutate } = useCircles();
  const { data: appConfig } = useAppConfig();
  const { session } = useSession();
  const [filter, setFilter] = useState<Filter>("all");

  const featured = POOL_ADDRESS.toBase58();
  const sorted = useMemo(() => sortCircles(circles ?? [], featured), [circles, featured]);
  const me = session?.address ?? null;
  const mineCount = me ? sorted.filter((c) => c.creator === me).length : 0;
  const shown = filter === "mine" && me ? sorted.filter((c) => c.creator === me) : sorted;
  const googleOk = (pool: PoolView) => (appConfig ? appConfig.relayer !== null && pool.relayer === appConfig.relayer : null);

  return (
    <div className="flex flex-col gap-4">
      {mineCount > 0 && (
        <div className="flex gap-1 self-start rounded-2xl bg-white p-1 shadow-sm" role="tablist" aria-label="Which circles">
          {(["all", "mine"] as const).map((f) => (
            <button
              key={f}
              role="tab"
              aria-selected={filter === f}
              onClick={() => setFilter(f)}
              className={cx(
                "min-h-10 rounded-xl px-4 text-sm font-semibold transition-colors",
                filter === f ? "bg-ink text-white" : "text-muted hover:text-ink",
              )}
            >
              {f === "all" ? `All circles (${sorted.length})` : `Started by you (${mineCount})`}
            </button>
          ))}
        </div>
      )}

      {isLoading && !circles && (
        <ul className="flex flex-col gap-3" aria-label="Loading circles">
          {[0, 1, 2].map((i) => (
            <li key={i}>
              <Card>
                <Skeleton className="h-6 w-48" />
                <Skeleton className="mt-3 h-4 w-64" />
                <Skeleton className="mt-5 h-10 w-full" />
              </Card>
            </li>
          ))}
        </ul>
      )}

      {error && !circles && (
        <Card>
          <p className="font-semibold">We couldn&apos;t load the circles right now.</p>
          <p className="mt-1 text-sm text-muted">The network may be busy. Your savings are not affected.</p>
          <Button variant="secondary" className="mt-4 min-h-10 px-4 text-sm" onClick={() => void mutate()}>
            Try again
          </Button>
        </Card>
      )}

      {circles && shown.length === 0 && (
        <Card className="text-center">
          <p className="text-lg font-semibold">No circles yet</p>
          <p className="mt-1 text-sm text-muted">Start the first one for your family, friends or savings club.</p>
          <Link
            href="/circles/new"
            className="mt-5 inline-flex min-h-11 items-center rounded-2xl bg-brand px-5 font-semibold text-white hover:bg-brand-deep"
          >
            Start a circle
          </Link>
        </Card>
      )}

      {shown.length > 0 && (
        <ul className="flex flex-col gap-3">
          {shown.map((pool) => (
            <CircleRow
              key={pool.address}
              pool={pool}
              featured={pool.address === featured}
              mine={me !== null && pool.creator === me}
              me={me}
              googleOk={googleOk(pool)}
            />
          ))}
        </ul>
      )}

      {circles && circles.some((c) => c.round > 0) && (
        <Link href="/winners" className="self-start text-sm font-semibold text-brand hover:underline">
          See the latest winners in every circle →
        </Link>
      )}

      <p className="text-xs leading-relaxed text-muted">
        Anyone can start a circle. Names are chosen by each circle&apos;s creator and aren&apos;t checked, so two circles can
        share a name: the circle number in an invite link is what identifies it.
        {isMockMode && " Demo mode: these are sample circles."}
      </p>
    </div>
  );
}

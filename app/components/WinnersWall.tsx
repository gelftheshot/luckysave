"use client";

import Link from "next/link";
import useSWR from "swr";
import { useConnection } from "@solana/wallet-adapter-react";
import { useCircle } from "@/lib/circle-context";
import { circleTitle, describeInterval } from "@/lib/circles";
import { isMockMode } from "@/lib/config";
import { formatCountdown, formatUsdShort, shortAddress } from "@/lib/format";
import { useCircles, useDraws, useNowSecs, usePool } from "@/lib/hooks";
import { demoDraws } from "@/lib/mock";
import { POOL_ADDRESS, type PoolView } from "@/lib/program";
import { useSession } from "@/lib/session";
import { fetchRecentWins, timeAgo, winsFromDraws, winsKey, winTotals, type Win } from "@/lib/winners";
import { WinnerCard } from "./WinnerCard";
import { Button, Card, Skeleton } from "./ui";

/**
 * The newest draws of every circle. Draw records never change, so the list is
 * fetched again only when a circle's round moves on (the circles list is
 * polled every 30 seconds).
 */
function useRecentWins() {
  const { connection } = useConnection();
  const circles = useCircles();
  const list = circles.data;
  const wins = useSWR<Win[]>(
    list ? (isMockMode ? ["demo:wins", winsKey(list)] : ["wins", winsKey(list), connection.rpcEndpoint]) : null,
    async () => {
      if (isMockMode) {
        const entries = await Promise.all(list!.map(async (circle) => ({ circle, draws: await demoDraws(circle.address) })));
        return winsFromDraws(entries);
      }
      return fetchRecentWins(connection, list!);
    },
    { keepPreviousData: true, revalidateOnFocus: false },
  );
  return {
    circles: list,
    wins: wins.data,
    failed: (!list && Boolean(circles.error)) || (!wins.data && Boolean(wins.error)),
    retry: () => {
      void circles.mutate();
      void wins.mutate();
    },
  };
}

/** /winners: recent winners across all circles, each with a shareable proof card. */
export function WinnersWall() {
  const { circles, wins, failed, retry } = useRecentWins();
  const { session } = useSession();

  if (failed) {
    return (
      <Card>
        <p className="font-semibold">We couldn&apos;t load the winners right now.</p>
        <p className="mt-1 text-sm text-muted">The network may be busy. Every draw stays recorded on Solana.</p>
        <Button variant="secondary" className="mt-4 min-h-10 px-4 text-sm" onClick={retry}>
          Try again
        </Button>
      </Card>
    );
  }

  if (!wins) {
    return (
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Loading winners">
        {[0, 1, 2].map((i) => (
          <li key={i}>
            <Card>
              <Skeleton className="h-4 w-24" />
              <Skeleton className="mt-3 h-10 w-32" />
              <Skeleton className="mt-3 h-4 w-full" />
              <Skeleton className="mt-5 h-10 w-full" />
            </Card>
          </li>
        ))}
      </ul>
    );
  }

  if (wins.length === 0) return <NoWinnersYet circles={circles ?? []} />;

  const totals = winTotals(wins);
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted">
        The latest {totals.draws} draw{totals.draws === 1 ? "" : "s"}: {formatUsdShort(totals.prizes)} in prizes across{" "}
        {totals.circles} circle{totals.circles === 1 ? "" : "s"}.
      </p>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {wins.map((win) => (
          <li key={win.address}>
            <WinnerCard win={win} mine={session?.address === win.winner} />
          </li>
        ))}
      </ul>
      <p className="text-xs leading-relaxed text-muted">
        Solana devnet: prizes are sponsor-funded test dollars, and deposits are never used for prizes. Circle names are
        chosen by their creators and aren&apos;t checked; the circle number in each link is what identifies a circle.
        {isMockMode && " Demo mode: these are sample draws."}
      </p>
    </div>
  );
}

function NoWinnersYet({ circles }: { circles: PoolView[] }) {
  const featured = circles.find((c) => c.address === POOL_ADDRESS.toBase58());
  return (
    <Card className="text-center">
      <TrophyIcon />
      <p className="mt-3 text-lg font-semibold">No draws yet; the first draw is coming.</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted">
        Every completed draw in every circle shows up here with its winner, its prize and a link to verify it yourself.
      </p>
      {featured && <NextDrawHint pool={featured} />}
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Link
          href="/app"
          className="inline-flex min-h-11 items-center rounded-2xl bg-brand px-5 font-semibold text-white hover:bg-brand-deep"
        >
          Start saving
        </Link>
        <Link
          href="/circles"
          className="inline-flex min-h-11 items-center rounded-2xl border border-line bg-white px-5 font-semibold text-ink hover:border-ink/30"
        >
          Browse circles
        </Link>
      </div>
    </Card>
  );
}

/** When the featured circle's first draw can happen, in words. */
function NextDrawHint({ pool }: { pool: PoolView }) {
  const now = useNowSecs();
  const name = circleTitle(pool);
  let text: string;
  if (pool.status === "drawing") text = `${name} is drawing right now.`;
  else if (pool.totalPrincipal === BigInt(0)) text = `${name} draws ${describeInterval(pool.drawIntervalSecs)} once someone is saving.`;
  else if (pool.prizePot === BigInt(0)) text = `${name} draws as soon as it has a prize.`;
  else if (now && pool.nextDrawAt > now) text = `${name}'s next draw is in ${formatCountdown(pool.nextDrawAt - now)}.`;
  else text = `${name}'s draw is due now.`;
  return (
    <p className="mt-3 text-sm font-medium text-ink">
      {text}{" "}
      {pool.status === "drawing" && (
        <Link href="/live" className="font-semibold text-brand hover:underline">
          Watch it live
        </Link>
      )}
    </p>
  );
}

/**
 * A compact strip of the latest winners of the circle in context (the
 * featured circle unless a <CircleProvider> says otherwise). It reads the same
 * draw list as the circle's "Past draws", so it costs no extra request.
 */
export function RecentWinners({ max = 4 }: { max?: number }) {
  const { data: pool } = usePool();
  const { data: draws, error, mutate } = useDraws(pool?.round);
  const { paths } = useCircle();
  const { session } = useSession();
  const now = useNowSecs();

  if (!pool) return null;
  const shown = draws?.slice(0, max) ?? [];

  return (
    <section aria-labelledby="recent-winners" className="rounded-3xl border border-line bg-card p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="recent-winners" className="text-lg font-semibold">
          Recent winners
        </h2>
        <Link href="/winners" className="text-sm font-semibold text-brand hover:underline">
          Winners in every circle →
        </Link>
      </div>
      {pool.round === 0 || (draws && draws.length === 0) ? (
        <p className="mt-2 text-sm text-muted">
          No draws yet; the first draw is coming. Each winner will show up here with a link to verify the draw.
        </p>
      ) : error && !draws ? (
        <p className="mt-2 text-sm text-muted">
          We couldn&apos;t load the winners right now.{" "}
          <button type="button" onClick={() => void mutate()} className="font-semibold text-brand hover:underline">
            Try again
          </button>
        </p>
      ) : !draws ? (
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      ) : (
        <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {shown.map((d) => (
            <li key={d.round}>
              <Link
                href={paths.draw(d.round)}
                className="block h-full rounded-2xl border border-line bg-paper p-3 transition-colors hover:border-ink/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
              >
                <p className="num text-xl font-semibold text-gold">{formatUsdShort(d.prize)}</p>
                <p className="mt-0.5 truncate text-xs font-medium text-ink">
                  {session?.address === d.winner ? "You won" : `Won by ${shortAddress(d.winner)}`}
                </p>
                <p className="text-xs text-muted">
                  Draw #{d.round}
                  {now ? ` · ${timeAgo(d.drawnAt, now)}` : ""}
                </p>
                <p className="mt-1 text-xs font-semibold text-brand">Verify →</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function TrophyIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="mx-auto size-10 text-gold" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M8 4h8v5a4 4 0 0 1-8 0V4Z" strokeLinejoin="round" />
      <path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M9 20h6M10 17h4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

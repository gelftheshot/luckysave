"use client";

import useSWR from "swr";
import { config, isMockMode } from "@/lib/config";
import { explorerAddress, formatUsdShort } from "@/lib/format";
import { statsFromJson, type ProgramStats } from "@/lib/stats";
import { Skeleton } from "./ui";

async function fetchStats(url: string): Promise<ProgramStats> {
  const res = await fetch(url);
  const body = (await res.json().catch(() => null)) as { ok?: boolean; stats?: unknown } | null;
  const stats = res.ok && body?.ok ? statsFromJson(body.stats) : null;
  if (!stats) throw new Error("The live numbers are unavailable right now.");
  return stats;
}

const count = (n: number) => n.toLocaleString("en-US");

/**
 * The program's public numbers, read from Solana devnet by GET /api/stats
 * (cached for a minute): savers, circles, completed draws, dollars saved and
 * prizes paid. Loads in the browser behind skeletons; a failed read shows
 * dashes, never an error page. Not shown in demo mode (nothing is on chain).
 */
export function StatsStrip() {
  const { data, error } = useSWR(isMockMode ? null : "/api/stats", fetchStats, {
    refreshInterval: 60_000,
    revalidateOnFocus: false,
    dedupingInterval: 30_000,
  });
  if (isMockMode) return null;

  const loading = !data && !error;
  const tiles: { label: string; value: string | undefined }[] = [
    { label: "Savers", value: data && count(data.savers) },
    { label: "Prize circles", value: data && count(data.circles) },
    { label: "Draws completed", value: data && count(data.draws) },
    { label: "Saved now", value: data && formatUsdShort(data.saved) },
    { label: "Prizes paid", value: data && formatUsdShort(data.prizesPaid) },
  ];

  return (
    <section aria-labelledby="live-stats-title" aria-busy={loading} className="rounded-3xl border border-line bg-card p-4 shadow-sm min-[400px]:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id="live-stats-title" className="inline-flex items-center gap-2 text-sm font-semibold">
          <span aria-hidden className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand/60 motion-reduce:hidden" />
            <span className="relative inline-flex size-2 rounded-full bg-brand" />
          </span>
          Live on Solana devnet
        </h2>
        <a
          href={explorerAddress(config.programId)}
          target="_blank"
          rel="noreferrer"
          className="text-xs font-semibold text-brand underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        >
          See the program on Solana Explorer<span className="sr-only"> (opens in a new tab)</span>
        </a>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-5">
        {tiles.map((t, i) => (
          <div key={t.label} className={i === tiles.length - 1 ? "col-span-2 min-w-0 sm:col-span-1" : "min-w-0"}>
            <dt className="text-xs font-medium text-muted">{t.label}</dt>
            <dd className="num mt-1 truncate text-2xl font-semibold">
              {t.value !== undefined ? (
                t.value
              ) : loading ? (
                <Skeleton className="h-7 w-14" />
              ) : (
                <>
                  <span aria-hidden>—</span>
                  <span className="sr-only">unavailable</span>
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-xs text-muted">
        {error && !data
          ? "The live numbers are unavailable right now. They refresh every minute."
          : "Read from the program's accounts on chain, refreshed every minute. Test dollars with no real value; prizes are sponsor-funded."}
      </p>
    </section>
  );
}

"use client";

import Link from "next/link";
import useSWR from "swr";
import { describeFeedItem, feedCircleName, feedDrawPath, feedFromJson, type FeedItem, type FeedTone } from "@/lib/activity";
import { config, isMockMode } from "@/lib/config";
import { explorerAddress, formatDateTime } from "@/lib/format";
import { useNowSecs } from "@/lib/hooks";
import { timeAgo } from "@/lib/winners";
import { ConfirmedTx } from "./ConfirmedTx";
import { Button, Card, cx, Skeleton } from "./ui";

async function fetchFeed(url: string): Promise<FeedItem[]> {
  const res = await fetch(url);
  const body = (await res.json().catch(() => null)) as { ok?: boolean; items?: unknown } | null;
  if (!res.ok || !body?.ok) throw new Error("Recent activity is unavailable right now.");
  return feedFromJson(body.items);
}

const DOT: Record<FeedTone, string> = {
  in: "bg-brand",
  out: "bg-muted/50",
  win: "bg-gold-bright",
  gift: "bg-gold",
  neutral: "bg-line",
};
const AMOUNT: Record<FeedTone, string> = {
  in: "text-brand",
  out: "text-ink",
  win: "text-gold",
  gift: "text-gold",
  neutral: "text-ink",
};
const FEATURED_POOL_ID = config.poolId.toString();

function ActivityRow({ item, now }: { item: FeedItem; now: number }) {
  const d = describeFeedItem(item);
  const verify = feedDrawPath(item, FEATURED_POOL_ID);
  return (
    <li className="flex gap-3 py-3">
      <span aria-hidden className={cx("mt-2 size-2.5 shrink-0 rounded-full", DOT[d.tone])} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 break-words font-medium">{d.title}</p>
          {d.amount && <span className={cx("num shrink-0 font-semibold", AMOUNT[d.tone])}>{d.amount}</span>}
        </div>
        <p className="mt-0.5 text-xs text-muted">
          {item.blockTime !== null && now > 0 ? (
            <time dateTime={new Date(item.blockTime * 1000).toISOString()} title={formatDateTime(item.blockTime)}>
              {timeAgo(item.blockTime, now)}
            </time>
          ) : (
            "Recently"
          )}
          {item.circle && <> · {feedCircleName(item.circle)}</>}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <ConfirmedTx signature={item.signature} />
          {verify && (
            <Link href={verify} className="text-xs font-semibold text-brand underline-offset-2 hover:underline">
              Verify this draw
            </Link>
          )}
        </div>
      </div>
    </li>
  );
}

/**
 * Public "Live activity": the program's newest transactions on Solana devnet
 * (deposits, withdrawals, prizes funded, draws, new circles), from GET
 * /api/activity, refreshed every 30 seconds. Each row links its transaction
 * on Solana Explorer, so anyone can check it without signing in. Not shown
 * in demo mode (nothing is on chain).
 */
export function ActivityFeed({ limit = 10 }: { limit?: number }) {
  const { data, error, isValidating, mutate } = useSWR(isMockMode ? null : "/api/activity", fetchFeed, {
    refreshInterval: 30_000,
    revalidateOnFocus: false,
    dedupingInterval: 15_000,
  });
  const now = useNowSecs();
  if (isMockMode) return null;
  const items = (data ?? []).slice(0, Math.max(1, Math.floor(limit)));

  return (
    <Card>
      <div aria-busy={!data && !error}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="inline-flex items-center gap-2 text-lg font-semibold">
            <span aria-hidden className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand/60 motion-reduce:hidden" />
              <span className="relative inline-flex size-2 rounded-full bg-brand" />
            </span>
            Live activity
          </h2>
          <p className="text-xs text-muted">Updates every 30 seconds</p>
        </div>
        <p className="mt-1 text-sm text-muted">
          Every saving, withdrawal, prize and draw on LuckySave, read from Solana devnet. Open any one to check it yourself.
        </p>

        {!data && !error && (
          <ul className="mt-3 divide-y divide-line" aria-label="Loading recent activity">
            {[0, 1, 2].map((i) => (
              <li key={i} className="flex gap-3 py-3">
                <Skeleton className="mt-1 size-2.5 shrink-0 rounded-full" />
                <span className="flex min-w-0 flex-1 flex-col gap-2">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/3" />
                </span>
              </li>
            ))}
          </ul>
        )}

        {error && !data && (
          <div className="mt-4 rounded-2xl border border-line bg-paper px-4 py-3 text-sm">
            <p>Recent activity is unavailable right now. The network may be busy.</p>
            <Button variant="secondary" className="mt-3 min-h-10 px-4 text-sm" busy={isValidating} onClick={() => void mutate()}>
              Try again
            </Button>
          </div>
        )}

        {data && items.length === 0 && (
          <p className="mt-4 text-sm text-muted">No activity yet. New savings, prizes and draws show up here within a minute.</p>
        )}

        {items.length > 0 && (
          <ul className="mt-2 divide-y divide-line" aria-label="Recent activity, newest first">
            {items.map((item) => (
              <ActivityRow key={item.id} item={item} now={now} />
            ))}
          </ul>
        )}

        <p className="mt-3 border-t border-line pt-3 text-xs text-muted">
          Test dollars with no real value.{" "}
          <a
            href={explorerAddress(config.programId)}
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-brand underline-offset-2 hover:underline"
          >
            See every transaction on Solana Explorer<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
      </div>
    </Card>
  );
}

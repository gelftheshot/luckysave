"use client";

import { VIA_CREDIT } from "@/lib/constants";
import { formatDateTime, formatUsd } from "@/lib/format";
import { useActivity } from "@/lib/hooks";
import type { ActivityItem } from "@/lib/program";
import { Card, cx, Skeleton, TxLink } from "./ui";

function describe(item: ActivityItem, me: string): { title: string; amount?: string; tone: "in" | "out" | "win" | "neutral" } {
  switch (item.kind) {
    case "deposit":
      return {
        title: item.via === VIA_CREDIT ? "Saved with Google sign-in" : "Saved from Phantom",
        amount: `+${formatUsd(item.amount ?? BigInt(0))}`,
        tone: "in",
      };
    case "withdraw":
      return { title: "Withdrew to your account", amount: `-${formatUsd(item.amount ?? BigInt(0))}`, tone: "out" };
    case "draw_completed":
      return item.winner === me
        ? { title: `You won draw #${item.round}!`, amount: `+${formatUsd(item.prize ?? BigInt(0))}`, tone: "win" }
        : { title: `Draw #${item.round} completed`, tone: "neutral" };
    default:
      return { title: "Pool activity", tone: "neutral" };
  }
}

/** The signed-in saver's recent deposits, withdrawals and wins (from on-chain events). */
export function MyHistory({ address }: { address: string }) {
  const { data, error } = useActivity();
  const mine = (data ?? []).filter(
    (i) => (i.owner === address && (i.kind === "deposit" || i.kind === "withdraw")) || (i.kind === "draw_completed" && i.winner === address),
  );

  return (
    <Card>
      <h2 className="text-lg font-semibold">Your history</h2>
      {!data && !error && (
        <div className="mt-4 space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      )}
      {error && !data && <p className="mt-3 text-sm text-muted">We couldn&apos;t load your history right now.</p>}
      {data && mine.length === 0 && <p className="mt-3 text-sm text-muted">Nothing yet. Your deposits, withdrawals and wins will show up here.</p>}
      {mine.length > 0 && (
        <ul className="mt-3 divide-y divide-line">
          {mine.map((item) => {
            const d = describe(item, address);
            return (
              <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className={cx("font-medium", d.tone === "win" && "text-gold")}>{d.title}</p>
                  <p className="text-xs text-muted">
                    {item.blockTime ? formatDateTime(item.blockTime) : "Just now"} · <TxLink signature={item.signature}>details</TxLink>
                  </p>
                </div>
                {d.amount && (
                  <span className={cx("num shrink-0 font-semibold", d.tone === "out" ? "text-ink" : d.tone === "win" ? "text-gold" : "text-brand")}>
                    {d.amount}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

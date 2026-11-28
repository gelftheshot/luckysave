"use client";

import Link from "next/link";
import { useCircle } from "@/lib/circle-context";
import { isMockMode } from "@/lib/config";
import { VIA_WALLET } from "@/lib/constants";
import { formatDateTime, formatUsd } from "@/lib/format";
import { useActivity, usePool, useSaverActivity } from "@/lib/hooks";
import type { ActivityItem } from "@/lib/program";
import { Card, cx, Skeleton, TxLink } from "./ui";

function describe(item: ActivityItem, me: string): { title: string; amount?: string; tone: "in" | "out" | "win" | "gift" | "neutral" } {
  switch (item.kind) {
    case "deposit":
      return {
        // via 1 (credit_deposit) and 2 (sweep_deposit, the deposit box) are Google sign-in deposits.
        title: item.via === VIA_WALLET ? "Saved from a wallet" : "Saved with Google sign-in",
        amount: `+${formatUsd(item.amount ?? BigInt(0))}`,
        tone: "in",
      };
    case "withdraw":
      return { title: "Withdrew to your account", amount: `-${formatUsd(item.amount ?? BigInt(0))}`, tone: "out" };
    case "prize_funded":
      // Money given to the circle's prize pot: it goes to the next winner, not into savings.
      return { title: "You sponsored the prize", amount: formatUsd(item.amount ?? BigInt(0)), tone: "gift" };
    case "draw_completed":
      return item.winner === me
        ? { title: `You won draw #${item.round}!`, amount: `+${formatUsd(item.prize ?? BigInt(0))}`, tone: "win" }
        : { title: `Draw #${item.round} completed`, tone: "neutral" };
    default:
      return { title: "Pool activity", tone: "neutral" };
  }
}

/**
 * The signed-in saver's recent deposits, withdrawals and wins (from on-chain
 * events): their own transactions, plus wins and prizes they sponsored from
 * the circle's recent activity.
 */
export function MyHistory({ address }: { address: string }) {
  const { data, error } = useActivity();
  const { paths } = useCircle();
  const { data: pool } = usePool();
  const { data: own } = useSaverActivity(address, pool);
  const byId = new Map<string, ActivityItem>();
  for (const i of [...(own ?? []), ...(data ?? [])]) {
    const relevant =
      (i.owner === address && (i.kind === "deposit" || i.kind === "withdraw" || i.kind === "prize_funded")) ||
      (i.kind === "draw_completed" && i.winner === address);
    if (relevant && !byId.has(i.id)) byId.set(i.id, i);
  }
  const mine = [...byId.values()].sort((a, b) => (b.blockTime ?? Infinity) - (a.blockTime ?? Infinity));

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
      {data && mine.length === 0 && (
        <p className="mt-3 text-sm text-muted">Nothing yet. Your deposits, withdrawals, wins and sponsored prizes will show up here.</p>
      )}
      {mine.length > 0 && (
        <ul className="mt-3 divide-y divide-line">
          {mine.map((item) => {
            const d = describe(item, address);
            return (
              <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className={cx("font-medium", d.tone === "win" && "text-gold")}>{d.title}</p>
                  <p className="text-xs text-muted">
                    {item.blockTime ? formatDateTime(item.blockTime) : "Just now"}
                    {!isMockMode && (
                      <>
                        {" · "}
                        <TxLink signature={item.signature}>details</TxLink>
                      </>
                    )}
                    {d.tone === "win" && item.round !== undefined && (
                      <>
                        {" · "}
                        <Link href={paths.draw(item.round)} className="font-semibold text-brand hover:underline">
                          Verify and share
                        </Link>
                      </>
                    )}
                  </p>
                </div>
                {d.amount && (
                  <span
                    className={cx(
                      "num shrink-0 font-semibold",
                      d.tone === "out" ? "text-ink" : d.tone === "win" || d.tone === "gift" ? "text-gold" : "text-brand",
                    )}
                  >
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

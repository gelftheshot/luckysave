"use client";

import type { ReactNode } from "react";
import { useNowSecs } from "@/lib/hooks";
import { splitCountdown } from "@/lib/format";
import { cx, Skeleton } from "./ui";

/** Big D/H/M/S countdown to a unix timestamp (seconds); `doneLabel` once it ends. Renders on the client only. */
export function Countdown({
  target,
  size = "lg",
  doneLabel = "Any moment now",
}: {
  target: number;
  size?: "md" | "lg";
  doneLabel?: ReactNode;
}) {
  const now = useNowSecs();
  if (!now) return <Skeleton className={size === "lg" ? "h-14 w-56" : "h-9 w-40"} />;
  const left = target - now;
  if (left <= 0) return <p className={cx("font-semibold text-ink", size === "lg" ? "text-3xl" : "text-xl")}>{doneLabel}</p>;
  const c = splitCountdown(left);
  const parts = [
    ...(c.days > 0 ? [{ v: c.days, l: c.days === 1 ? "day" : "days" }] : []),
    { v: c.hours, l: "hrs" },
    { v: c.minutes, l: "min" },
    { v: c.seconds, l: "sec" },
  ];
  return (
    <div className="flex items-end gap-2 sm:gap-3" aria-label={`${c.days} days ${c.hours} hours ${c.minutes} minutes`}>
      {parts.map((p) => (
        <div key={p.l} className="flex flex-col items-center">
          <span className={cx("num font-semibold text-ink", size === "lg" ? "text-4xl sm:text-5xl" : "text-2xl sm:text-3xl")}>
            {p.v.toString().padStart(2, "0")}
          </span>
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted">{p.l}</span>
        </div>
      ))}
    </div>
  );
}

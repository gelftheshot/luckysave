"use client";

import Link from "next/link";
import { useCircle } from "@/lib/circle-context";
import { usePool } from "@/lib/hooks";

export function LiveDrawBanner() {
  const { data: pool } = usePool();
  const { paths } = useCircle();
  if (!pool || pool.status !== "drawing") return null;
  return (
    <Link
      href={paths.live}
      className="flex animate-glow items-center justify-between gap-3 rounded-3xl bg-ink px-5 py-4 text-white"
    >
      <span>
        <span className="block text-xs font-medium uppercase tracking-wider text-gold-bright">Live now</span>
        <span className="font-semibold">Draw #{pool.round + 1} is happening</span>
      </span>
      <span className="font-semibold">Watch →</span>
    </Link>
  );
}

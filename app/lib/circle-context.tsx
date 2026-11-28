"use client";

/**
 * Which prize circle a part of the page shows. Components read the pool from
 * here, so the same dashboard, stats, live draw and draw list serve the
 * featured circle (NEXT_PUBLIC_POOL_ID, on `/`, `/app`, `/draws`, `/live`)
 * and any other circle (wrapped in <CircleProvider> on `/c/<id>`).
 */
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { circlePath } from "./circles";
import { findPoolPda } from "./pda";
import { POOL_ID, PROGRAM_ID } from "./program";

export type CirclePaths = {
  /** Where this circle's saver dashboard lives. */
  home: string;
  /** The live draw. */
  live: string;
  /** The list of past draws. */
  draws: string;
  /** One draw, with "Verify this draw". */
  draw: (round: number) => string;
  /** The "Add to the prize pot" card (on the circle's own page). */
  fund: string;
};

export type CircleContextValue = {
  poolId: bigint;
  /** The pool PDA (base58). */
  address: string;
  /** The app's default circle (NEXT_PUBLIC_POOL_ID). */
  featured: boolean;
  paths: CirclePaths;
};

function featuredPaths(): CirclePaths {
  return { home: "/app", live: "/live", draws: "/draws", draw: (round) => `/draws/${round}`, fund: `${circlePath(POOL_ID)}#fund` };
}

function circlePaths(poolId: bigint): CirclePaths {
  const base = circlePath(poolId);
  return {
    home: base,
    live: `${base}#draw`,
    draws: `${base}#draws`,
    draw: (round) => `${base}/draws/${round}`,
    fund: `${base}#fund`,
  };
}

export function circleValue(poolId: bigint, standalone = false): CircleContextValue {
  const featured = poolId === POOL_ID;
  return {
    poolId,
    address: findPoolPda(PROGRAM_ID, poolId).toBase58(),
    featured,
    paths: featured && !standalone ? featuredPaths() : circlePaths(poolId),
  };
}

const FEATURED = circleValue(POOL_ID);
const CircleContext = createContext<CircleContextValue>(FEATURED);

/** Shows `poolId` to everything inside. Its links stay on the circle's own page (/c/<id>). */
export function CircleProvider({ poolId, children }: { poolId: bigint; children: ReactNode }) {
  const value = useMemo(() => circleValue(poolId, true), [poolId]);
  return <CircleContext.Provider value={value}>{children}</CircleContext.Provider>;
}

/** The circle this component shows: the featured one unless a <CircleProvider> says otherwise. */
export function useCircle(): CircleContextValue {
  return useContext(CircleContext);
}

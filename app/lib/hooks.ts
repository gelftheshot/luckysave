"use client";

import { useEffect, useSyncExternalStore } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useConnection } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { useCircle } from "./circle-context";
import { config, isAppMint, isMockMode } from "./config";
import {
  DEMO_RELAYER,
  demoActivity,
  demoBlockProducers,
  demoCircles,
  demoDraw,
  demoDraws,
  demoPoolAt,
  demoSlot,
  demoDepositBox,
  demoWalletBalance,
  subscribeDemo,
} from "./mock";
import {
  fetchActivity,
  fetchBlockProducers,
  fetchSaverActivity,
  fetchCircles,
  fetchDepositBoxBalance,
  fetchDrawRecord,
  fetchDrawRecords,
  fetchPool,
  fetchTokenBalance,
  findDrawSignature,
  POOL_ADDRESS,
  POOL_ID,
  PROGRAM_ID,
  type BlockProducers,
  type DrawRecordView,
  type PoolView,
} from "./program";

// ---------- clock ----------

let nowMs = 0;
let timer: ReturnType<typeof setInterval> | null = null;
const clockListeners = new Set<() => void>();

function subscribeClock(cb: () => void) {
  clockListeners.add(cb);
  if (!timer) {
    timer = setInterval(() => {
      nowMs = Date.now();
      clockListeners.forEach((l) => l());
    }, 250);
  }
  return () => {
    clockListeners.delete(cb);
    if (clockListeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

function clockSnapshot() {
  if (nowMs === 0) nowMs = Date.now();
  return nowMs;
}

/** Wall-clock milliseconds, ticking 4x per second. 0 during SSR/hydration. */
export function useNowMs(): number {
  return useSyncExternalStore(subscribeClock, clockSnapshot, () => 0);
}

/** Wall-clock seconds; 0 during SSR so time-dependent text renders on the client only. */
export function useNowSecs(): number {
  return Math.floor(useNowMs() / 1000);
}

// ---------- demo store revalidation ----------

/** Re-fetch every SWR key when the in-browser demo store changes. */
export function useDemoRevalidation() {
  const { mutate } = useSWRConfig();
  useEffect(() => {
    if (!isMockMode) return;
    return subscribeDemo(() => {
      void mutate(() => true);
    });
  }, [mutate]);
}

// ---------- app config (GET /api/config) ----------

export type AppConfig = {
  mock: boolean;
  cluster: string;
  programId: string;
  usdcMint: string;
  featuredPoolId: string;
  featuredPool: string;
  /** The server's relayer public key; null when RELAYER_SECRET_KEY is not set. */
  relayer: string | null;
};

const DEMO_CONFIG: AppConfig = {
  mock: true,
  cluster: "devnet",
  programId: PROGRAM_ID.toBase58(),
  usdcMint: config.usdcMint,
  featuredPoolId: POOL_ID.toString(),
  featuredPool: POOL_ADDRESS.toBase58(),
  relayer: DEMO_RELAYER,
};

let configRequest: Promise<AppConfig> | null = null;

/** Public deployment settings (never secrets). Fetched once per page load. */
export function fetchAppConfig(): Promise<AppConfig> {
  if (isMockMode) return Promise.resolve(DEMO_CONFIG);
  if (!configRequest) {
    configRequest = fetch("/api/config")
      .then((r) => {
        if (!r.ok) throw new Error(`config ${r.status}`);
        return r.json() as Promise<AppConfig>;
      })
      .catch((err) => {
        configRequest = null; // try again next time
        throw err;
      });
  }
  return configRequest;
}

export function useAppConfig() {
  return useSWR<AppConfig>("app-config", fetchAppConfig, { revalidateOnFocus: false, dedupingInterval: 60_000 });
}

// ---------- chain data (for the circle in context, unless an address is given) ----------

export function usePool(address?: string) {
  const { connection } = useConnection();
  const circle = useCircle();
  const pool = address ?? circle.address;
  return useSWR<PoolView | null>(
    isMockMode ? ["demo:pool", pool] : ["pool", pool, connection.rpcEndpoint],
    () => (isMockMode ? demoPoolAt(pool) : fetchPool(connection, new PublicKey(pool))),
    {
      // Faster while drawing, and while a just-created circle may not be visible to the RPC yet.
      refreshInterval: (data) => (data?.status === "drawing" ? 1500 : data === null ? 5_000 : 10_000),
      keepPreviousData: true,
    },
  );
}

/**
 * Every prize circle on the program that saves LuckySave's test dollars
 * (getProgramAccounts), for /circles and the winners wall. Anyone can create a
 * circle with a token they mint themselves, and those lists show amounts as
 * dollars, so such a circle is left out (its own page still opens).
 */
export function useCircles() {
  const { connection } = useConnection();
  return useSWR<PoolView[]>(
    isMockMode ? "demo:circles" : ["circles", connection.rpcEndpoint],
    async () => (isMockMode ? demoCircles() : (await fetchCircles(connection)).filter((c) => isAppMint(c.mint))),
    { refreshInterval: 30_000, keepPreviousData: true },
  );
}

/** Current slot, polled while `active` (used for the live draw countdown). */
export function useSlot(active: boolean) {
  const { connection } = useConnection();
  return useSWR<bigint>(
    active ? (isMockMode ? "demo:slot" : ["slot", connection.rpcEndpoint]) : null,
    async () => (isMockMode ? demoSlot() : BigInt(await connection.getSlot("confirmed"))),
    { refreshInterval: isMockMode ? 300 : 800, dedupingInterval: 250 },
  );
}

export function useDraws(latestRound: number | undefined, limit = 25) {
  const { connection } = useConnection();
  const { address } = useCircle();
  return useSWR(
    latestRound === undefined
      ? null
      : isMockMode
        ? ["demo:draws", address, latestRound]
        : ["draws", address, latestRound, connection.rpcEndpoint],
    async () => {
      if (isMockMode) return demoDraws(address);
      const rounds: number[] = [];
      for (let r = latestRound!; r >= 1 && rounds.length < limit; r--) rounds.push(r);
      return fetchDrawRecords(connection, rounds, new PublicKey(address));
    },
  );
}

export function useDraw(round: number | null) {
  const { connection } = useConnection();
  const { address } = useCircle();
  return useSWR(
    round === null ? null : isMockMode ? ["demo:draw", address, round] : ["draw", address, round, connection.rpcEndpoint],
    () => (isMockMode ? demoDraw(round!, address) : fetchDrawRecord(connection, round!, new PublicKey(address))),
  );
}

export function useDrawSignature(round: number | null) {
  const { connection } = useConnection();
  const { address } = useCircle();
  return useSWR(round === null || isMockMode ? null : ["draw-sig", address, round, connection.rpcEndpoint], () =>
    findDrawSignature(connection, round!, new PublicKey(address)),
  );
}

/** Who produced a draw's blocks A and B (best effort: null fields when the leader schedule is gone). */
export function useBlockProducers(draw: Pick<DrawRecordView, "pool" | "round" | "hashSlotA" | "hashSlotB"> | null | undefined) {
  const { connection } = useConnection();
  return useSWR<BlockProducers>(
    !draw
      ? null
      : isMockMode
        ? ["demo:producers", draw.pool, draw.round]
        : ["producers", draw.pool, draw.round, draw.hashSlotA.toString(), draw.hashSlotB.toString(), connection.rpcEndpoint],
    () => (isMockMode ? demoBlockProducers(draw!) : fetchBlockProducers(connection, draw!)),
    { revalidateOnFocus: false, revalidateIfStale: false, shouldRetryOnError: false },
  );
}

/** The circle's last 30 transactions, decoded (polled every minute: the public RPC is shared). */
export function useActivity() {
  const { connection } = useConnection();
  const { address } = useCircle();
  return useSWR(
    isMockMode ? ["demo:activity", address] : ["activity", address, connection.rpcEndpoint],
    () => (isMockMode ? demoActivity(address) : fetchActivity(connection, 30, new PublicKey(address))),
    { refreshInterval: 60_000 },
  );
}

/**
 * The signed-in saver's own deposits and withdrawals in this circle, from their
 * token accounts, so they don't drop out of "Your history" when the circle is busy.
 */
export function useSaverActivity(owner: string | null, pool: Pick<PoolView, "address" | "mint"> | null | undefined) {
  const { connection } = useConnection();
  return useSWR(
    !owner || !pool || isMockMode ? null : ["saver-activity", pool.address, pool.mint, owner, connection.rpcEndpoint],
    () => fetchSaverActivity(connection, pool!, new PublicKey(owner!)),
    { refreshInterval: 60_000 },
  );
}

/**
 * Dollars waiting in the signed-in saver's deposit box for this circle: paid,
 * but not swept into their savings yet (0 normally). Polled, so a payment
 * that is still landing, or one held back during a draw, shows up.
 */
export function useDepositBox(address: string | null, pool: Pick<PoolView, "address" | "mint"> | null | undefined) {
  const { connection } = useConnection();
  return useSWR<bigint>(
    !address || !pool
      ? null
      : isMockMode
        ? ["demo:box", pool.address, address]
        : ["box", pool.address, pool.mint, address, connection.rpcEndpoint],
    () => (isMockMode ? demoDepositBox() : fetchDepositBoxBalance(connection, pool!, new PublicKey(address!))),
    { refreshInterval: 10_000 },
  );
}

/** Test dollars (USDC) sitting in the user's own account, outside the pool. */
export function useWalletDollars(address: string | null, mint: string | undefined) {
  const { connection } = useConnection();
  return useSWR(
    !address ? null : isMockMode ? ["demo:wallet", address] : mint ? ["wallet", address, mint, connection.rpcEndpoint] : null,
    () => (isMockMode ? demoWalletBalance() : fetchTokenBalance(connection, new PublicKey(address!), new PublicKey(mint!))),
    { refreshInterval: 15_000 },
  );
}

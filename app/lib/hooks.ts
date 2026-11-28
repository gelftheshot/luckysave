"use client";

import { useEffect, useSyncExternalStore } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useConnection } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { isMockMode } from "./config";
import { demoActivity, demoDraw, demoDraws, demoPool, demoSlot, demoWalletBalance, subscribeDemo } from "./mock";
import {
  fetchActivity,
  fetchDrawRecord,
  fetchDrawRecords,
  fetchPool,
  fetchTokenBalance,
  findDrawSignature,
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

// ---------- chain data ----------

export function usePool() {
  const { connection } = useConnection();
  return useSWR<PoolView | null>(
    isMockMode ? "demo:pool" : ["pool", connection.rpcEndpoint],
    () => (isMockMode ? demoPool() : fetchPool(connection)),
    {
      refreshInterval: (data) => (data?.status === "drawing" ? 1500 : 10_000),
      keepPreviousData: true,
    },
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
  return useSWR(
    latestRound === undefined ? null : isMockMode ? ["demo:draws", latestRound] : ["draws", latestRound, connection.rpcEndpoint],
    async () => {
      if (isMockMode) return demoDraws();
      const rounds: number[] = [];
      for (let r = latestRound!; r >= 1 && rounds.length < limit; r--) rounds.push(r);
      return fetchDrawRecords(connection, rounds);
    },
  );
}

export function useDraw(round: number | null) {
  const { connection } = useConnection();
  return useSWR(
    round === null ? null : isMockMode ? ["demo:draw", round] : ["draw", round, connection.rpcEndpoint],
    () => (isMockMode ? demoDraw(round!) : fetchDrawRecord(connection, round!)),
  );
}

export function useDrawSignature(round: number | null) {
  const { connection } = useConnection();
  return useSWR(round === null || isMockMode ? null : ["draw-sig", round, connection.rpcEndpoint], () =>
    findDrawSignature(connection, round!),
  );
}

export function useActivity() {
  const { connection } = useConnection();
  return useSWR(isMockMode ? "demo:activity" : ["activity", connection.rpcEndpoint], () =>
    isMockMode ? demoActivity() : fetchActivity(connection, 30),
    { refreshInterval: 30_000 },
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

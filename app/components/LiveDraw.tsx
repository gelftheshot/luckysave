"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useSaverActions, type ActionResult } from "@/lib/actions";
import { isMockMode } from "@/lib/config";
import { APPROX_SLOT_MS, DRAW_DELAY_SLOTS } from "@/lib/constants";
import { formatUsd, shortAddress } from "@/lib/format";
import { useDraw, useDrawSignature, useNowSecs, usePool, useSlot } from "@/lib/hooks";
import type { DrawRecordView, PoolView } from "@/lib/program";
import { useSession } from "@/lib/session";
import { Countdown } from "./Countdown";
import { PoolUnavailable } from "./PoolStats";
import { Button, Card, Label, Notice, Skeleton, TxLink } from "./ui";

// Which round this tab watched being drawn, and which automatic cranks it already fired.
const watch = { round: null as number | null, fired: new Set<string>(), listeners: new Set<() => void>() };
function setWatchedRound(round: number) {
  if (watch.round === round) return;
  watch.round = round;
  watch.listeners.forEach((l) => l());
}
function useWatchedRound() {
  return useSyncExternalStore(
    (cb) => {
      watch.listeners.add(cb);
      return () => watch.listeners.delete(cb);
    },
    () => watch.round,
    () => null,
  );
}

function WinnerReveal({ draw, mine }: { draw: DrawRecordView; mine: string | null }) {
  const [tick, setTick] = useState(0);
  const [done, setDone] = useState(false);
  const { data: signature } = useDrawSignature(draw.round);

  useEffect(() => {
    let delay = 55;
    let i = 0;
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      i += 1;
      setTick(i);
      delay *= 1.11;
      if (delay > 480) {
        setDone(true);
        return;
      }
      timer = setTimeout(step, delay);
    };
    timer = setTimeout(step, delay);
    return () => clearTimeout(timer);
  }, [draw.round]);

  const count = Math.max(draw.savers.length, 1);
  const index = done ? draw.winnerIndex : tick % count;
  const shown = draw.savers[index]?.owner ?? draw.winner;
  const won = done && mine === draw.winner;

  return (
    <Card flush className="overflow-hidden bg-ink text-white">
      <div className="px-6 py-8 text-center sm:px-10 sm:py-12">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold-bright">Draw #{draw.round}</p>
        <p className="mt-4 text-sm text-white/70">{done ? "The winner is" : "Picking the winner…"}</p>
        <p className={`num mt-2 font-mono text-3xl font-semibold sm:text-5xl ${done ? "animate-pop text-gold-bright" : "text-white/90"}`}>
          {shortAddress(shown, 5)}
        </p>
        {done && (
          <div className="animate-rise">
            <p className="num mt-6 text-5xl font-semibold sm:text-6xl">{formatUsd(draw.prize)}</p>
            <p className="mt-2 text-white/70">
              {won ? "That's you! The prize was added to your savings." : "added to their savings. Everyone else keeps every cent."}
            </p>
            <div className="mt-6 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
              <Link href={`/draws/${draw.round}`} className="rounded-2xl bg-white px-5 py-3 font-semibold text-ink hover:bg-brand-soft">
                Verify this draw
              </Link>
              {signature && (
                <span className="text-sm text-white/80">
                  <TxLink signature={signature}>View transaction on Solana Explorer</TxLink>
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

function Drawing({ pool }: { pool: PoolView }) {
  const { data: slot } = useSlot(true);
  const { runDraw } = useSaverActions();
  const { session } = useSession();
  const [result, setResult] = useState<ActionResult | null>(null);
  const [busy, setBusy] = useState(false);

  const target = pool.targetSlot;
  const passed = slot !== undefined && slot > target;
  const left = slot === undefined ? null : target >= slot ? Number(target - slot) + 1 : 0;
  const progress = slot === undefined ? 0 : Math.min(1, Math.max(0, 1 - (left ?? 0) / (DRAW_DELAY_SLOTS + 1)));

  // Once the target block exists, finish the draw automatically (permissionless crank).
  useEffect(() => {
    if (!passed || isMockMode) return;
    const key = `draw:${pool.round + 1}`;
    if (watch.fired.has(key)) return;
    watch.fired.add(key);
    void runDraw(pool).then((res) => {
      if (!res.ok) setResult(res);
    });
  }, [passed, pool, runDraw]);

  return (
    <Card className="bg-ink text-white">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold-bright">Draw #{pool.round + 1} · live</p>
      <h2 className="mt-3 text-2xl font-semibold sm:text-3xl">{passed ? "Reading the winning block…" : "Waiting for the winning block"}</h2>
      <p className="mt-2 text-white/70">
        Deposits are frozen at {formatUsd(pool.snapshotTotal, { cents: false })}. The winner comes from the hash of block{" "}
        <span className="num font-semibold text-white">{target.toString()}</span>, which nobody can know in advance.
      </p>
      <div className="mt-6 flex items-end gap-6">
        <div>
          <p className="text-sm text-white/60">Blocks to go</p>
          <p className="num text-6xl font-semibold">{left === null ? "…" : left}</p>
        </div>
        <div>
          <p className="text-sm text-white/60">About</p>
          <p className="num text-3xl font-semibold">{left === null ? "…" : `${Math.ceil((left * APPROX_SLOT_MS) / 1000)}s`}</p>
        </div>
      </div>
      <div className="mt-5 h-2 overflow-hidden rounded-full bg-white/15">
        <div className="h-full rounded-full bg-gold-bright transition-[width] duration-500" style={{ width: `${progress * 100}%` }} />
      </div>
      <p className="mt-3 text-sm text-white/60">
        Current block: <span className="num">{slot === undefined ? "…" : slot.toString()}</span>
      </p>
      {passed && !isMockMode && result && (
        <div className="mt-5 space-y-3">
          <Notice tone="error">{result.message}</Notice>
          {session?.kind === "phantom" && (
            <Button
              variant="gold"
              busy={busy}
              onClick={async () => {
                setBusy(true);
                setResult(await runDraw(pool));
                setBusy(false);
              }}
            >
              Finish the draw with Phantom
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

function WaitingForDraw({ pool }: { pool: PoolView }) {
  const now = useNowSecs();
  const { runDraw } = useSaverActions();
  const [result, setResult] = useState<ActionResult | null>(null);
  const [busy, setBusy] = useState(false);
  const due = now > 0 && now >= pool.nextDrawAt && pool.prizePot > BigInt(0) && pool.totalPrincipal > BigInt(0);

  // When the countdown reaches zero, start the draw for everyone watching (live mode only).
  useEffect(() => {
    if (!due || isMockMode) return;
    const key = `start:${pool.round + 1}`;
    if (watch.fired.has(key)) return;
    watch.fired.add(key);
    void runDraw(pool).then((res) => {
      if (!res.ok) setResult(res);
    });
  }, [due, pool, runDraw]);

  return (
    <Card>
      <Label>Next draw · #{pool.round + 1}</Label>
      <div className="mt-3">
        <Countdown target={pool.nextDrawAt} doneLabel="Starting the draw…" />
      </div>
      <div className="mt-6 rounded-2xl bg-gold-soft p-4">
        <Label>Prize</Label>
        <p className="num text-4xl font-semibold text-gold">{formatUsd(pool.prizePot)}</p>
      </div>
      <p className="mt-4 text-sm text-muted">
        When the countdown ends, deposits freeze and the winner is taken from a future block&apos;s hash. Keep this page open to
        watch it happen.
      </p>
      {(isMockMode || due) && (
        <Button
          className="mt-5"
          variant="gold"
          block
          busy={busy}
          onClick={async () => {
            setBusy(true);
            setResult(await runDraw(pool));
            setBusy(false);
          }}
        >
          {isMockMode ? "Run a demo draw now" : "Start the draw"}
        </Button>
      )}
      {result && !result.ok && (
        <div className="mt-4">
          <Notice tone="error">{result.message}</Notice>
        </div>
      )}
    </Card>
  );
}

export function LiveDraw() {
  const { data: pool, error } = usePool();
  const { session } = useSession();
  const watched = useWatchedRound();

  useEffect(() => {
    if (pool?.status === "drawing") setWatchedRound(pool.round + 1);
  }, [pool?.status, pool?.round]);

  const revealRound = pool && pool.status === "open" && watched !== null && pool.round >= watched ? watched : null;
  const { data: revealDraw } = useDraw(revealRound);

  if (pool === null || (error && !pool)) return <PoolUnavailable error={error} />;
  if (!pool) {
    return (
      <Card>
        <Skeleton className="h-6 w-40" />
        <Skeleton className="mt-4 h-16 w-64" />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {revealDraw && <WinnerReveal key={revealDraw.round} draw={revealDraw} mine={session?.address ?? null} />}
      {pool.status === "drawing" ? <Drawing pool={pool} /> : <WaitingForDraw pool={pool} />}
    </div>
  );
}

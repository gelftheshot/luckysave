"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useSaverActions, type ActionResult } from "@/lib/actions";
import { useCircle } from "@/lib/circle-context";
import { describeInterval } from "@/lib/circles";
import { isMockMode } from "@/lib/config";
import { APPROX_SLOT_MS, DRAW_DELAY_SLOTS, LEADER_GAP_SLOTS } from "@/lib/constants";
import { currentCopy } from "@/lib/errors";
import { formatUsd, formatUsdShort, shortAddress } from "@/lib/format";
import { useDraw, useDrawSignature, useNowSecs, usePool, useSlot } from "@/lib/hooks";
import { drawReadyAfterSlot, type DrawRecordView, type PoolView } from "@/lib/program";
import { useSession } from "@/lib/session";
import { Countdown } from "./Countdown";
import { PoolUnavailable } from "./PoolStats";
import { Button, Card, Label, Notice, Skeleton, TxLink } from "./ui";

// Per circle (pool address): which round this tab watched being drawn, and when each automatic crank last fired.
const watch = { rounds: new Map<string, number>(), lastRun: new Map<string, number>(), listeners: new Set<() => void>() };

/** How often a watching tab asks the server crank again while a step is due and not done yet. */
const AUTO_RETRY_MS = 8_000;

/** True when the automatic crank for `key` may fire now (at most once per AUTO_RETRY_MS in this tab). */
function claimAutoRun(key: string): boolean {
  const now = Date.now();
  if (now - (watch.lastRun.get(key) ?? 0) < AUTO_RETRY_MS) return false;
  watch.lastRun.set(key, now);
  return true;
}

/**
 * Runs `run` now and then every AUTO_RETRY_MS while the effect lives: the
 * server can answer "not yet" (the chain clock lags, the target block was
 * skipped) or decline for a while, and the draw should still finish by itself.
 */
function autoRetry(key: string, run: () => void): () => void {
  const attempt = () => {
    if (claimAutoRun(key)) run();
  };
  attempt();
  const timer = setInterval(attempt, AUTO_RETRY_MS);
  return () => clearInterval(timer);
}

function setWatchedRound(pool: string, round: number) {
  if (watch.rounds.get(pool) === round) return;
  watch.rounds.set(pool, round);
  watch.listeners.forEach((l) => l());
}
function useWatchedRound(pool: string) {
  return useSyncExternalStore(
    (cb) => {
      watch.listeners.add(cb);
      return () => watch.listeners.delete(cb);
    },
    () => watch.rounds.get(pool) ?? null,
    () => null,
  );
}

function WinnerReveal({ draw, mine }: { draw: DrawRecordView; mine: string | null }) {
  const [tick, setTick] = useState(0);
  const [done, setDone] = useState(false);
  const { data: signature } = useDrawSignature(draw.round);
  const { paths } = useCircle();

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
            <p className="num mt-6 break-words text-4xl font-semibold min-[400px]:text-5xl sm:text-6xl">{formatUsd(draw.prize)}</p>
            <p className="mt-2 text-white/70">
              {won ? "That's you! The prize was added to your savings." : "was added to their savings. Everyone else's savings are unchanged."}
            </p>
            <p className="mt-1 text-xs text-white/50">Demo prize funded separately with test tokens.</p>
            <div className="mt-6 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
              <Link href={paths.draw(draw.round)} className="rounded-2xl bg-white px-5 py-3 font-semibold text-ink hover:bg-brand-soft">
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

  // The draw mixes two blocks: A, the first at or after the target slot, and B, the first at or
  // after target + 8 (normally another block producer). It can run once the clock passes B's slot.
  const target = pool.targetSlot;
  const ready = drawReadyAfterSlot(pool);
  const passed = slot !== undefined && slot > ready;
  const left = slot === undefined ? null : ready >= slot ? Number(ready - slot) + 1 : 0;
  const progress =
    slot === undefined ? 0 : Math.min(1, Math.max(0, 1 - (left ?? 0) / (DRAW_DELAY_SLOTS + LEADER_GAP_SLOTS + 1)));

  // Once both blocks exist, finish the draw automatically through the server crank (permissionless),
  // retrying until it is done. Never with the wallet: that needs a click.
  useEffect(() => {
    if (!passed || isMockMode) return;
    let live = true;
    const stop = autoRetry(`${pool.address}:draw:${pool.round + 1}:${pool.targetSlot}`, () => {
      void runDraw(pool, { wallet: false }).then((res) => {
        if (live && !res.ok && res.step !== "none") setResult(res);
      });
    });
    return () => {
      live = false;
      stop();
    };
  }, [passed, pool, runDraw]);

  return (
    <Card className="bg-ink text-white">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold-bright">Draw #{pool.round + 1} · live</p>
      <h2 className="mt-3 text-2xl font-semibold sm:text-3xl">{passed ? "Reading the two winning blocks…" : "Waiting for the winning blocks"}</h2>
      <p className="mt-2 text-white/70">
        Savings are frozen: {formatUsdShort(pool.snapshotTotal)} held since the last draw is in this one. The winner
        comes from the hashes of two blocks that don&apos;t exist yet, from two leader windows: the first block from slot{" "}
        <span className="num font-semibold text-white">{target.toString()}</span> on, and the first from slot{" "}
        <span className="num font-semibold text-white">{ready.toString()}</span> on.
      </p>
      <p className="mt-2 text-sm text-white/55">
        The producer of the later block could still bias the result by skipping its slot; a VRF (MagicBlock or ORAO) is the
        planned upgrade. Once it&apos;s done, anyone can verify the calculation.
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
          <Notice tone={result.ok ? "success" : "error"}>
            {currentCopy(result.message)} {result.ok && <TxLink signature={result.signature} />}
          </Notice>
          {!result.ok &&
            (session?.kind === "phantom" ? (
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
            ) : (
              <p className="text-sm text-white/70">This page keeps trying. Anyone with a Phantom wallet can also finish the draw.</p>
            ))}
        </div>
      )}
    </Card>
  );
}

/** Steps of an automatic crank run that need no notice on the page. */
const QUIET_STEPS = new Set<ActionResult["step"]>(["start_draw", "sponsored", "none"]);

function WaitingForDraw({ pool, compact }: { pool: PoolView; compact: boolean }) {
  const now = useNowSecs();
  const { featured, paths } = useCircle();
  const { runDraw } = useSaverActions();
  const [result, setResult] = useState<ActionResult | null>(null);
  const [busy, setBusy] = useState(false);
  const timeUp = now > 0 && now >= pool.nextDrawAt;
  const hasSavers = pool.totalPrincipal > BigInt(0);
  const hasPrize = pool.prizePot > BigInt(0);
  const due = timeUp && hasPrize && hasSavers;
  // The featured circle's empty pot gets a devnet sponsor prize from the server crank, which then starts the draw.
  const autoDue = timeUp && hasSavers && (hasPrize || featured);

  // When the countdown reaches zero, start the draw for everyone watching (live mode only), through the server
  // crank and retrying until it starts. Never with the wallet: the "Run the draw" button does that.
  useEffect(() => {
    if (!autoDue || isMockMode) return;
    let live = true;
    const stop = autoRetry(`${pool.address}:start:${pool.round + 1}:${pool.nextDrawAt}`, () => {
      void runDraw(pool, { wallet: false }).then((res) => {
        if (live && !QUIET_STEPS.has(res.step)) setResult(res);
      });
    });
    return () => {
      live = false;
      stop();
    };
  }, [autoDue, pool, runDraw]);

  const run = async () => {
    setBusy(true);
    setResult(await runDraw(pool));
    setBusy(false);
  };

  if (compact) {
    // On a circle's page the countdown is already in the stats: a slim bar that turns into "Run the draw" when due.
    const canRun = due || isMockMode;
    const waiting = !timeUp
      ? "Anyone can run the draw once the countdown ends."
      : !hasSavers
        ? "The countdown has ended, but nobody is saving here yet."
        : featured
          ? "The countdown has ended and the prize pot is empty. On this devnet demo a sponsor adds the prize; anyone can add to it too."
          : "The countdown has ended, but the prize pot is empty. Add to it to run the draw.";
    return (
      <Card className={due ? "bg-ink text-white" : undefined}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className={`text-xs font-semibold uppercase tracking-[0.2em] ${due ? "text-gold-bright" : "text-muted"}`}>
              Draw #{pool.round + 1}
            </p>
            <p className="mt-1 font-semibold">{due ? "The draw is due. Anyone can run it." : waiting}</p>
            <p className={`mt-1 text-sm ${due ? "text-white/70" : "text-muted"}`}>
              Savings freeze, then the winner comes from the hashes of two future blocks. Anyone can verify the calculation
              afterwards.
              {isMockMode && !due && " Sample mode: try one now."}
            </p>
          </div>
          <Button variant={canRun ? "gold" : "secondary"} className="shrink-0" busy={busy} disabled={!canRun} onClick={run}>
            {isMockMode && !due ? "Run a sample draw" : "Run the draw"}
          </Button>
        </div>
        {result && result.step !== "start_draw" && (
          <div className="mt-4">
            <Notice tone={result.ok ? "success" : "error"}>
              {currentCopy(result.message)} {result.ok && <TxLink signature={result.signature} />}
            </Notice>
          </div>
        )}
      </Card>
    );
  }

  // Why the draw has not started although the countdown is over: start_draw needs savers and a prize.
  const blocker = !timeUp || isMockMode ? null : !hasSavers ? "savers" : !hasPrize ? "prize" : null;

  return (
    <Card>
      <Label>Next draw · #{pool.round + 1}</Label>
      <div className="mt-3">
        <Countdown
          target={pool.nextDrawAt}
          doneLabel={blocker === "savers" ? "Waiting for savers" : blocker === "prize" ? "Waiting for a prize" : "Starting the draw…"}
        />
      </div>
      {blocker === "savers" && (
        <p className="mt-2 text-sm text-muted">
          The countdown is over, but nobody is saving in this circle yet. The draw starts once someone is.{" "}
          <Link href={paths.home} className="font-semibold text-brand hover:underline">
            Start saving
          </Link>
        </p>
      )}
      {blocker === "prize" && (
        <p className="mt-2 text-sm text-muted">
          {featured
            ? "The prize pot is empty. On this devnet demo a sponsor adds the next prize, and the draw starts right after. Anyone can add to it too. "
            : "The prize pot is empty: add to it, and the draw can run. "}
          <Link href={paths.fund} className="font-semibold text-brand hover:underline">
            Add to the prize
          </Link>
        </p>
      )}
      <div className="mt-6 rounded-2xl bg-gold-soft p-4">
        <Label>Prize</Label>
        <p className="num text-4xl font-semibold text-gold">{formatUsd(pool.prizePot)}</p>
        <p className="mt-1 text-xs text-gold/90">
          Demo prize funded separately with test tokens; your deposit is never used for prizes. Lending yield is planned.
        </p>
      </div>
      <p className="mt-4 text-sm text-muted">
        When the countdown ends, deposits freeze and the winner is taken from the hashes of two future blocks. Keep this
        page open to watch it happen. This circle draws {describeInterval(pool.drawIntervalSecs)}.
      </p>
      {(isMockMode || due) && (
        <Button className="mt-5" variant="gold" block busy={busy} onClick={run}>
          {isMockMode ? "Run a sample draw now" : "Start the draw"}
        </Button>
      )}
      {result && !QUIET_STEPS.has(result.step) && (
        <div className="mt-4">
          <Notice tone={result.ok ? "success" : "error"}>{currentCopy(result.message)}</Notice>
        </div>
      )}
    </Card>
  );
}

/**
 * The live draw of the circle in context: countdown, "start the draw", the
 * wait for its two blocks (finished automatically), then the reveal.
 * `compact` (a circle's page) hides the countdown card until the draw is due.
 */
export function LiveDraw({ compact = false }: { compact?: boolean }) {
  const { data: pool, error } = usePool();
  const { session } = useSession();
  const { address } = useCircle();
  const watched = useWatchedRound(address);

  useEffect(() => {
    if (pool?.status === "drawing") setWatchedRound(pool.address, pool.round + 1);
  }, [pool?.status, pool?.round, pool?.address]);

  const revealRound = pool && pool.status === "open" && watched !== null && pool.round >= watched ? watched : null;
  const { data: revealDraw } = useDraw(revealRound);

  if (pool === null || (error && !pool)) return compact ? null : <PoolUnavailable error={error} />;
  if (!pool) {
    return compact ? null : (
      <Card>
        <Skeleton className="h-6 w-40" />
        <Skeleton className="mt-4 h-16 w-64" />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4 empty:hidden">
      {revealDraw && <WinnerReveal key={revealDraw.round} draw={revealDraw} mine={session?.address ?? null} />}
      {pool.status === "drawing" ? <Drawing pool={pool} /> : <WaitingForDraw pool={pool} compact={compact} />}
    </div>
  );
}

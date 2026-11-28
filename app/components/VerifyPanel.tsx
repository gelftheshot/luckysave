"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatUsd, shortAddress } from "@/lib/format";
import type { DrawRecordView } from "@/lib/program";
import { verifyDraw, type DrawVerification } from "@/lib/verifyDraw";
import { Button, Card, cx } from "./ui";

function Check({ ok }: { ok: boolean | undefined }) {
  if (ok === undefined) return null;
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold",
        ok ? "bg-brand-soft text-brand-deep" : "bg-danger-soft text-danger",
      )}
    >
      {ok ? "✓ matches on-chain record" : "✗ does not match"}
    </span>
  );
}

function Hex({ children }: { children: ReactNode }) {
  return <code className="block break-all rounded-xl bg-paper px-3 py-2 font-mono text-xs leading-relaxed text-ink">{children}</code>;
}

function Step({ n, title, children, visible }: { n: number; title: string; children: ReactNode; visible: boolean }) {
  if (!visible) return null;
  return (
    <li className="animate-rise border-t border-line pt-5">
      <div className="flex items-center gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-xs font-semibold text-white">{n}</span>
        <h3 className="font-semibold">{title}</h3>
      </div>
      <div className="mt-3 space-y-3 text-sm sm:pl-10">{children}</div>
    </li>
  );
}

/** Runs the SPEC verification algorithm in the browser on the DrawRecord and shows every step. */
export function VerifyPanel({ draw }: { draw: DrawRecordView }) {
  const [result, setResult] = useState<DrawVerification | null>(null);
  const [shown, setShown] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
  }, []);

  function run() {
    const verification = verifyDraw({
      slotHash: draw.slotHash,
      pool: draw.pool,
      round: draw.round,
      snapshotTotal: draw.snapshotTotal,
      savers: draw.savers,
      random: draw.random,
      ticket: draw.ticket,
      winnerIndex: draw.winnerIndex,
      winner: draw.winner,
    });
    setResult(verification);
    setShown(1);
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => {
      setShown((s) => {
        if (s >= 5 && timer.current) clearInterval(timer.current);
        return Math.min(s + 1, 5);
      });
    }, 650);
  }

  const total = result?.ticket.snapshotTotal ?? draw.snapshotTotal;

  return (
    <Card>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold">Verify this draw</h2>
          <p className="mt-1 text-sm text-muted">
            Recompute the winner yourself from the public record. Nothing is sent anywhere: it all runs in your browser.
          </p>
        </div>
        <Button onClick={run} className="shrink-0">
          {result ? "Run again" : "Verify this draw"}
        </Button>
      </div>

      {result && (
        <ol className="mt-6 space-y-5">
          <Step n={1} visible={shown >= 1} title="Collect the public inputs">
            <p>
              The block hash of slot <b className="num">{draw.hashSlot.toString()}</b> (the first block at or after the target
              slot <span className="num">{draw.targetSlot.toString()}</span>, chosen after deposits were frozen):
            </p>
            <Hex>{result.inputs.slotHashHex}</Hex>
            <p>The pool address ({shortAddress(result.inputs.poolBase58, 6)}) as 32 bytes:</p>
            <Hex>{result.inputs.poolHex}</Hex>
            <p>
              The round number {result.inputs.round} as 4 little-endian bytes: <code className="font-mono">{result.inputs.roundLeHex}</code>
            </p>
          </Step>

          <Step n={2} visible={shown >= 2} title="Hash them together with SHA-256">
            <p>sha256(block hash ‖ pool ‖ round) gives the random value:</p>
            <Hex>{result.random.computedHex}</Hex>
            <Check ok={result.random.matches} />
          </Step>

          <Step n={3} visible={shown >= 3} title="Turn it into a ticket number">
            <p>
              The first 8 bytes <code className="font-mono">{result.ticket.firstEightHex}</code> read as a little-endian number:
            </p>
            <Hex>{result.ticket.r.toLocaleString("en-US")}</Hex>
            <p>
              Modulo the total saved at the freeze ({total.toLocaleString("en-US")} tickets, one per 0.000001 dollar), the winning
              ticket is:
            </p>
            <p className="num text-3xl font-semibold text-gold">#{result.ticket.computed?.toLocaleString("en-US") ?? "—"}</p>
            <Check ok={result.ticket.matches} />
          </Step>

          <Step n={4} visible={shown >= 4} title="Find who holds that ticket">
            <p>Savers in pool order, each holding a range of tickets equal to their balance:</p>
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line text-xs">
              {result.walk.rows.map((row) => (
                <li key={row.index} className={cx("px-3 py-2", row.isWinner && "bg-gold-soft font-semibold")}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono">
                      #{row.index} {shortAddress(row.owner)}
                    </span>
                    <span className="num">{formatUsd(row.balance)}</span>
                  </div>
                  <div className="num mt-0.5 break-all text-muted">
                    tickets {row.rangeStart.toLocaleString("en-US")} – {(row.rangeEnd - BigInt(1)).toLocaleString("en-US")}
                    {row.isWinner && <span className="ml-1 text-gold">← holds the winning ticket</span>}
                  </div>
                </li>
              ))}
            </ul>
            <p>
              Winner: saver #{result.walk.winnerIndex ?? "—"} ({result.walk.winner ? shortAddress(result.walk.winner, 6) : "none"})
            </p>
            <Check ok={result.walk.matchesIndex !== false && result.walk.matchesWinner !== false ? true : false} />
          </Step>

          <Step n={5} visible={shown >= 5} title={result.ok ? "Verified" : "Verification failed"}>
            {result.ok ? (
              <p className="rounded-2xl bg-brand-soft px-4 py-3 font-medium text-brand-deep">
                Every step matches the record stored on chain. This draw was picked fairly, by a block hash nobody could know
                in advance.
              </p>
            ) : (
              <ul className="list-disc space-y-1 rounded-2xl bg-danger-soft px-8 py-3 text-danger">
                {result.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
          </Step>
        </ol>
      )}
    </Card>
  );
}

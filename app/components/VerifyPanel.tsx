"use client";

import { useState, type ReactNode } from "react";
import { LEADER_GAP_SLOTS } from "@/lib/constants";
import { formatUsd, shortAddress } from "@/lib/format";
import { producerText, RANDOMNESS_LIMIT, ticketRangeLabel, VERIFY_SCOPE, verifySummary, type VerifyCheck } from "@/lib/guidance";
import { useBlockProducers } from "@/lib/hooks";
import type { DrawRecordView } from "@/lib/program";
import { producerVerdict, verifyDraw, type DrawVerification } from "@/lib/verifyDraw";
import { AddressLink, Button, Card, cx } from "./ui";

function Check({ ok, yes = "matches the on-chain record", no = "does not match" }: { ok: boolean | undefined; yes?: string; no?: string }) {
  if (ok === undefined) return null;
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold",
        ok ? "bg-brand-soft text-brand-deep" : "bg-danger-soft text-danger",
      )}
    >
      {ok ? `✓ ${yes}` : `✗ ${no}`}
    </span>
  );
}

function Hex({ children }: { children: ReactNode }) {
  return <code className="block break-all rounded-xl bg-paper px-3 py-2 font-mono text-xs leading-relaxed text-ink">{children}</code>;
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="border-t border-line pt-5 first:border-t-0 first:pt-0">
      <div className="flex items-center gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-xs font-semibold text-white">{n}</span>
        <h3 className="font-semibold">{title}</h3>
      </div>
      <div className="mt-3 space-y-3 text-sm sm:pl-10">{children}</div>
    </li>
  );
}

function Producer({ address }: { address: string | null | undefined }) {
  if (address === undefined) return <span className="text-muted">looking up who made it…</span>;
  if (address === null) return <span className="text-muted">its producer is no longer in the network&apos;s schedule</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      made by validator <AddressLink address={address}>{shortAddress(address, 6)}</AddressLink>
    </span>
  );
}

/** One of the draw's two blocks: its slot, why that slot, its hash and who made it. */
function BlockInput(p: { label: "A" | "B"; slot: bigint; from: bigint; hashHex: string; producer: string | null | undefined }) {
  return (
    <div className="rounded-2xl border border-line p-3">
      <p>
        <b>Block {p.label}</b>, slot <b className="num">{p.slot.toString()}</b>: the first block at or after slot{" "}
        <span className="num">{p.from.toString()}</span>.
      </p>
      <p className="mt-1 text-xs">
        <Producer address={p.producer} />
      </p>
      <div className="mt-2">
        <Hex>{p.hashHex}</Hex>
      </div>
    </div>
  );
}

function verify(draw: DrawRecordView): DrawVerification {
  return verifyDraw({
    slotHashA: draw.slotHashA,
    slotHashB: draw.slotHashB,
    pool: draw.pool,
    round: draw.round,
    snapshotTotal: draw.snapshotTotal,
    savers: draw.savers,
    targetSlot: draw.targetSlot,
    hashSlotA: draw.hashSlotA,
    hashSlotB: draw.hashSlotB,
    random: draw.random,
    ticket: draw.ticket,
    winnerIndex: draw.winnerIndex,
    winner: draw.winner,
  });
}

function CheckList({ checks }: { checks: VerifyCheck[] }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-2" aria-label="Checks">
      {checks.map((c) => (
        <li
          key={c.id}
          className={cx(
            "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold",
            c.ok ? "bg-white text-brand-deep" : "bg-white text-danger",
          )}
        >
          <span aria-hidden>{c.ok ? "✓" : "✗"}</span>
          {c.label}
        </li>
      ))}
    </ul>
  );
}

/** The verdict, right under the button: what matched, and what a matching calculation does not prove. */
function Verdict({ draw, result }: { draw: DrawRecordView; result: DrawVerification }) {
  const summary = verifySummary(result);
  if (!summary.ok) {
    return (
      <div className="rounded-2xl border border-danger/25 bg-danger-soft px-4 py-4 text-danger">
        <p className="text-lg font-semibold">✗ Verification failed</p>
        <p className="mt-1 text-sm">The recomputed draw does not match the record stored on chain:</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          {result.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
        <CheckList checks={summary.checks} />
        <p className="mt-3 text-sm">
          Compare it with the on-chain record yourself: <AddressLink address={draw.address} />
        </p>
      </div>
    );
  }
  const winner = result.walk.winnerIndex;
  return (
    <div className="rounded-2xl border border-brand/20 bg-brand-soft px-4 py-4 text-brand-deep">
      <p className="text-lg font-semibold">✓ Calculation verified</p>
      <p className="mt-1 text-sm">The recorded weights, ticket and winner match the published rule.</p>
      <CheckList checks={summary.checks} />
      {winner !== null && result.ticket.computed !== null && (
        <p className="mt-3 text-sm">
          Ticket <span className="num font-semibold">#{result.ticket.computed.toLocaleString("en-US")}</span> of{" "}
          <span className="num">{result.ticket.snapshotTotal.toLocaleString("en-US")}</span> belongs to saver #{winner} (
          <span className="font-mono">{shortAddress(result.walk.rows[winner].owner, 5)}</span>), who won {formatUsd(draw.prize)}.
        </p>
      )}
      <p className="mt-3 text-sm text-ink">{VERIFY_SCOPE}</p>
    </div>
  );
}

/** Runs the SPEC verification algorithm in the browser on the DrawRecord: a short verdict first, every step on request. */
export function VerifyPanel({ draw }: { draw: DrawRecordView }) {
  const [result, setResult] = useState<DrawVerification | null>(null);
  const [runs, setRuns] = useState(0);
  // Who made blocks A and B, from the network's leader schedule (looked up once the check runs).
  const { data: known } = useBlockProducers(result ? draw : null);

  function run() {
    setResult(verify(draw));
    setRuns((n) => n + 1);
  }

  const total = result?.ticket.snapshotTotal ?? draw.snapshotTotal;
  const slotBFrom = draw.targetSlot + BigInt(LEADER_GAP_SLOTS);

  return (
    <Card>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold">Verify this draw</h2>
          <p className="mt-1 text-sm text-muted">
            Recompute the winner yourself from the public record. Nothing is sent anywhere: it all runs in your browser.
          </p>
        </div>
        <Button onClick={run} className="shrink-0">
          {result ? "Run again" : "Verify this draw"}
        </Button>
      </div>

      <div role="status" aria-live="polite" aria-atomic="true">
        {result && (
          <div key={runs} className="mt-5 animate-rise">
            <Verdict draw={draw} result={result} />
          </div>
        )}
      </div>

      {result && (
        <>
          <div className="mt-4 rounded-2xl bg-paper px-4 py-3 text-sm">
            <p className="font-semibold">Where the randomness came from</p>
            <p className="mt-1">
              The hashes of block {draw.hashSlotA.toString()} and block {draw.hashSlotB.toString()}, made after the savings
              were frozen. {producerText(producerVerdict(result.slots, known))}
            </p>
            <p className="mt-1 text-muted">{RANDOMNESS_LIMIT}</p>
          </div>

          <details className="group mt-4 rounded-2xl border border-line">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold marker:hidden">
              <span>Show the math and public inputs</span>
              <span aria-hidden className="text-muted transition-transform group-open:rotate-180">
                ▾
              </span>
            </summary>
            <ol className="space-y-5 border-t border-line px-4 py-5">
              <Step n={1} title="Collect the public inputs">
                <p>
                  When the savings were frozen, the program picked target slot <b className="num">{draw.targetSlot.toString()}</b>.
                  It then read the hashes of two blocks that did not exist yet, from the network&apos;s own record of recent
                  blocks:
                </p>
                <BlockInput label="A" slot={draw.hashSlotA} from={draw.targetSlot} hashHex={result.inputs.slotHashAHex} producer={known?.a} />
                <BlockInput label="B" slot={draw.hashSlotB} from={slotBFrom} hashHex={result.inputs.slotHashBHex} producer={known?.b} />
                <Check ok={result.slots.followRule} yes="both blocks are where the rule says" no="the block slots break the rule" />
                <p>The pool address ({shortAddress(result.inputs.poolBase58, 6)}) as 32 bytes:</p>
                <Hex>{result.inputs.poolHex}</Hex>
                <p>
                  The round number {result.inputs.round} as 4 little-endian bytes:{" "}
                  <code className="font-mono">{result.inputs.roundLeHex}</code>
                </p>
              </Step>

              <Step n={2} title="Hash them together with SHA-256">
                <p>sha256(hash A ‖ hash B ‖ pool ‖ round), 100 bytes in this order, gives the random value:</p>
                <Hex>{result.random.computedHex}</Hex>
                <Check ok={result.random.matches} />
              </Step>

              <Step n={3} title="Turn it into a ticket number">
                <p>
                  The first 8 bytes <code className="font-mono">{result.ticket.firstEightHex}</code> read as a little-endian
                  number:
                </p>
                <Hex>{result.ticket.r.toLocaleString("en-US")}</Hex>
                <p>
                  Modulo the total weight frozen for this draw ({total.toLocaleString("en-US")} tickets, one per 0.000001 dollar
                  held since the previous draw), the winning ticket is:
                </p>
                <p className="num text-3xl font-semibold text-gold">#{result.ticket.computed?.toLocaleString("en-US") ?? "—"}</p>
                <Check ok={result.ticket.matches} />
              </Step>

              <Step n={4} title="Find who holds that ticket">
                <p>
                  Savers in pool order, each holding a range of tickets equal to their draw weight: the money they held since
                  the previous draw (&ldquo;counted&rdquo;). Money added later counts from the next draw, so a saver whose money
                  is all new holds no tickets this time.
                </p>
                <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line text-xs">
                  {result.walk.rows.map((row) => (
                    <li key={row.index} className={cx("px-3 py-2", row.isWinner && "bg-gold-soft font-semibold")}>
                      <div className="flex flex-wrap items-center justify-between gap-x-2">
                        <span className="font-mono">
                          #{row.index} {shortAddress(row.owner)}
                        </span>
                        <span className="num">counted: {formatUsd(row.balance)}</span>
                      </div>
                      <div className="num mt-0.5 break-words text-muted">
                        {ticketRangeLabel(row)}
                        {row.isWinner && <span className="ml-1 text-gold">← holds the winning ticket</span>}
                      </div>
                    </li>
                  ))}
                </ul>
                <p>
                  Winner: saver #{result.walk.winnerIndex ?? "—"} ({result.walk.winner ? shortAddress(result.walk.winner, 6) : "none"})
                </p>
                <Check ok={result.walk.matchesIndex !== false && result.walk.matchesWinner !== false} />
              </Step>
            </ol>
          </details>
        </>
      )}
    </Card>
  );
}

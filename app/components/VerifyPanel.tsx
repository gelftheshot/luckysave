"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { LEADER_GAP_SLOTS } from "@/lib/constants";
import { formatUsd, shortAddress } from "@/lib/format";
import { useBlockProducers } from "@/lib/hooks";
import type { DrawRecordView } from "@/lib/program";
import { producerVerdict, verifyDraw, type DrawVerification } from "@/lib/verifyDraw";
import { AddressLink, Button, Card, cx } from "./ui";

function Check({ ok, yes = "matches on-chain record", no = "does not match" }: { ok: boolean | undefined; yes?: string; no?: string }) {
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

/** Plain words on who contributed the randomness, as far as the record and the leader schedule show. */
function WhoContributed({ verdict }: { verdict: ReturnType<typeof producerVerdict> }) {
  const text = {
    different: "Two different block producers contributed randomness to this draw.",
    "same-producer":
      "Both blocks came from the same producer this time. That happens when one validator is scheduled for both slots.",
    "same-block": "No block was made in the 8 slots after the target, so blocks A and B are the same block this time.",
    unknown:
      "Each block producer makes 4 blocks in a row, so blocks 8 slots apart normally come from two different producers.",
  }[verdict];
  return (
    <p
      className={cx(
        "rounded-2xl px-4 py-3",
        verdict === "different" ? "bg-brand-soft font-medium text-brand-deep" : "bg-paper text-ink",
      )}
    >
      {verdict === "different" && "✓ "}
      {text}
    </p>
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

/** Runs the SPEC verification algorithm in the browser on the DrawRecord and shows every step. */
export function VerifyPanel({ draw }: { draw: DrawRecordView }) {
  const [result, setResult] = useState<DrawVerification | null>(null);
  const [shown, setShown] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  // Who made blocks A and B, from the network's leader schedule (looked up once the check runs).
  const { data: known } = useBlockProducers(result ? draw : null);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
  }, []);

  function run() {
    setResult(verify(draw));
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
  const slotBFrom = draw.targetSlot + BigInt(LEADER_GAP_SLOTS);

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
              When the savings were frozen, the program picked target slot <b className="num">{draw.targetSlot.toString()}</b>. It
              then read the hashes of two blocks that did not exist yet, from the network&apos;s own record of recent blocks:
            </p>
            <BlockInput label="A" slot={draw.hashSlotA} from={draw.targetSlot} hashHex={result.inputs.slotHashAHex} producer={known?.a} />
            <BlockInput label="B" slot={draw.hashSlotB} from={slotBFrom} hashHex={result.inputs.slotHashBHex} producer={known?.b} />
            <Check ok={result.slots.followRule} yes="both blocks are where the rule says" no="the block slots break the rule" />
            <WhoContributed verdict={producerVerdict(result.slots, known)} />
            <p>The pool address ({shortAddress(result.inputs.poolBase58, 6)}) as 32 bytes:</p>
            <Hex>{result.inputs.poolHex}</Hex>
            <p>
              The round number {result.inputs.round} as 4 little-endian bytes: <code className="font-mono">{result.inputs.roundLeHex}</code>
            </p>
          </Step>

          <Step n={2} visible={shown >= 2} title="Hash them together with SHA-256">
            <p>sha256(hash A ‖ hash B ‖ pool ‖ round), 100 bytes in this order, gives the random value:</p>
            <Hex>{result.random.computedHex}</Hex>
            <Check ok={result.random.matches} />
          </Step>

          <Step n={3} visible={shown >= 3} title="Turn it into a ticket number">
            <p>
              The first 8 bytes <code className="font-mono">{result.ticket.firstEightHex}</code> read as a little-endian number:
            </p>
            <Hex>{result.ticket.r.toLocaleString("en-US")}</Hex>
            <p>
              Modulo the total weight frozen for this draw ({total.toLocaleString("en-US")} tickets, one per 0.000001 dollar held
              since the previous draw), the winning ticket is:
            </p>
            <p className="num text-3xl font-semibold text-gold">#{result.ticket.computed?.toLocaleString("en-US") ?? "—"}</p>
            <Check ok={result.ticket.matches} />
          </Step>

          <Step n={4} visible={shown >= 4} title="Find who holds that ticket">
            <p>
              Savers in pool order, each holding a range of tickets equal to their draw weight: the money they held since the
              previous draw (&ldquo;counted&rdquo;). Money added later counts from the next draw, so a saver whose money is all
              new holds no tickets this time.
            </p>
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line text-xs">
              {result.walk.rows.map((row) => (
                <li key={row.index} className={cx("px-3 py-2", row.isWinner && "bg-gold-soft font-semibold")}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono">
                      #{row.index} {shortAddress(row.owner)}
                    </span>
                    <span className="num">counted: {formatUsd(row.balance)}</span>
                  </div>
                  <div className="num mt-0.5 break-all text-muted">
                    {row.balance === BigInt(0) ? (
                      "no tickets this draw (all of it was added after the previous draw)"
                    ) : (
                      <>
                        tickets {row.rangeStart.toLocaleString("en-US")} – {(row.rangeEnd - BigInt(1)).toLocaleString("en-US")}
                      </>
                    )}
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
              <>
                <p className="rounded-2xl bg-brand-soft px-4 py-3 font-medium text-brand-deep">
                  Every step matches the record stored on chain. The winner follows from the frozen savings and two block hashes
                  that did not exist when the savings were frozen. Nobody at LuckySave chose it.
                </p>
                <p className="text-xs text-muted">
                  What this cannot rule out: the producer of block B saw block A first, so it could try to skip or rework its
                  block to sway the result. The planned upgrade, a verifiable random function (VRF), closes that gap.
                </p>
              </>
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

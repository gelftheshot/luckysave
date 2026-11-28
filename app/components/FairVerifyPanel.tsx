"use client";

import { useState, type ReactNode } from "react";
import { LEADER_GAP_SLOTS } from "@/lib/constants";
import type { FairDrawView } from "@/lib/fair";
import { rearmsText } from "@/lib/fairView";
import { shortAddress } from "@/lib/format";
import { producerText } from "@/lib/guidance";
import { producerVerdict } from "@/lib/verifyDraw";
import { fairDrawToVerify, tamperTest, verifyFairDraw, type FairVerification, type TamperResult } from "@/lib/verifyFair";
import { useFairProducers } from "./FairData";
import { AddressLink, Button, Card, cx } from "./ui";

function Check({ ok, yes, no }: { ok: boolean | undefined; yes: string; no: string }) {
  if (ok === undefined) return null;
  return (
    <span
      className={cx(
        "inline-flex animate-pop items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold",
        ok ? "bg-brand-soft text-brand-deep" : "bg-danger-soft text-danger",
      )}
    >
      {ok ? `✓ ${yes}` : `✗ ${no}`}
    </span>
  );
}

function Hex({ children, tone = "plain" }: { children: ReactNode; tone?: "plain" | "good" | "bad" }) {
  return (
    <code
      className={cx(
        "block break-all rounded-xl px-3 py-2 font-mono text-xs leading-relaxed",
        tone === "good" ? "bg-brand-soft text-brand-deep" : tone === "bad" ? "bg-danger-soft text-danger" : "bg-paper text-ink",
      )}
    >
      {children}
    </code>
  );
}

function Step({ n, title, ok, children }: { n: number; title: string; ok: boolean | undefined; children: ReactNode }) {
  return (
    <li className="border-t border-line pt-5 first:border-t-0 first:pt-0">
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={cx(
            "grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold text-white transition-colors",
            ok === true ? "bg-brand" : ok === false ? "bg-danger" : "bg-ink",
          )}
        >
          {ok === true ? "✓" : ok === false ? "✗" : n}
        </span>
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

export function FairVerdict({ result, revealed }: { result: FairVerification; revealed: boolean }) {
  if (!result.ok) {
    return (
      <div className="rounded-2xl border border-danger/25 bg-danger-soft px-4 py-4 text-danger">
        <p className="text-lg font-semibold">✗ Verification failed</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          {result.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </div>
    );
  }
  if (!result.complete || !revealed) {
    return (
      <div className="rounded-2xl border border-brand/20 bg-brand-soft px-4 py-4 text-brand-deep">
        <p className="text-lg font-semibold">✓ The list matches its locked fingerprint</p>
        <p className="mt-1 text-sm">The random value and the picks can be checked once the recipients are picked.</p>
      </div>
    );
  }
  return (
    <div className="rounded-2xl border border-brand/20 bg-brand-soft px-4 py-4 text-brand-deep">
      <p className="text-lg font-semibold">✓ Verified</p>
      <p className="mt-1 text-sm">
        The applicant list, the random value and all {result.picks.k} pick{result.picks.k === 1 ? "" : "s"} match the record on
        chain. You recomputed them yourself, in this browser.
      </p>
    </div>
  );
}

export function FairTamper({ result, onUndo }: { result: TamperResult; onUndo: () => void }) {
  const same = result.winnersMatch;
  const list = (w: number[]) => w.map((i) => `#${i + 1}`).join(", ");
  return (
    <div className="animate-rise rounded-2xl border border-danger/25 bg-danger-soft px-4 py-4 text-danger" role="alert">
      <p className="text-lg font-semibold">✗ Tamper test: one name slipped in after the lock</p>
      <p className="mt-1 text-sm">
        We added a made-up applicant (<span className="font-mono">{shortAddress(result.fakeWallet, 5)}</span>) to the end of the
        list, {result.count} names instead of {result.count - 1}, and re-ran the check:
      </p>
      <div className="mt-3 space-y-2 text-sm text-ink">
        <p className="font-semibold text-danger">Fingerprint of the edited list</p>
        <Hex tone="bad">{result.listHashHex}</Hex>
        <p className="font-semibold text-brand-deep">Fingerprint locked on chain</p>
        <Hex tone="good">{result.lockedListHashHex}</Hex>
        <p>
          <Check ok={false} yes="" no="does not match: the edit is caught" />
        </p>
        <p>
          {same
            ? "The picks happen to stay the same this time, but the fingerprint check fails anyway."
            : `The random value changes with the list, so the picks would change too: applicants ${list(result.winners)} instead of ${list(result.realWinners)}.`}
        </p>
      </div>
      <p className="mt-3 text-sm">Nothing was sent anywhere: this only ran in your browser.</p>
      <Button variant="secondary" className="mt-3 min-h-11 px-4 text-sm" onClick={onUndo}>
        Undo the tamper test
      </Button>
    </div>
  );
}

/** Every step of the recomputation, each turning green when it matches the record on chain. */
export function FairVerifySteps({
  draw,
  result,
  producers,
}: {
  draw: FairDrawView;
  result: FairVerification;
  producers: { a: string | null; b: string | null } | undefined;
}) {
  const revealed = draw.revealedAt > 0;
  const slotBFrom = draw.targetSlot + BigInt(LEADER_GAP_SLOTS);
  const rearms = rearmsText(draw.rearms);
  return (
    <ol className="mt-6 space-y-5" aria-label="Verification steps">
      <Step n={1} title="Fingerprint the locked list" ok={result.list.matches}>
        <p>
          sha256 of the {result.list.count} applicant wallet{result.list.count === 1 ? "" : "s"}, 32 bytes each, in the
          order they applied:
        </p>
        <Hex tone={result.list.matches === true ? "good" : result.list.matches === false ? "bad" : "plain"}>{result.list.computedHex}</Hex>
        <Check ok={result.list.matches} yes="matches the fingerprint locked on chain" no="does not match the locked fingerprint" />
        <details className="group rounded-2xl border border-line">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 font-semibold marker:hidden">
            <span>Show the {result.list.count} wallets</span>
            <span aria-hidden className="text-muted transition-transform group-open:rotate-180">
              ▾
            </span>
          </summary>
          <ol className="max-h-64 divide-y divide-line overflow-y-auto border-t border-line font-mono text-xs">
            {result.list.wallets.map((w, i) => (
              <li key={`${w}-${i}`} className="flex gap-3 px-4 py-1.5">
                <span className="num w-8 shrink-0 text-muted">#{i + 1}</span>
                <span className="break-all">{w}</span>
              </li>
            ))}
          </ol>
        </details>
      </Step>

      {revealed && (
        <Step n={2} title="Mix in two block hashes" ok={result.random.matches === undefined ? undefined : result.random.matches && result.slots.followRule !== false}>
          <div className="rounded-2xl border border-line p-3">
            <p>
              <b>Block A</b>, slot <b className="num">{draw.hashSlotA.toString()}</b>: the first block at or after slot{" "}
              <span className="num">{draw.targetSlot.toString()}</span>, set at the lock.
            </p>
            <p className="mt-1 text-xs">
              <Producer address={producers?.a} />
            </p>
            <div className="mt-2">
              <Hex>{result.random.slotHashAHex}</Hex>
            </div>
          </div>
          <div className="rounded-2xl border border-line p-3">
            <p>
              <b>Block B</b>, slot <b className="num">{draw.hashSlotB.toString()}</b>: the first block at or after slot{" "}
              <span className="num">{slotBFrom.toString()}</span>, normally another validator.
            </p>
            <p className="mt-1 text-xs">
              <Producer address={producers?.b} />
            </p>
            <div className="mt-2">
              <Hex>{result.random.slotHashBHex}</Hex>
            </div>
          </div>
          <Check ok={result.slots.followRule} yes="both blocks are where the rule says" no="the block slots break the rule" />
          <p className={cx("rounded-2xl px-3 py-2", rearms.notable ? "border border-gold/40 bg-gold-soft" : "bg-paper text-muted")}>
            <b className="text-ink">{rearms.label}.</b> {rearms.detail}
          </p>
          <p>sha256(hash A ‖ hash B ‖ draw address ‖ list fingerprint), 128 bytes in this order, gives the random value:</p>
          <Hex tone={result.random.matches === true ? "good" : result.random.matches === false ? "bad" : "plain"}>
            {result.random.computedHex}
          </Hex>
          <Check ok={result.random.matches} yes="matches the random value on chain" no="does not match the random value on chain" />
          <p className="rounded-2xl bg-paper px-3 py-2 text-muted">
            {producers === undefined && !result.slots.sameBlock
              ? "Looking up who made the two blocks…"
              : producerText(producerVerdict(result.slots, producers))}{" "}
            Two leader windows make this much harder to rig than a single block hash, but not impossible; a VRF is the upgrade
            path.
          </p>
        </Step>
      )}

      {revealed && (
        <Step
          n={3}
          title={result.picks.k === 0 ? "Pick nobody" : `Pick ${result.picks.k} different applicant${result.picks.k === 1 ? "" : "s"}`}
          ok={result.picks.matches}
        >
          {result.picks.k === 0 ? (
            <p>
              The lock offered no grants, because the vault held less than one. The number of picks is the smaller of the grants
              on offer and the applicants, so here it is 0, and nobody is picked.
            </p>
          ) : (
            <p>
              For pick i: r = the first 8 bytes of sha256(random ‖ i), as a number. Then j = i + (r mod the applicants not
              picked yet), and the applicant at position j swaps into place i (positions count from 0, so applicant #1 is
              position 0). Nobody can be picked twice. The number of picks is the smaller of the grants on offer at the lock
              and the applicants.
            </p>
          )}
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line text-xs">
            {result.picks.steps.map((s) => (
              <li key={s.i} className="bg-gold-soft/60 px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-x-2">
                  <span className="font-semibold">Pick #{s.i + 1}</span>
                  <span className="font-mono">
                    applicant #{s.winner + 1} · {shortAddress(s.wallet, 5)}
                  </span>
                </div>
                <div className="num mt-0.5 break-words text-muted">
                  r mod {s.remaining} = {s.offset}, so j = {s.i} + {s.offset} = {s.j}
                </div>
              </li>
            ))}
          </ul>
          <Check ok={result.picks.matches} yes="matches the recipients on chain" no="does not match the recipients on chain" />
        </Step>
      )}
    </ol>
  );
}

/**
 * "Verify this draw" for a grant draw: recomputes the list fingerprint, the
 * random value and every pick in the browser (lib/verifyFair.ts), each step
 * turning green when it matches the record on chain. The tamper test adds one
 * fake name after the lock and shows the check turning red.
 */
export function FairVerifyPanel({ draw }: { draw: FairDrawView }) {
  const [result, setResult] = useState<FairVerification | null>(null);
  const [tamper, setTamper] = useState<TamperResult | null>(null);
  const [runs, setRuns] = useState(0);
  const locked = draw.committedAt > 0;
  const revealed = draw.revealedAt > 0;
  // Who made blocks A and B, from the network's leader schedule (looked up once the check runs).
  const { data: producers } = useFairProducers(result && revealed ? draw : null);

  const [failure, setFailure] = useState<string | null>(null);

  function run() {
    setTamper(null);
    try {
      setResult(verifyFairDraw(draw, producers));
      setFailure(null);
    } catch (err) {
      setResult(null);
      setFailure(err instanceof Error ? err.message : "The record could not be read.");
    }
    setRuns((n) => n + 1);
  }

  function runTamper() {
    try {
      if (!result) setResult(verifyFairDraw(draw, producers));
      setTamper(tamperTest(fairDrawToVerify(draw, producers)));
      setFailure(null);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "The record could not be read.");
    }
  }

  return (
    <section id="verify" className="scroll-mt-24">
      <Card>
        <div className="flex flex-col gap-4">
          <div className="min-w-0">
            <h2 className="text-xl font-semibold">Verify this draw</h2>
            <p className="mt-1 text-sm text-muted">
              Recompute the list fingerprint, the random value and every pick from the public record. It all runs in your
              browser; nothing is sent anywhere.
            </p>
          </div>
          {locked ? (
            <div className="flex flex-col gap-2 min-[480px]:flex-row">
              <Button onClick={run} className="min-[480px]:flex-1">
                {result ? "Run again" : "Verify this draw"}
              </Button>
              {revealed && (
                <Button variant="secondary" onClick={runTamper} className="min-[480px]:flex-1">
                  Tamper test: add one name
                </Button>
              )}
            </div>
          ) : (
            <p className="rounded-2xl bg-paper px-4 py-3 text-sm">
              Nothing to check yet. At the deadline the applicant list is locked and its fingerprint stored on chain, before any
              random number exists. Then you can recompute every step here.
            </p>
          )}
        </div>

        <div role="status" aria-live="polite" aria-atomic="true">
          {failure && (
            <div className="mt-5">
              <p className="rounded-2xl border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-danger">
                ✗ The check couldn&apos;t run on this record: {failure}
              </p>
            </div>
          )}
          {result && !tamper && (
            <div key={runs} className="mt-5 animate-rise">
              <FairVerdict result={result} revealed={revealed} />
            </div>
          )}
        </div>
        {tamper && (
          <div className="mt-5">
            <FairTamper result={tamper} onUndo={() => setTamper(null)} />
          </div>
        )}

        {result && <FairVerifySteps draw={draw} result={result} producers={producers} />}
      </Card>
    </section>
  );
}

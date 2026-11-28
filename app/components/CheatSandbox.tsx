"use client";

import { useCallback, useRef, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import {
  ATTACK_IDS,
  BUSY_MESSAGE,
  loadWorld,
  ruleFor,
  runAttack,
  RULES,
  type AttackId,
  type AttackResult,
  type World,
} from "@/lib/cheat";
import { Button, Card, Notice, Spinner, cx } from "./ui";

const COPY: Record<AttackId, { title: string; attempt: string }> = {
  dust: {
    title: "Save 1 cent to farm chances",
    attempt:
      "Deposit a single cent, again and again, to collect cheap chances to win, or to fill all 64 places in a circle so real savers can't join.",
  },
  redirect: {
    title: "Our own server tries to take a Google user's savings",
    attempt:
      "People who sign in with Google can't sign program transactions themselves, so LuckySave's server key withdraws for them. Here the server asks for a Google saver's money to be paid into its own account instead.",
  },
  overdraw: {
    title: "Withdraw more than you saved",
    attempt: "A saver asks for more than their balance: everything in the circle's vault, including other people's savings and the prize.",
  },
  early: {
    title: "Start the draw early to pick a convenient block",
    attempt:
      "Start the draw before its scheduled time, at a moment the attacker likes, to steer which block's hash picks the winner.",
  },
  randomness: {
    title: "Feed the draw fake randomness",
    attempt:
      "The winner comes from the hashes of two recent blocks, which the draw reads from Solana's own record of them (the SlotHashes sysvar). The attacker passes an account they control instead, filled with hashes they chose.",
  },
  credit: {
    title: "Credit myself money I never deposited",
    attempt:
      "LuckySave's server key records the deposits of Google sign-in savers. Someone who stole that key credits $1,000 to their own wallet without sending any dollars.",
  },
};

type RunState =
  | { status: "idle" }
  | { status: "queued" }
  | { status: "running" }
  | { status: "done"; result: AttackResult }
  | { status: "error" };

/** Live state is read again when it is older than this. */
const WORLD_TTL_MS = 20_000;

const initialRuns = () => Object.fromEntries(ATTACK_IDS.map((id) => [id, { status: "idle" }])) as Record<AttackId, RunState>;

/** /try-to-cheat: one card per attack, each simulated against the live devnet program. */
export function CheatSandbox() {
  const { connection } = useConnection();
  const [runs, setRuns] = useState<Record<AttackId, RunState>>(initialRuns);
  const [runningAll, setRunningAll] = useState(false);
  const world = useRef<{ at: number; value: World } | null>(null);
  const loading = useRef<Promise<World> | null>(null);

  const setRun = useCallback((id: AttackId, state: RunState) => setRuns((prev) => ({ ...prev, [id]: state })), []);

  const getWorld = useCallback(
    async (fresh = false) => {
      const cached = world.current;
      if (!fresh && cached && Date.now() - cached.at < WORLD_TTL_MS) return cached.value;
      // Clicks that arrive while the state is loading share that one read.
      loading.current ??= loadWorld(connection)
        .then((value) => {
          world.current = { at: Date.now(), value };
          return value;
        })
        .finally(() => {
          loading.current = null;
        });
      return loading.current;
    },
    [connection],
  );

  const run = useCallback(
    async (id: AttackId, known?: World) => {
      setRun(id, { status: "running" });
      try {
        const result = await runAttack(connection, id, known ?? (await getWorld()));
        setRun(id, { status: "done", result });
      } catch {
        setRun(id, { status: "error" });
      }
    },
    [connection, getWorld, setRun],
  );

  const runAll = useCallback(async () => {
    setRunningAll(true);
    setRuns(Object.fromEntries(ATTACK_IDS.map((id) => [id, { status: "queued" }])) as Record<AttackId, RunState>);
    try {
      const value = await getWorld(true);
      // One after another: easier to follow, and gentle on devnet's public RPC.
      for (const id of ATTACK_IDS) await run(id, value);
    } catch {
      setRuns(Object.fromEntries(ATTACK_IDS.map((id) => [id, { status: "error" }])) as Record<AttackId, RunState>);
    } finally {
      setRunningAll(false);
    }
  }, [getWorld, run]);

  const results = ATTACK_IDS.flatMap((id) => {
    const state = runs[id];
    return state.status === "done" ? [state.result] : [];
  });
  const refused = results.filter((r) => r.kind === "simulated" && r.verdict.outcome === "refused").length;
  const unavailable = results.filter((r) => r.kind === "unavailable").length;
  const tried = results.length - unavailable;

  return (
    <div className="space-y-4">
      <Card className="bg-ink text-white">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="font-semibold">Six attacks, real program, no wallet needed</p>
            <p className="mt-1 text-sm text-white/75">Simulated on Solana devnet: nothing lands and nothing is paid.</p>
          </div>
          <Button variant="gold" busy={runningAll} onClick={runAll} className="w-full shrink-0 sm:w-auto">
            {runningAll ? "Running attacks…" : "Run all attacks"}
          </Button>
        </div>
        <p aria-live="polite" className="mt-3 text-sm text-white/90 empty:hidden">
          {runningAll
            ? ""
            : [
                tried > 0 && `${refused} of ${tried} ${tried === 1 ? "attack" : "attacks"} refused by the program.`,
                unavailable > 0 && `${unavailable} can't be tried right now.`,
              ]
                .filter(Boolean)
                .join(" ")}
        </p>
      </Card>

      <ol className="space-y-4">
        {ATTACK_IDS.map((id, i) => {
          const state = runs[id];
          const busy = state.status === "running";
          return (
            <li key={id}>
              <Card>
                <article aria-labelledby={`attack-${id}`} aria-busy={busy}>
                  <div className="flex items-start gap-3">
                    <span
                      aria-hidden
                      className="num grid size-8 shrink-0 place-items-center rounded-full bg-ink text-sm font-semibold text-white"
                    >
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h2 id={`attack-${id}`} className="text-lg font-semibold leading-snug">
                        {COPY[id].title}
                      </h2>
                      <p className="mt-1 text-sm text-muted">{COPY[id].attempt}</p>
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    busy={busy}
                    disabled={runningAll}
                    onClick={() => void run(id)}
                    className="mt-4 min-h-11 px-4 text-sm"
                  >
                    {busy ? "Simulating on devnet…" : state.status === "done" ? "Try it again" : "Try this attack"}
                    <span className="sr-only">: {COPY[id].title}</span>
                  </Button>
                  <div aria-live="polite" className="mt-4 empty:hidden">
                    {state.status === "queued" && <p className="text-sm text-muted">Waiting for its turn…</p>}
                    {state.status === "running" && (
                      <p className="flex items-center gap-2 text-sm text-muted">
                        <Spinner /> Building the transaction and asking devnet to simulate it…
                      </p>
                    )}
                    {state.status === "error" && (
                      <Notice tone="error">
                        {BUSY_MESSAGE}
                        {!runningAll && (
                          <button
                            type="button"
                            onClick={() => void run(id)}
                            className="ml-2 font-semibold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger"
                          >
                            Try again
                          </button>
                        )}
                      </Notice>
                    )}
                    {state.status === "done" && <AttackOutcome result={state.result} />}
                  </div>
                </article>
              </Card>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function RefusedBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-danger/25 bg-danger-soft px-2.5 py-1 text-xs font-semibold text-danger">
      <svg aria-hidden viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="8" cy="8" r="6.25" />
        <path d="M3.6 12.4l8.8-8.8" />
      </svg>
      Refused by the program
    </span>
  );
}

/** One attack's result: the program's refusal (or why there is none), the run's accounts, its logs and the Explorer link. */
export function AttackOutcome({ result }: { result: AttackResult }) {
  if (result.kind === "unavailable") {
    return (
      <Notice tone="info">
        <p className="font-semibold">Not possible right now</p>
        <p className="mt-1">{result.reason}</p>
      </Notice>
    );
  }
  const { verdict } = result;
  const details = (
    <>
      <p className="text-sm text-muted">
        <span className="font-medium text-ink">This run: </span>
        {result.scenario}
      </p>
      <ProgramLogs logs={verdict.logs} />
      <a
        href={result.inspectorUrl}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 text-sm font-semibold text-brand underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
      >
        Re-check in Solana Explorer
        <span aria-hidden>↗</span>
        <span className="sr-only">(opens Solana Explorer&apos;s transaction inspector in a new tab)</span>
      </a>
    </>
  );

  if (verdict.outcome === "refused") {
    return (
      <div className="animate-rise space-y-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <RefusedBadge />
          <p className="min-w-0 text-sm">
            <code className="break-all font-mono font-semibold">{verdict.errorName ?? "Unknown error"}</code>
            {verdict.errorCode !== null && <span className="num text-muted"> · error {verdict.errorCode}</span>}
          </p>
        </div>
        <p className="font-medium leading-snug">{ruleFor(verdict.errorName)}</p>
        {!result.matched && RULES[result.expected] && (
          <p className="text-sm text-muted">
            This run hit another rule first. Try again in a few seconds to see the rule this attack targets:{" "}
            {RULES[result.expected]}
          </p>
        )}
        {details}
      </div>
    );
  }

  return (
    <div className="animate-rise space-y-3">
      <Notice tone={verdict.outcome === "allowed" ? "pending" : "info"}>
        {verdict.outcome === "allowed"
          ? "The program accepted this simulation, so this run did not test the rule: the circle may have changed since it was read. Nothing landed. Try it again."
          : `The network stopped this before the program could answer (${verdict.detail ?? "unknown error"}). Try it again.`}
      </Notice>
      {details}
    </div>
  );
}

function ProgramLogs({ logs }: { logs: string[] }) {
  if (logs.length === 0) return null;
  return (
    <details className="rounded-2xl border border-line bg-paper">
      <summary className="cursor-pointer select-none rounded-2xl px-4 py-2.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
        Program logs <span className="text-muted">({logs.length} lines, raw)</span>
      </summary>
      <pre className="max-h-80 overflow-auto border-t border-line px-4 py-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all">
        {logs.map((line, i) => (
          <span key={i} className={cx("block", /Error|failed/i.test(line) && "font-semibold text-danger")}>
            {line}
          </span>
        ))}
      </pre>
    </details>
  );
}

"use client";

import { useState } from "react";
import { useSaverActions, type ActionResult } from "@/lib/actions";
import { withdrawProblem } from "@/lib/circles";
import { MAX_SAVERS, MIN_DEPOSIT } from "@/lib/constants";
import { baseToDecimal, formatUsd, parseUsd } from "@/lib/format";
import { useAppConfig } from "@/lib/hooks";
import type { PoolView } from "@/lib/program";
import { useSession } from "@/lib/session";
import { Button, Card, cx, Notice, TxLink } from "./ui";

type Tab = "deposit" | "withdraw";

export function MoneyPanel({ pool, walletDollars, savings }: { pool: PoolView; walletDollars: bigint | undefined; savings: bigint }) {
  const { deposit, withdraw } = useSaverActions();
  const { session } = useSession();
  const { data: appConfig } = useAppConfig();
  const [tab, setTab] = useState<Tab>("deposit");
  const [input, setInput] = useState("");
  const [useMax, setUseMax] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  /** The step a Google sign-in deposit is on (open box, pay, add to savings). */
  const [status, setStatus] = useState<string | null>(null);

  const amount = parseUsd(input);
  const available = tab === "deposit" ? (walletDollars ?? BigInt(0)) : savings;
  const drawing = pool.status === "drawing";
  const isSaver = pool.savers.some((s) => s.owner === session?.address);
  const full = !isSaver && pool.savers.length >= MAX_SAVERS;
  // Google-login deposits need the circle to use the app's relayer (docs/SPEC.md "Prize circles").
  const googleBlocked =
    session?.kind === "pollar" && appConfig !== undefined && (!appConfig.relayer || pool.relayer !== appConfig.relayer);

  let problem: string | null = null;
  if (input && amount === null) problem = "Enter an amount like 10 or 2.50";
  else if (tab === "deposit" && full) problem = `This circle is full (${MAX_SAVERS} savers)`;
  else if (amount !== null && tab === "deposit" && amount < MIN_DEPOSIT) problem = "The minimum is $1";
  else if (amount !== null && walletDollars !== undefined && amount > available)
    problem = tab === "deposit" ? "That's more than you have in your account" : "That's more than your savings";
  else if (amount !== null && tab === "withdraw" && !useMax) problem = withdrawProblem(amount, savings);

  const blocked = tab === "deposit" && googleBlocked;

  function switchTab(next: Tab) {
    setTab(next);
    setInput("");
    setUseMax(false);
    setResult(null);
  }

  function setAmount(value: bigint, max = false) {
    setInput(baseToDecimal(value));
    setUseMax(max);
    setResult(null);
  }

  async function submit() {
    if (amount === null || problem || blocked) return;
    setBusy(true);
    setResult(null);
    setStatus(null);
    const res = tab === "deposit" ? await deposit(amount, pool, setStatus) : await withdraw(useMax ? "all" : amount, pool);
    setStatus(null);
    setResult(res);
    setBusy(false);
    if (res.ok) {
      setInput("");
      setUseMax(false);
    }
  }

  return (
    <Card>
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-paper p-1" role="tablist">
        {(["deposit", "withdraw"] as const).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => switchTab(t)}
            className={cx(
              "min-h-11 rounded-xl text-sm font-semibold transition-colors",
              tab === t ? "bg-white text-ink shadow-sm" : "text-muted hover:text-ink",
            )}
          >
            {t === "deposit" ? "Add money" : "Withdraw"}
          </button>
        ))}
      </div>

      <label className="mt-5 block text-sm font-medium text-muted" htmlFor="amount">
        {tab === "deposit" ? "How much do you want to save?" : "How much do you want to take out?"}
      </label>
      <div className="mt-2 flex items-center rounded-2xl border border-line bg-white px-4 focus-within:border-brand">
        <span className="text-3xl font-semibold text-muted">$</span>
        <input
          id="amount"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            setUseMax(false);
            setResult(null);
          }}
          className="num w-full bg-transparent px-2 py-3 text-4xl font-semibold outline-none placeholder:text-line"
        />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {tab === "deposit" &&
          [1, 2, 5].map((d) => (
            <button
              key={d}
              onClick={() => setAmount(BigInt(d) * BigInt(1_000_000))}
              className="rounded-full border border-line bg-white px-4 py-2 text-sm font-semibold hover:border-ink/30"
            >
              ${d}
            </button>
          ))}
        <button
          onClick={() => setAmount(available, tab === "withdraw")}
          disabled={available === BigInt(0)}
          className="rounded-full border border-line bg-white px-4 py-2 text-sm font-semibold hover:border-ink/30 disabled:opacity-50"
        >
          {tab === "withdraw" ? "All" : "Max"}
        </button>
      </div>
      <p className="mt-3 text-sm text-muted">
        {tab === "deposit"
          ? `Available in your account: ${walletDollars === undefined ? "…" : formatUsd(walletDollars)} · Minimum $1`
          : `Your savings: ${formatUsd(savings)}`}
      </p>
      {tab === "withdraw" && savings > BigInt(0) && !problem && (
        <p className="mt-1 text-sm text-muted">Take out everything, or leave at least $1 saved.</p>
      )}
      {problem && <p className="mt-2 text-sm font-medium text-danger">{problem}</p>}
      {blocked && (
        <p className="mt-2 text-sm font-medium text-danger">
          Google sign-in can&apos;t save in this circle: it uses its own server key. Connect Phantom to save here.
        </p>
      )}

      <Button className="mt-5" block busy={busy} disabled={amount === null || !!problem || drawing || blocked} onClick={submit}>
        {drawing
          ? "Paused during the draw"
          : tab === "deposit"
            ? `Save ${amount ? formatUsd(amount) : ""}`.trim()
            : `Withdraw ${amount ? formatUsd(amount) : ""}`.trim()}
      </Button>
      {busy && status && (
        <p className="mt-3 text-center text-sm font-medium text-ink" role="status" aria-live="polite">
          {status}
        </p>
      )}
      <p className="mt-2 text-center text-xs text-muted">
        {tab === "withdraw"
          ? "Withdrawals always go back to your own account."
          : pool.round === 0
            ? "Before the first draw, new money counts right away."
            : `New deposits count from draw #${pool.round + 2}, after the next draw.`}
      </p>
      {tab === "deposit" && session?.kind === "pollar" && !blocked && (
        <p className="mt-1 text-center text-xs text-muted">
          Your dollars go to your own deposit box first, and the circle can only add them to your savings.
        </p>
      )}

      {result && (
        <div className="mt-4">
          <Notice tone={result.ok ? "success" : "error"}>
            {result.message} {result.ok && <TxLink signature={result.signature} />}
          </Notice>
        </div>
      )}
    </Card>
  );
}

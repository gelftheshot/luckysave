"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { useSaverActions, type ActionResult } from "@/lib/actions";
import { useCircle } from "@/lib/circle-context";
import { withdrawProblem } from "@/lib/circles";
import { MAX_SAVERS, MIN_DEPOSIT } from "@/lib/constants";
import { currentCopy } from "@/lib/errors";
import { baseToDecimal, formatUsd, parseUsd } from "@/lib/format";
import { useAppConfig } from "@/lib/hooks";
import type { PoolView } from "@/lib/program";
import { useSession } from "@/lib/session";
import { Button, Card, cx, Notice, TxLink } from "./ui";

type Tab = "deposit" | "withdraw";

const PRESETS = [1, 2, 5];

/**
 * Add money or withdraw. `suggested` (the first-save guide's $2) fills the
 * amount until the saver types or picks another one; nothing is sent until
 * they press the button.
 */
export function MoneyPanel({
  pool,
  walletDollars,
  savings,
  suggested = null,
}: {
  pool: PoolView;
  walletDollars: bigint | undefined;
  savings: bigint;
  suggested?: bigint | null;
}) {
  const { deposit, withdraw } = useSaverActions();
  const { session } = useSession();
  const { paths } = useCircle();
  const { data: appConfig } = useAppConfig();
  const ids = useId();
  const [tab, setTab] = useState<Tab>("deposit");
  const [input, setInput] = useState("");
  const [edited, setEdited] = useState(false);
  const [useMax, setUseMax] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tab: Tab; res: ActionResult } | null>(null);
  /** The step a Google sign-in deposit is on (open box, pay, add to savings). */
  const [status, setStatus] = useState<string | null>(null);

  const value = !edited && tab === "deposit" && suggested ? baseToDecimal(suggested) : input;
  const amount = parseUsd(value);
  const available = tab === "deposit" ? (walletDollars ?? BigInt(0)) : savings;
  const drawing = pool.status === "drawing";
  const google = session?.kind === "pollar";
  const isSaver = pool.savers.some((s) => s.owner === session?.address);
  const full = !isSaver && pool.savers.length >= MAX_SAVERS;
  // Google-login deposits need the circle to use the app's relayer (docs/SPEC.md "Prize circles").
  const googleBlocked = google && appConfig !== undefined && (!appConfig.relayer || pool.relayer !== appConfig.relayer);

  let problem: string | null = null;
  if (value && amount === null) problem = "Enter an amount like 10 or 2.50";
  else if (tab === "deposit" && full) problem = `This circle is full (${MAX_SAVERS} savers)`;
  else if (amount !== null && tab === "deposit" && amount < MIN_DEPOSIT) problem = "The minimum is $1";
  else if (amount !== null && walletDollars !== undefined && amount > available)
    problem = tab === "deposit" ? "That's more than you have in your account" : "That's more than your savings";
  else if (amount !== null && tab === "withdraw" && !useMax) problem = withdrawProblem(amount, savings);

  const blocked = tab === "deposit" && googleBlocked;
  const helpId = `${ids}-help`;
  const problemId = `${ids}-problem`;

  function switchTab(next: Tab) {
    setTab(next);
    setInput("");
    setEdited(true);
    setUseMax(false);
    setResult(null);
  }

  function setAmount(next: bigint, max = false) {
    setInput(baseToDecimal(next));
    setEdited(true);
    setUseMax(max);
    setResult(null);
  }

  async function submit() {
    if (amount === null || problem || blocked || drawing) return;
    setBusy(true);
    setResult(null);
    setStatus(null);
    const res = tab === "deposit" ? await deposit(amount, pool, setStatus) : await withdraw(useMax ? "all" : amount, pool);
    setStatus(null);
    setResult({ tab, res });
    setBusy(false);
    if (res.ok) {
      setInput("");
      setEdited(true);
      setUseMax(false);
    }
  }

  const message = result ? currentCopy(result.res.message) : "";
  const googleDepositFailed = result !== null && !result.res.ok && result.tab === "deposit" && google;
  // Pollar is waiting for the saver to approve: nothing has been paid yet.
  const awaitingApproval = googleDepositFailed && /^Approve the payment/i.test(message);
  // A Google payment that went out but isn't in the savings yet: pending, not failed, and never to be paid twice.
  const paidNotSaved = googleDepositFailed && !awaitingApproval && /deposit box/i.test(message);

  return (
    <Card>
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-paper p-1" role="tablist" aria-label="Add money or withdraw">
        {(["deposit", "withdraw"] as const).map((t) => (
          <button
            key={t}
            type="button"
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

      <label className="mt-5 block text-sm font-medium text-muted" htmlFor={`${ids}-amount`}>
        {tab === "deposit" ? "How much do you want to save?" : "How much do you want to take out?"}
      </label>
      <div
        className={cx(
          "mt-2 flex items-center rounded-2xl border bg-white px-4 focus-within:border-brand",
          problem ? "border-danger" : "border-line",
        )}
      >
        <span className="text-3xl font-semibold text-muted">$</span>
        <input
          id={`${ids}-amount`}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={value}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${problemId} ${helpId}` : helpId}
          onChange={(e) => {
            setInput(e.target.value);
            setEdited(true);
            setUseMax(false);
            setResult(null);
          }}
          className="num w-full min-w-0 bg-transparent px-2 py-3 text-4xl font-semibold outline-none placeholder:text-line"
        />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {tab === "deposit" &&
          PRESETS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setAmount(BigInt(d) * BigInt(1_000_000))}
              className="min-h-11 rounded-full border border-line bg-white px-4 text-sm font-semibold hover:border-ink/30"
            >
              ${d}
            </button>
          ))}
        <button
          type="button"
          onClick={() => setAmount(available, tab === "withdraw")}
          disabled={available === BigInt(0)}
          className="min-h-11 rounded-full border border-line bg-white px-4 text-sm font-semibold hover:border-ink/30 disabled:opacity-50"
        >
          {tab === "withdraw" ? "All" : "Max"}
        </button>
      </div>
      {problem && (
        <p id={problemId} className="mt-3 text-sm font-medium text-danger">
          {problem}
        </p>
      )}
      <p id={helpId} className="mt-3 text-sm text-muted">
        {tab === "deposit"
          ? `Available in your account: ${walletDollars === undefined ? "checking…" : formatUsd(walletDollars)} · Minimum $1`
          : `Your savings: ${formatUsd(savings)}${savings > BigInt(0) ? " · Take out everything, or leave at least $1 saved." : ""}`}
      </p>
      {blocked && (
        <p className="mt-2 text-sm font-medium text-danger">
          Google sign-in can&apos;t save in this circle: it uses its own server key. Connect Phantom to save here.
        </p>
      )}

      {drawing && (
        <div className="mt-4 rounded-2xl border border-gold/25 bg-gold-soft px-4 py-3 text-sm" role="status">
          <p className="font-semibold">
            {tab === "withdraw"
              ? "A draw is running. Withdrawals resume when it finishes."
              : "A draw is running. Saving resumes when it finishes."}
          </p>
          <p className="mt-1 text-muted">Your amount stays here in the meantime.</p>
          <Link href={paths.live} className="mt-1 inline-block font-semibold text-brand underline-offset-2 hover:underline">
            View draw status
          </Link>
        </div>
      )}

      <Button className="mt-5" block busy={busy} disabled={amount === null || !!problem || drawing || blocked} onClick={submit}>
        {drawing
          ? "Paused while the draw runs"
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
          ? "Withdraw while the circle is open; saving and withdrawals pause during a draw. Withdrawals only go back to your own account."
          : pool.round === 0
            ? "Before the first draw, new money counts right away."
            : `New deposits count from draw #${pool.round + 2}, after the next draw.`}
      </p>
      {tab === "withdraw" && google && (
        <p className="mt-1 text-center text-xs text-muted">
          Google-account withdrawals are submitted by LuckySave&apos;s server and go only to your account.
        </p>
      )}
      {tab === "deposit" && google && !blocked && (
        <p className="mt-1 text-center text-xs text-muted">
          Your dollars go to your own deposit box first, and the circle can only add them to your savings. Savers pay no gas
          (Pollar sponsors it).
        </p>
      )}

      {result && (
        <div className="mt-4">
          {paidNotSaved ? (
            <Notice tone="pending">
              <p className="font-semibold">Payment sent; savings not credited yet.</p>
              <p className="mt-1">{message} Do not send the payment again.</p>
            </Notice>
          ) : awaitingApproval ? (
            <Notice tone="pending">{message}</Notice>
          ) : (
            <Notice tone={result.res.ok ? "success" : "error"}>
              {message} {result.res.ok && <TxLink signature={result.res.signature} />}
            </Notice>
          )}
        </div>
      )}
    </Card>
  );
}

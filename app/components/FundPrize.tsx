"use client";

import { useState } from "react";
import { useSaverActions, type ActionResult } from "@/lib/actions";
import { isMockMode } from "@/lib/config";
import { baseToDecimal, formatUsd, parseUsd } from "@/lib/format";
import type { PoolView } from "@/lib/program";
import { useSession } from "@/lib/session";
import { Button, Card, Notice, TxLink } from "./ui";

const PRESETS = [1, 5, 10];

/** "Add to prize pot": anyone can sponsor a circle's next prize (`fund_prize`). */
export function FundPrizeCard({ pool }: { pool: PoolView }) {
  const { session } = useSession();
  const { fundPrize } = useSaverActions();
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);

  const amount = parseUsd(input);
  const canSign = session?.kind === "phantom" || session?.kind === "demo";
  const problem = input && amount === null ? "Enter an amount like 5 or 2.50" : null;

  async function submit() {
    if (amount === null || !canSign) return;
    setBusy(true);
    setResult(null);
    const res = await fundPrize(amount, pool);
    setResult(res);
    setBusy(false);
    if (res.ok) setInput("");
  }

  return (
    <Card>
      <h2 className="text-lg font-semibold">Add to the prize pot</h2>
      <p className="mt-1 text-sm text-muted">
        The circle sponsor&apos;s prize. On devnet a sponsor funds the pot to stand in for the interest savings would earn.
        It goes to the next winner, so it isn&apos;t savings and can&apos;t be withdrawn.
      </p>
      <div className="mt-4 flex items-center rounded-2xl border border-line bg-white px-4 focus-within:border-brand">
        <span className="text-2xl font-semibold text-muted">$</span>
        <input
          aria-label="Amount to add to the prize pot"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            setResult(null);
          }}
          className="num w-full bg-transparent px-2 py-2.5 text-2xl font-semibold outline-none placeholder:text-line"
        />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {PRESETS.map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => {
              setInput(baseToDecimal(BigInt(d) * BigInt(1_000_000)));
              setResult(null);
            }}
            className="rounded-full border border-line bg-white px-4 py-2 text-sm font-semibold hover:border-ink/30"
          >
            ${d}
          </button>
        ))}
      </div>
      {problem && <p className="mt-2 text-sm font-medium text-danger">{problem}</p>}
      <Button className="mt-4" variant="gold" block busy={busy} disabled={!canSign || amount === null} onClick={submit}>
        {amount ? `Add ${formatUsd(amount)} to the prize` : "Add to the prize"}
      </Button>
      {!canSign && (
        <p className="mt-2 text-center text-xs text-muted">
          {session?.kind === "pollar"
            ? "Sponsoring needs a wallet that signs, like Phantom."
            : `Connect Phantom to sponsor${isMockMode ? " (demo account in demo mode)" : ""}.`}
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

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useSaverActions, type ActionResult, type CreateCircleResult } from "@/lib/actions";
import { checkCircleName, circlePath, describeInterval, INTERVAL_PRESETS } from "@/lib/circles";
import { isMockMode } from "@/lib/config";
import { MAX_NAME_LEN } from "@/lib/constants";
import { currentCopy, PHANTOM_DEVNET_HINT } from "@/lib/errors";
import { formatUsd, parseUsd, shortAddress } from "@/lib/format";
import { useAppConfig } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { Button, Card, cx, Notice, TxLink } from "./ui";

const ZERO = BigInt(0);

/** "Get test dollars" (and, for Phantom, a little devnet SOL for the circle's storage) without leaving the form. */
function TestDollarsButton() {
  const { getTestDollars } = useSaverActions();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        variant="secondary"
        className="min-h-11 self-start px-4 text-sm"
        busy={busy}
        onClick={async () => {
          setBusy(true);
          setResult(await getTestDollars());
          setBusy(false);
        }}
      >
        Get test dollars
      </Button>
      {result && (
        <Notice tone={result.ok ? "success" : "error"}>
          {currentCopy(result.message)} {result.ok && <TxLink signature={result.signature} />}
        </Notice>
      )}
    </div>
  );
}

function WalletStep() {
  const { session, connectPhantom, connecting, phantomInstalled, phantomViaApp, signOut } = useSession();
  if (session?.kind === "phantom" || session?.kind === "demo") {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">
          Creating as <span className="font-semibold text-ink">{session.kind === "demo" ? session.label : shortAddress(session.address ?? "", 5)}</span>.
          You&apos;ll be the circle&apos;s creator.
          {session.kind === "phantom" && ` Phantom must be on the test network: ${PHANTOM_DEVNET_HINT}.`}
        </p>
        <p className="text-sm text-muted">
          Need test dollars for a starting prize{session.kind === "phantom" ? ", or devnet SOL for the circle's storage" : ""}?
        </p>
        <TestDollarsButton />
      </div>
    );
  }
  return (
    <div className="rounded-2xl border border-line bg-paper p-4">
      <p className="font-semibold">Creating a circle requires Phantom. Google users can join supported circles.</p>
      <p className="mt-1 text-sm text-muted">
        {session?.kind === "pollar"
          ? "Google sign-in can save, but it can't sign the transaction that creates a circle. To create one, sign out of Google and connect Phantom."
          : "Connect Phantom to sign the transaction that creates your circle."}
        {!isMockMode && ` Phantom must be on the test network: ${PHANTOM_DEVNET_HINT}.`}
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {session?.kind === "pollar" ? (
          <Button variant="secondary" className="min-h-11 px-4 text-sm" onClick={signOut}>
            Sign out of Google
          </Button>
        ) : (
          <Button variant="secondary" className="min-h-11 px-4 text-sm" busy={connecting} onClick={connectPhantom}>
            {phantomInstalled || isMockMode ? "Connect Phantom" : phantomViaApp ? "Open in Phantom" : "Get Phantom"}
          </Button>
        )}
        <Link
          href="/circles"
          className="inline-flex min-h-11 items-center justify-center rounded-2xl px-4 text-sm font-semibold text-brand hover:bg-brand-soft"
        >
          Browse circles you can join with Google
        </Link>
      </div>
    </div>
  );
}

/** /circles/new: name, draw interval and an optional starting prize; Phantom signs initialize_pool (+ fund_prize). */
export function CreateCircleForm() {
  const router = useRouter();
  const { session } = useSession();
  const { createCircle } = useSaverActions();
  const { data: appConfig } = useAppConfig();
  const [name, setName] = useState("");
  const [interval, setIntervalSecs] = useState(INTERVAL_PRESETS[3].secs);
  const [prizeInput, setPrizeInput] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CreateCircleResult | null>(null);

  const nameCheck = checkCircleName(name);
  const prize = prizeInput.trim() === "" ? ZERO : parseUsd(prizeInput);
  const prizeProblem = prize === null ? "Enter an amount like 5 or 2.50, or leave it empty." : null;
  const canSign = session?.kind === "phantom" || session?.kind === "demo";
  const showNameError = !nameCheck.ok && (touched || nameCheck.bytes > MAX_NAME_LEN);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!nameCheck.ok || prize === null || !canSign) return;
    setBusy(true);
    setResult(null);
    const res = await createCircle({ name, intervalSecs: interval, prize });
    setResult(res);
    if (res.ok && res.poolId !== undefined) {
      router.push(`${circlePath(res.poolId)}?created=1`);
      return; // keep the button busy while the circle's page loads
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} noValidate>
      <Card className="flex flex-col gap-7 p-5 sm:p-8">
        <div>
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor="circle-name" className="font-semibold">
              Circle name
            </label>
            <span className={cx("num text-xs", nameCheck.bytes > MAX_NAME_LEN ? "font-semibold text-danger" : "text-muted")} aria-live="polite">
              {nameCheck.bytes}/{MAX_NAME_LEN}
            </span>
          </div>
          <input
            id="circle-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setResult(null);
            }}
            onBlur={() => setTouched(true)}
            maxLength={MAX_NAME_LEN * 2}
            autoComplete="off"
            placeholder="Family Circle"
            aria-invalid={showNameError}
            aria-describedby="circle-name-help"
            className={cx(
              "mt-2 w-full rounded-2xl border bg-white px-4 py-3 text-lg outline-none focus:border-brand",
              showNameError ? "border-danger" : "border-line",
            )}
          />
          <p id="circle-name-help" className={cx("mt-2 text-sm", showNameError ? "font-medium text-danger" : "text-muted")}>
            {showNameError && !nameCheck.ok
              ? nameCheck.error
              : "Up to 32 characters; emoji and accented letters count as 2 to 4. Everyone who opens your link sees it."}
          </p>
        </div>

        <fieldset>
          <legend className="font-semibold">How often is the draw?</legend>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {INTERVAL_PRESETS.map((p) => (
              <label
                key={p.secs}
                className={cx(
                  "flex cursor-pointer flex-col rounded-2xl border px-4 py-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand",
                  interval === p.secs ? "border-brand bg-brand-soft ring-1 ring-brand" : "border-line bg-white hover:border-ink/30",
                )}
              >
                <input
                  type="radio"
                  name="interval"
                  value={p.secs}
                  checked={interval === p.secs}
                  onChange={() => setIntervalSecs(p.secs)}
                  className="sr-only"
                />
                <span className="font-semibold">{p.label}</span>
                <span className="text-xs text-muted">{p.hint}</span>
              </label>
            ))}
          </div>
          <p className="mt-2 text-sm text-muted">The first draw is one interval after you create the circle.</p>
        </fieldset>

        <div>
          <label htmlFor="circle-prize" className="font-semibold">
            Starting prize <span className="font-normal text-muted">(optional)</span>
          </label>
          <div className="mt-2 flex items-center rounded-2xl border border-line bg-white px-4 focus-within:border-brand">
            <span className="text-2xl font-semibold text-muted">$</span>
            <input
              id="circle-prize"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={prizeInput}
              onChange={(e) => {
                setPrizeInput(e.target.value);
                setResult(null);
              }}
              className="num w-full bg-transparent px-2 py-3 text-2xl font-semibold outline-none placeholder:text-line"
            />
          </div>
          <p className={cx("mt-2 text-sm", prizeProblem ? "font-medium text-danger" : "text-muted")}>
            {prizeProblem ??
              "Paid from your wallet into the prize pot, in test tokens. It stands in for the lending yield a real version would use, and it goes to the winner, not back to you."}
          </p>
        </div>

        <div className="flex flex-col gap-4 border-t border-line pt-6">
          <WalletStep />
          <ul className="space-y-1 text-sm text-muted">
            <li>
              Draws {describeInterval(interval)}
              {prize !== null && prize > ZERO ? `, starting with a ${formatUsd(prize)} prize` : ""}. Up to 64 savers, $1
              minimum.
            </li>
            <li>
              {appConfig?.relayer === null
                ? "Friends join with Phantom (this site has no server key for Google sign-in)."
                : "Friends can join with Google sign-in or Phantom."}
            </li>
            <li>
              Creating it costs about 0.03 devnet SOL for its storage. As creator you can change the schedule, but nobody,
              including you, can take anyone&apos;s savings.
            </li>
          </ul>
          <Button type="submit" block busy={busy} disabled={!canSign || (touched && !nameCheck.ok) || prize === null}>
            {busy ? "Creating your circle…" : "Create circle"}
          </Button>
          {result && !result.ok && (
            <Notice tone="error">{currentCopy(result.message)}</Notice>
          )}
          {result?.ok && (
            <Notice tone="success">
              {currentCopy(result.message)} Opening it… <TxLink signature={result.signature} />
            </Notice>
          )}
        </div>
      </Card>
    </form>
  );
}

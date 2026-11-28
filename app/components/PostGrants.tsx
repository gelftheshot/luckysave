"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useSaverActions, type ActionResult } from "@/lib/actions";
import { isMockMode } from "@/lib/config";
import { MAX_NAME_LEN } from "@/lib/constants";
import { currentCopy, PHANTOM_DEVNET_HINT } from "@/lib/errors";
import { checkCriteria, checkFairName, grantPath, MAX_CRITERIA_LEN, MAX_FAIR_WINNERS } from "@/lib/fair";
import { checkPostGrants, DEADLINE_PRESETS, describeGrants, type PostGrantsField } from "@/lib/fairView";
import { formatUsd, shortAddress } from "@/lib/format";
import { useAppConfig } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useFairActions, type FairActionResult } from "./FairData";
import { Button, Card, cx, Notice, TxLink } from "./ui";

const ZERO = BigInt(0);

/** "Get test dollars" (and, for Phantom, a little devnet SOL for the draw's storage) without leaving the form. */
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
          Posting as{" "}
          <span className="font-semibold text-ink">{session.kind === "demo" ? session.label : shortAddress(session.address ?? "", 5)}</span>.
          You&apos;ll be the organizer: you can remove ineligible applicants until the deadline, and every removal is public.
          {session.kind === "phantom" && ` Phantom must be on the test network: ${PHANTOM_DEVNET_HINT}.`}
        </p>
        <TestDollarsButton />
      </div>
    );
  }
  return (
    <div className="rounded-2xl border border-line bg-paper p-4">
      <p className="font-semibold">Posting grants requires Phantom. Applicants can use Google sign-in.</p>
      <p className="mt-1 text-sm text-muted">
        {session?.kind === "pollar"
          ? "Google sign-in can apply for grants, but it can't sign the transaction that posts them. To post, sign out of Google and connect Phantom."
          : "Connect Phantom to sign the transaction that posts your grants and puts the money in the grant vault."}
        {!isMockMode && ` Phantom must be on the test network: ${PHANTOM_DEVNET_HINT}.`}
      </p>
      <div className="mt-3">
        {session?.kind === "pollar" ? (
          <Button variant="secondary" className="min-h-11 px-4 text-sm" onClick={signOut}>
            Sign out of Google
          </Button>
        ) : (
          <Button variant="secondary" className="min-h-11 px-4 text-sm" busy={connecting} onClick={connectPhantom}>
            {phantomInstalled || isMockMode ? "Connect Phantom" : phantomViaApp ? "Open in Phantom" : "Get Phantom"}
          </Button>
        )}
      </div>
    </div>
  );
}

function FieldError({ id, children }: { id: string; children?: string }) {
  if (!children) return null;
  return (
    <p id={id} className="mt-2 text-sm font-medium text-danger">
      {children}
    </p>
  );
}

const inputClass = (bad: boolean) =>
  cx("mt-2 w-full rounded-2xl border bg-white px-4 py-3 text-base outline-none focus:border-brand", bad ? "border-danger" : "border-line");

/**
 * "Post grants" on /grants: name, criteria, number of grants, amount per grant
 * (0 = places with no money, such as school seats) and the deadline. Phantom
 * signs create_fair_draw, plus fund_fair_draw for every grant when "fund now"
 * is ticked; then the grant's own page opens.
 */
export function PostGrantsForm() {
  const router = useRouter();
  const { session } = useSession();
  const { createGrants } = useFairActions();
  const { data: appConfig } = useAppConfig();
  const [name, setName] = useState("");
  const [criteria, setCriteria] = useState("");
  // Two grants of $1: one "Get test dollars" ($2) funds them both.
  const [grants, setGrants] = useState("2");
  const [amount, setAmount] = useState("1");
  const [deadline, setDeadline] = useState(DEADLINE_PRESETS[0].secs);
  const [fundNow, setFundNow] = useState(true);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FairActionResult | null>(null);

  const check = checkPostGrants({ name, criteria, grants, amount, deadlineSecs: deadline });
  const errors: Partial<Record<PostGrantsField, string>> = check.ok ? {} : check.errors;
  const nameBytes = checkFairName(name).bytes;
  const criteriaBytes = checkCriteria(criteria).bytes;
  // Show a problem once the form was submitted, or as soon as a text is over its limit.
  const shown = (field: PostGrantsField) =>
    submitted || (field === "name" && nameBytes > MAX_NAME_LEN) || (field === "criteria" && criteriaBytes > MAX_CRITERIA_LEN)
      ? errors[field]
      : undefined;
  const offer = check.ok ? check.value : null;
  const total = offer ? offer.amountPerWinner * BigInt(offer.winnersWanted) : ZERO;
  const paid = offer !== null && offer.amountPerWinner > ZERO;
  const canSign = session?.kind === "phantom" || session?.kind === "demo";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    setResult(null);
    if (!check.ok || !canSign) return;
    setBusy(true);
    const res = await createGrants({ ...check.value, fund: paid && fundNow ? total : ZERO });
    setResult(res);
    if (res.ok && res.address) {
      router.push(`${grantPath(res.address)}?posted=1`);
      return; // keep the button busy while the grant's page loads
    }
    setBusy(false);
  }

  const reset = () => setResult(null);

  return (
    <form onSubmit={submit} noValidate>
      <Card className="flex flex-col gap-6 p-5 sm:p-8">
        <div>
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor="grant-name" className="font-semibold">
              Name
            </label>
            <span className={cx("num text-xs", nameBytes > MAX_NAME_LEN ? "font-semibold text-danger" : "text-muted")} aria-live="polite">
              {nameBytes}/{MAX_NAME_LEN}
            </span>
          </div>
          <input
            id="grant-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              reset();
            }}
            maxLength={MAX_NAME_LEN * 2}
            autoComplete="off"
            placeholder="Study grants"
            aria-invalid={Boolean(shown("name"))}
            aria-describedby={shown("name") ? "grant-name-error" : undefined}
            className={inputClass(Boolean(shown("name")))}
          />
          <FieldError id="grant-name-error">{shown("name")}</FieldError>
        </div>

        <div>
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor="grant-criteria" className="font-semibold">
              Who can apply <span className="font-normal text-muted">(optional)</span>
            </label>
            <span
              className={cx("num text-xs", criteriaBytes > MAX_CRITERIA_LEN ? "font-semibold text-danger" : "text-muted")}
              aria-live="polite"
            >
              {criteriaBytes}/{MAX_CRITERIA_LEN}
            </span>
          </div>
          <textarea
            id="grant-criteria"
            value={criteria}
            onChange={(e) => {
              setCriteria(e.target.value);
              reset();
            }}
            rows={3}
            maxLength={MAX_CRITERIA_LEN * 2}
            placeholder="First-year students in a science course. One application per person."
            aria-invalid={Boolean(shown("criteria"))}
            aria-describedby="grant-criteria-help"
            className={cx(inputClass(Boolean(shown("criteria"))), "resize-y")}
          />
          {shown("criteria") ? (
            <FieldError id="grant-criteria-help">{shown("criteria")}</FieldError>
          ) : (
            <p id="grant-criteria-help" className="mt-2 text-sm text-muted">
              Everyone sees it. Before the deadline you can remove applicants who don&apos;t fit; each removal is public.
            </p>
          )}
        </div>

        <div className="grid gap-4 min-[480px]:grid-cols-2">
          <div>
            <label htmlFor="grant-count" className="font-semibold">
              Number of grants
            </label>
            <input
              id="grant-count"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_FAIR_WINNERS}
              step={1}
              value={grants}
              onChange={(e) => {
                setGrants(e.target.value);
                reset();
              }}
              aria-invalid={Boolean(shown("grants"))}
              aria-describedby="grant-count-help"
              className={cx(inputClass(Boolean(shown("grants"))), "num text-lg font-semibold")}
            />
            {shown("grants") ? (
              <FieldError id="grant-count-help">{shown("grants")}</FieldError>
            ) : (
              <p id="grant-count-help" className="mt-2 text-sm text-muted">
                1 to {MAX_FAIR_WINNERS}. Up to 200 people can apply.
              </p>
            )}
          </div>
          <div>
            <label htmlFor="grant-amount" className="font-semibold">
              Amount per grant
            </label>
            <div
              className={cx(
                "mt-2 flex items-center rounded-2xl border bg-white px-4 focus-within:border-brand",
                shown("amount") ? "border-danger" : "border-line",
              )}
            >
              <span className="text-lg font-semibold text-muted">$</span>
              <input
                id="grant-amount"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  reset();
                }}
                aria-invalid={Boolean(shown("amount"))}
                aria-describedby="grant-amount-help"
                className="num w-full bg-transparent px-2 py-3 text-lg font-semibold outline-none placeholder:text-line"
              />
            </div>
            {shown("amount") ? (
              <FieldError id="grant-amount-help">{shown("amount")}</FieldError>
            ) : (
              <p id="grant-amount-help" className="mt-2 text-sm text-muted">
                In test dollars. Use 0 to hand out places with no money, like school seats.
              </p>
            )}
          </div>
        </div>

        <fieldset>
          <legend className="font-semibold">Applications close in</legend>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {DEADLINE_PRESETS.map((p) => (
              <label
                key={p.secs}
                className={cx(
                  "flex cursor-pointer flex-col rounded-2xl border px-4 py-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand",
                  deadline === p.secs ? "border-brand bg-brand-soft ring-1 ring-brand" : "border-line bg-white hover:border-ink/30",
                )}
              >
                <input
                  type="radio"
                  name="grant-deadline"
                  value={p.secs}
                  checked={deadline === p.secs}
                  onChange={() => {
                    setDeadline(p.secs);
                    reset();
                  }}
                  className="sr-only"
                />
                <span className="font-semibold">{p.label}</span>
                <span className="text-xs text-muted">{p.hint}</span>
              </label>
            ))}
          </div>
          <FieldError id="grant-deadline-error">{shown("deadline")}</FieldError>
          <p className="mt-2 text-sm text-muted">
            At the deadline the applicant list is locked first, then the recipients are picked from two later block hashes.
          </p>
        </fieldset>

        {paid && (
          <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line bg-paper p-4 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand">
            <input
              type="checkbox"
              checked={fundNow}
              onChange={(e) => {
                setFundNow(e.target.checked);
                reset();
              }}
              className="mt-1 size-5 shrink-0 accent-brand"
            />
            <span className="text-sm">
              <span className="font-semibold text-ink">Fund every grant now: {formatUsd(total)}</span>
              <span className="mt-0.5 block text-muted">
                Goes from your wallet into the grant vault in the same transaction. You (or any sponsor) can also fund later
                from the grant&apos;s page, before the deadline: at the deadline anyone can lock the list, and the draw then
                offers only the grants the vault can pay.
              </span>
            </span>
          </label>
        )}

        <div className="flex flex-col gap-4 border-t border-line pt-6">
          <WalletStep />
          <ul className="space-y-1 text-sm text-muted">
            {offer && (
              <li>
                {describeGrants(offer)}
                {paid ? `, ${formatUsd(total)} in total` : ""}, picked among everyone on the list at the deadline.
              </li>
            )}
            <li>
              {appConfig?.relayer === null
                ? "This site has no server key to co-sign applications right now, so posting is paused."
                : "People apply with Google sign-in (no wallet app needed) or with a Solana wallet. LuckySave's server co-signs each application after its rate limit."}
            </li>
            <li>
              Posting costs about 0.07 devnet SOL for the draw&apos;s storage. You can close the draw once every recipient is
              paid, or 30 days after the pick even if some are still unpaid; whatever is left in the vault then comes back to
              you.
            </li>
          </ul>
          <Button type="submit" block busy={busy} disabled={!canSign}>
            {busy ? "Posting your grants…" : "Post grants"}
          </Button>
          {submitted && !check.ok && (
            <Notice tone="error">Check the highlighted fields above.</Notice>
          )}
          {result && !result.ok && <Notice tone="error">{currentCopy(result.message)}</Notice>}
          {result?.ok && (
            <Notice tone="success">
              {result.message} Opening it… <TxLink signature={result.signature} />
            </Notice>
          )}
        </div>
      </Card>
    </form>
  );
}

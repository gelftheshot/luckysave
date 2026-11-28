"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState, useSyncExternalStore } from "react";
import { isAppMint, isMockMode } from "@/lib/config";
import { currentCopy } from "@/lib/errors";
import {
  applyBlinkApiUrl,
  fairCloseState,
  fairStage,
  fullFunding,
  grantPath,
  MAX_FAIR_ENTRANTS,
  MAX_FAIR_REMOVED,
  type FairDrawView,
} from "@/lib/fair";
import { applicantRows, CLOSE_RULES, closeText, describeGrants, grantShareText, grantTitle, offerHeadline, stageBadge } from "@/lib/fairView";
import { formatDateTime, formatUsd, shortAddress } from "@/lib/format";
import { useNowSecs } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { Countdown } from "./Countdown";
import { FairReveal } from "./FairReveal";
import { FairVerifyPanel } from "./FairVerifyPanel";
import { useFairActions, useFairDraw, useFairVault, type FairActionResult } from "./FairData";
import { GrantApply, GrantFund } from "./GrantApply";
import { AddressLink, Badge, Button, Card, cx, Label, Notice, Skeleton, TxLink } from "./ui";

const ZERO = BigInt(0);
const subscribeNever = () => () => {};
const pageOrigin = () => window.location.origin;
const serverOrigin = () => "";
const browserCanShare = () => typeof navigator.share === "function";
const serverCanShare = () => false;

function BackLink() {
  return (
    <Link href="/grants" className="text-sm font-semibold text-brand hover:underline">
      ← All grant draws
    </Link>
  );
}

/** `?posted=1`, set right after the grants were posted: say what happens next. */
function PostedNotice({ draw }: { draw: FairDrawView }) {
  const posted = useSearchParams().get("posted") === "1";
  if (!posted) return null;
  const funded =
    draw.status === "open" && draw.amountPerWinner > ZERO
      ? " If the vault doesn't cover every grant yet, add the rest below before the deadline: at the deadline anyone can lock the list, and the draw then offers only the grants the vault can pay."
      : "";
  return (
    <Notice tone="success">
      Your grants are posted. Share the link so people can apply.{funded}
    </Notice>
  );
}

function Header({ draw, now }: { draw: FairDrawView; now: number }) {
  const stage = now ? fairStage(draw, now) : null;
  const badge = stage ? stageBadge(stage) : null;
  // After the lock, winnersWanted is the number of grants on offer (what the vault could pay then).
  const locked = draw.committedAt > 0;
  const total = fullFunding(draw);
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        {badge ? <Badge tone={badge.tone}>{badge.label}</Badge> : <Skeleton className="h-6 w-36" />}
        {draw.amountPerWinner === ZERO && <Badge>Places, no money</Badge>}
        {isMockMode && <Badge tone="gold">Sample</Badge>}
      </div>
      <h1 className="mt-3 break-words text-3xl font-semibold tracking-tight sm:text-4xl">{grantTitle(draw)}</h1>
      <p className="mt-2 text-lg font-semibold text-brand-deep">
        {locked ? offerHeadline(draw) : describeGrants(draw)}
        {total > ZERO && <span className="font-normal text-muted"> · {formatUsd(total)} in total</span>}
      </p>
      <div className="mt-4 rounded-2xl bg-paper px-4 py-3">
        <Label>Who can apply</Label>
        <p className="mt-1 whitespace-pre-line break-words">{draw.criteria.trim() || "The organizer gave no criteria: anyone can apply."}</p>
      </div>
      <p className="mt-3 text-xs text-muted">
        Posted by <AddressLink address={draw.organizer}>{shortAddress(draw.organizer, 5)}</AddressLink>. The name and criteria are
        written by the organizer, not checked by LuckySave; the draw itself is enforced by the program.
      </p>
      <div className="mt-5 border-t border-line pt-5">
        <Label>{stage === "accepting" || !stage ? "Applications close in" : "Applications closed"}</Label>
        <div className="mt-2">
          <Countdown target={draw.closesAt} doneLabel={formatDateTime(draw.closesAt)} />
        </div>
        {stage === "accepting" && <p className="mt-2 text-sm text-muted">{formatDateTime(draw.closesAt)}, your time</p>}
      </div>
    </Card>
  );
}

/**
 * The header of a grant draw whose token isn't LuckySave's test dollars. Anyone
 * can create one with a token they mint themselves, so the page shows none of
 * its amounts, and offers no applying or funding (the server refuses both for
 * it). The list and the pick don't depend on the token: they stay public and
 * verifiable below.
 */
function OtherTokenHeader({ draw }: { draw: FairDrawView }) {
  return (
    <Card>
      <Badge tone="gold">Not LuckySave&apos;s test dollars</Badge>
      <h1 className="mt-3 break-words text-3xl font-semibold tracking-tight sm:text-4xl">{grantTitle(draw)}</h1>
      <p className="mt-2 text-muted">
        This grant draw pays in another token, so this page doesn&apos;t show its amounts as dollars, and you can&apos;t
        apply or add money here. Its applicant list and its pick are public, and you can verify them below.
      </p>
      <p className="mt-3 text-xs text-muted">
        Token <AddressLink address={draw.mint}>{shortAddress(draw.mint, 5)}</AddressLink>, posted by{" "}
        <AddressLink address={draw.organizer}>{shortAddress(draw.organizer, 5)}</AddressLink>. The name is written by the
        organizer, not checked by LuckySave.
      </p>
    </Card>
  );
}

const PAGE = 24;

function Applicants({ draw, me }: { draw: FairDrawView; me: string | null }) {
  const [all, setAll] = useState(false);
  const rows = applicantRows(draw, me);
  const shown = all ? rows : rows.slice(0, PAGE);
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl font-semibold">Applicants</h2>
        <p className="num text-sm text-muted">
          {draw.entrants.length} of {MAX_FAIR_ENTRANTS} places on the list
        </p>
      </div>
      <p className="mt-1 text-sm text-muted">
        The public list, in the order people applied. “via server” means the site entered a verified Google sign-in for that
        person; everyone else signed with their own wallet.
      </p>
      {rows.length === 0 ? (
        <p className="mt-4 rounded-2xl bg-paper px-4 py-4 text-center text-sm text-muted">Nobody has applied yet.</p>
      ) : (
        <ol className="mt-4 divide-y divide-line overflow-hidden rounded-2xl border border-line">
          {shown.map((r) => (
            <li key={r.wallet} className={cx("flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm sm:px-4", r.pick !== null && "bg-gold-soft")}>
              <span className="num w-9 shrink-0 text-muted">#{r.index + 1}</span>
              <span className="min-w-0 flex-1">
                <AddressLink address={r.wallet}>{shortAddress(r.wallet, 6)}</AddressLink>
              </span>
              <span className="flex flex-wrap gap-1.5">
                {r.mine && <Badge tone="brand">You</Badge>}
                {r.viaServer && <Badge>via server</Badge>}
                {r.pick !== null && <Badge tone="gold">{draw.amountPerWinner > ZERO ? (r.paid ? "Recipient · paid" : "Recipient") : "Gets a place"}</Badge>}
              </span>
            </li>
          ))}
        </ol>
      )}
      {rows.length > PAGE && (
        <Button variant="ghost" className="mt-2 min-h-11 px-3 text-sm" onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? "Show fewer" : `Show all ${rows.length} applicants`}
        </Button>
      )}
      {draw.removed.length > 0 && (
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="font-semibold">Removed by the organizer ({draw.removed.length})</h3>
          <p className="mt-1 text-sm text-muted">
            Removals happen before the deadline and are recorded on chain with a fingerprint of the organizer&apos;s reason. The
            first {MAX_FAIR_REMOVED} removed accounts can&apos;t apply again, and LuckySave&apos;s server won&apos;t co-sign an
            application from any account the organizer removed.
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {draw.removed.map((w) => (
              <li key={w} className="rounded-full border border-line bg-paper px-3 py-1">
                <AddressLink address={w}>{shortAddress(w, 5)}</AddressLink>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

/**
 * The organizer's own tools: remove an applicant until the deadline (with a
 * published reason), and close the draw when the program allows it: once
 * every recipient is paid, 30 days after the pick even with some unpaid, or
 * after the deadline if nobody is on the list (lib/fair.ts fairCloseState).
 */
function OrganizerTools({ draw, now }: { draw: FairDrawView; now: number }) {
  const { session } = useSession();
  const { removeApplicant, closeGrants } = useFairActions();
  const [who, setWho] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"remove" | "close" | null>(null);
  const [result, setResult] = useState<FairActionResult | null>(null);
  const stage = fairStage(draw, now);
  const canRemove = stage === "accepting" && draw.entrants.length > 0;
  const close = fairCloseState(draw, now);
  // A Closed draw can be closed again to sweep later deposits; the page doesn't offer that.
  const canClose = close.allowed && close.reason !== "sweep";
  const waitsForPayments = close.reason === "unpaid";
  if (!canRemove && !canClose && !waitsForPayments) return null;
  const signer = session?.kind === "phantom" || session?.kind === "demo";

  return (
    <Card className="border-brand/30">
      <h2 className="text-xl font-semibold">Organizer tools</h2>
      <p className="mt-1 text-sm text-muted">Only you, the organizer, can do these, and each one is public on chain.</p>
      {!signer && <p className="mt-3 text-sm">Connect the organizer&apos;s Phantom wallet to use them.</p>}
      {canRemove && signer && (
        <form
          className="mt-4 flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy("remove");
            setResult(null);
            const res = await removeApplicant(draw, who, reason);
            setResult(res);
            if (res.ok) {
              setWho("");
              setReason("");
            }
            setBusy(null);
          }}
        >
          <div>
            <label htmlFor="remove-who" className="text-sm font-semibold">
              Remove an applicant who doesn&apos;t fit the criteria (until the deadline)
            </label>
            <select
              id="remove-who"
              value={who}
              onChange={(e) => setWho(e.target.value)}
              className="mt-2 min-h-12 w-full rounded-2xl border border-line bg-white px-4 text-sm outline-none focus:border-brand"
            >
              <option value="">Choose an applicant…</option>
              {draw.entrants.map((e, i) => (
                <option key={e.wallet} value={e.wallet}>
                  #{i + 1} {shortAddress(e.wallet, 6)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="remove-reason" className="text-sm font-semibold">
              Reason
            </label>
            <input
              id="remove-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={200}
              placeholder="Applied twice with two accounts"
              aria-describedby="remove-reason-help"
              className="mt-2 w-full rounded-2xl border border-line bg-white px-4 py-3 text-sm outline-none focus:border-brand"
            />
            <p id="remove-reason-help" className="mt-1 text-xs text-muted">
              Its fingerprint goes on chain. Publish the same text where your applicants can see it, so anyone can match them.
            </p>
          </div>
          <Button type="submit" variant="secondary" className="self-start" busy={busy === "remove"} disabled={!who || !reason.trim()}>
            Remove applicant
          </Button>
        </form>
      )}
      {waitsForPayments && <p className="mt-4 text-sm">{closeText(close)}</p>}
      {canClose && signer && (
        <div className="mt-4 flex flex-col gap-2">
          <p className="text-sm">{closeText(close)}</p>
          <Button
            variant="secondary"
            className="self-start"
            busy={busy === "close"}
            onClick={async () => {
              setBusy("close");
              setResult(null);
              setResult(await closeGrants(draw));
              setBusy(null);
            }}
          >
            Close the draw
          </Button>
        </div>
      )}
      {result && (
        <div className="mt-3">
          <Notice tone={result.ok ? "success" : "error"}>
            {currentCopy(result.message)} {result.ok && <TxLink signature={result.signature} />}
          </Notice>
        </div>
      )}
    </Card>
  );
}

function CopyRow({ label, value, help }: { label: string; value: string; help: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link:", value);
    }
  }
  return (
    <div>
      <p className="text-sm font-semibold">{label}</p>
      <div className="mt-2 flex items-center gap-2 rounded-2xl border border-line bg-paper py-1.5 pl-4 pr-1.5">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted" title={value}>
          {value || " "}
        </span>
        <Button className="min-h-10 shrink-0 rounded-xl px-3 text-sm" onClick={() => void copy()} disabled={!value} aria-label={`Copy ${label.toLowerCase()}`}>
          <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
        </Button>
      </div>
      <p className="mt-1.5 text-xs text-muted">{help}</p>
    </div>
  );
}

function Share({ draw }: { draw: FairDrawView }) {
  const origin = useSyncExternalStore(subscribeNever, pageOrigin, serverOrigin);
  const canShare = useSyncExternalStore(subscribeNever, browserCanShare, serverCanShare);
  const link = origin ? `${origin}${grantPath(draw.address)}` : "";
  const blink = origin ? applyBlinkApiUrl(origin, draw.address) : "";
  return (
    <Card>
      <h2 className="text-xl font-semibold">Share</h2>
      <div className="mt-4 flex flex-col gap-4">
        <CopyRow label="Link to this page" value={link} help="Anyone can open it, apply while applications are open, and verify the pick afterwards." />
        <CopyRow
          label="Apply Blink"
          value={blink}
          help="The page link is also a Solana Action: wallets and apps that support Blinks show it as an Apply card. This is its Action URL."
        />
        {canShare && (
          <Button
            variant="secondary"
            className="self-start"
            disabled={!link}
            onClick={() => {
              void navigator.share({ title: grantTitle(draw), text: grantShareText(draw), url: link }).catch(() => {});
            }}
          >
            Share…
          </Button>
        )}
      </div>
    </Card>
  );
}

function HowItWorks() {
  return (
    <Card className="bg-paper">
      <h2 className="text-lg font-semibold">How the pick stays fair</h2>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-muted">
        <li>
          The sponsor puts the grant money in this draw&apos;s own vault before the deadline. Only the program can pay out of
          it.
        </li>
        <li>
          People apply, and LuckySave&apos;s server co-signs each application after its rate limit. The list is public, and
          so is any removal by the organizer, which is possible only until the deadline.
        </li>
        <li>
          At the deadline anyone can lock the list: it is fingerprinted before any random number exists, and the draw offers
          only the grants the vault can pay.
        </li>
        <li>The program picks the recipients from the hashes of two later blocks and pays each one from the vault.</li>
        <li>Anyone can recompute every step in the browser, and see that one added name breaks the check.</li>
      </ol>
      <p className="mt-3 text-xs text-muted">{CLOSE_RULES}</p>
      <p className="mt-2 text-xs text-muted">
        Solana devnet: on devnet, grants are sponsor-funded test dollars with no real value. Two block hashes from two leader
        windows are much harder to rig than one, but not impossible; a VRF is the upgrade path.
      </p>
    </Card>
  );
}

function Loading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading the grant draw">
      <BackLink />
      <Card>
        <Skeleton className="h-6 w-36" />
        <Skeleton className="mt-4 h-10 w-72 max-w-full" />
        <Skeleton className="mt-3 h-6 w-48" />
        <Skeleton className="mt-6 h-20 w-full" />
      </Card>
      <Card>
        <Skeleton className="h-6 w-28" />
        <Skeleton className="mt-4 h-12 w-full" />
      </Card>
    </div>
  );
}

/**
 * One grant draw (/grants/<address>): what it offers and until when, applying,
 * the public applicant list, the live pick once the deadline passes, the
 * verify panel with its tamper test, funding, and sharing.
 */
export function GrantView({ address }: { address: string }) {
  const { data: draw, error, mutate } = useFairDraw(address);
  const { data: vault } = useFairVault(draw);
  const { session } = useSession();
  const now = useNowSecs();
  const me = session?.address ?? null;

  if (draw === undefined) {
    if (!error) return <Loading />;
    return (
      <div className="flex flex-col gap-5">
        <BackLink />
        <Card>
          <h1 className="text-2xl font-semibold">We couldn&apos;t load this grant draw</h1>
          <p className="mt-1 text-sm text-muted">The public devnet connection may be busy. Nothing has changed on chain.</p>
          <Button variant="secondary" className="mt-4 min-h-11 px-4 text-sm" onClick={() => void mutate()}>
            Try again
          </Button>
        </Card>
      </div>
    );
  }

  if (draw === null) {
    return (
      <div className="flex flex-col gap-5">
        <BackLink />
        <Card>
          <h1 className="text-2xl font-semibold">Grant draw not found</h1>
          <p className="mt-2 text-muted">
            There is no grant draw at <span className="break-all font-mono text-sm">{address}</span>
            {isMockMode ? " in this sample." : " on Solana devnet yet."} If it was posted a moment ago, this page will find it
            in a few seconds.
          </p>
          <Link
            href="/grants"
            className="mt-4 inline-flex min-h-11 items-center justify-center rounded-2xl bg-brand px-5 font-semibold text-white hover:bg-brand-deep"
          >
            See all grant draws
          </Link>
        </Card>
      </div>
    );
  }

  if (!isAppMint(draw.mint)) {
    return (
      <div className="flex flex-col gap-5">
        <BackLink />
        <OtherTokenHeader draw={draw} />
        <Applicants draw={draw} me={me} />
        <FairVerifyPanel draw={draw} />
      </div>
    );
  }

  const stage = now ? fairStage(draw, now) : null;
  const organizer = me !== null && me === draw.organizer;

  return (
    <div className="flex flex-col gap-5">
      <BackLink />
      <Suspense fallback={null}>
        <PostedNotice draw={draw} />
      </Suspense>
      <Header draw={draw} now={now} />
      <FairReveal draw={draw} vault={vault} me={me} />
      {stage === "accepting" && <GrantApply draw={draw} />}
      <Applicants draw={draw} me={me} />
      {stage === "accepting" && draw.amountPerWinner > ZERO && <GrantFund draw={draw} vault={vault} />}
      {organizer && now > 0 && <OrganizerTools draw={draw} now={now} />}
      <FairVerifyPanel draw={draw} />
      <Share draw={draw} />
      <HowItWorks />
    </div>
  );
}

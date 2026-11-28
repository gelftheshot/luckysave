"use client";

import { useEffect, useState, type ReactNode } from "react";
import { isMockMode } from "@/lib/config";
import { APPROX_SLOT_MS, DRAW_DELAY_SLOTS, LEADER_GAP_SLOTS } from "@/lib/constants";
import { currentCopy } from "@/lib/errors";
import { fairRecipients, fairStage, lockWinners, revealReadyAfterSlot, type FairDrawView, type FairStage } from "@/lib/fair";
import { crankDue, nextCrankDelay, offerAfterLock, rearmsText, type CrankReply } from "@/lib/fairView";
import { formatDateTime, formatUsd, formatUsdShort, shortAddress } from "@/lib/format";
import { useNowSecs, useSlot } from "@/lib/hooks";
import { bytesToHex } from "@/lib/verifyDraw";
import { useFairActions, usePaymentSignatures } from "./FairData";
import { AddressLink, Card, cx, TxLink } from "./ui";

const ZERO = BigInt(0);

/**
 * Drives the draw forward while this page is open: one crank step, then the
 * next as nextCrankDelay says (lock, pick, pay), until it is done or waits on
 * someone. Restarts when the draw moves on. The server also runs the crank on
 * a schedule, so the draw moves on with nobody watching too.
 */
function useCrankLoop(draw: FairDrawView, stage: FairStage) {
  const { crank } = useFairActions();
  const [reply, setReply] = useState<CrankReply | null>(null);
  const [paidSigs, setPaidSigs] = useState<Map<number, string>>(() => new Map());
  const due = crankDue(stage);

  useEffect(() => {
    if (!due) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      const r = await crank({ address: draw.address });
      if (!live) return;
      setReply(r);
      const sig = r.signature;
      if (r.action === "pay" && sig && r.paid) {
        setPaidSigs((prev) => {
          const next = new Map(prev);
          r.paid!.forEach((i, k) => next.set(i, r.paidSignatures?.[k] ?? sig));
          return next;
        });
      }
      const delay = nextCrankDelay(r);
      if (delay !== null) timer = setTimeout(run, delay);
    };
    timer = setTimeout(run, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [due, draw.address, draw.status, crank]);

  return { reply: due ? reply : null, paidSigs };
}

function Hash({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <code className={cx("block break-all rounded-xl bg-white/10 px-3 py-2 font-mono text-[11px] leading-relaxed text-white/90 sm:text-xs", className)}>
      {children}
    </code>
  );
}

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children?: ReactNode }) {
  return (
    <li className="animate-rise">
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={cx(
            "grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold",
            done ? "bg-gold-bright text-ink" : "border border-white/30 text-white/70",
          )}
        >
          {done ? "✓" : n}
        </span>
        <h3 className="font-semibold">
          <span className="sr-only">{done ? "Done: " : "In progress: "}</span>
          {title}
        </h3>
      </div>
      {children && <div className="mt-3 space-y-2 text-sm text-white/75 sm:pl-10">{children}</div>}
    </li>
  );
}

function BlocksToGo({ draw }: { draw: FairDrawView }) {
  const { data: slot } = useSlot(true);
  const ready = revealReadyAfterSlot(draw);
  const left = slot === undefined ? null : ready >= slot ? Number(ready - slot) + 1 : 0;
  const span = DRAW_DELAY_SLOTS + LEADER_GAP_SLOTS + 1;
  const progress = left === null ? 0 : Math.min(1, Math.max(0, 1 - left / span));
  return (
    <div>
      <div className="flex items-end gap-6">
        <div>
          <p className="text-xs text-white/60">Blocks to go</p>
          <p className="num text-4xl font-semibold text-white">{left === null ? "…" : left}</p>
        </div>
        <div>
          <p className="text-xs text-white/60">About</p>
          <p className="num text-2xl font-semibold text-white">{left === null ? "…" : `${Math.ceil((left * APPROX_SLOT_MS) / 1000)}s`}</p>
        </div>
      </div>
      <div
        className="mt-3 h-2 overflow-hidden rounded-full bg-white/15"
        role="progressbar"
        aria-label="Waiting for the two blocks"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
      >
        <div className="h-full rounded-full bg-gold-bright transition-[width] duration-500" style={{ width: `${progress * 100}%` }} />
      </div>
    </div>
  );
}

function Recipients({ draw, paidSigs, me }: { draw: FairDrawView; paidSigs: Map<number, string>; me: string | null }) {
  const { data: found } = usePaymentSignatures(draw);
  const money = draw.amountPerWinner > ZERO;
  return (
    <ol className="space-y-2" aria-label="Recipients">
      {fairRecipients(draw).map((r) => {
        const sig = paidSigs.get(r.index) ?? found?.get(r.wallet);
        const mine = me === r.wallet;
        return (
          <li
            key={r.index}
            className="animate-pop rounded-2xl border border-gold-bright/40 bg-gold-bright/10 px-3 py-3 sm:px-4"
            style={{ animationDelay: `${200 + r.index * 450}ms` }}
          >
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <p className="min-w-0 font-mono text-sm font-semibold text-white">
                <span className="mr-2 text-gold-bright">#{r.index + 1}</span>
                <span className="sr-only">Applicant {r.entrant + 1}, wallet </span>
                {shortAddress(r.wallet, 5)}
                {mine && <span className="ml-2 rounded-full bg-gold-bright px-2 py-0.5 font-sans text-xs text-ink">You</span>}
              </p>
              {money ? (
                r.paid ? (
                  <p className="text-sm font-semibold text-gold-bright">
                    {formatUsdShort(draw.amountPerWinner)} USDC paid
                    {sig && !isMockMode && (
                      <>
                        {" · "}
                        <span className="text-white/90">
                          <TxLink signature={sig}>Explorer</TxLink>
                        </span>
                      </>
                    )}
                  </p>
                ) : (
                  <p className="text-sm text-white/70">Paying {formatUsdShort(draw.amountPerWinner)}…</p>
                )
              ) : (
                <p className="text-sm font-semibold text-gold-bright">Gets a place</p>
              )}
            </div>
            <p className="mt-1 text-xs text-white/55">
              Applicant #{r.entrant + 1} on the list{r.via === 1 ? " · applied with Google sign-in" : ""}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

/** Why the page can't move the draw on right now, in plain words (null when nothing needs saying). */
function ReplyNote({ reply }: { reply: CrankReply | null }) {
  if (!reply || reply.ok) return null;
  return (
    <p role="status" className="rounded-2xl border border-white/15 bg-white/5 px-4 py-3 text-sm text-white/85">
      {currentCopy(reply.error ?? "The next step couldn't run right now.")} This page keeps trying.
    </p>
  );
}

/** Before the lock: what the vault covers now, so what the lock will offer. */
function CoverNote({ draw, vault }: { draw: FairDrawView; vault: bigint | undefined }) {
  if (draw.amountPerWinner <= ZERO || vault === undefined) return null;
  const k = lockWinners(draw, vault);
  const text =
    k >= draw.winnersWanted
      ? `The vault holds ${formatUsd(vault)}: every grant is funded.`
      : k === 0
        ? `The vault holds ${formatUsd(vault)}, less than one grant, so the lock offers no grants and nobody is picked.`
        : `The vault holds ${formatUsd(vault)}: enough for ${k} of ${draw.winnersWanted} grants, so the lock offers ${k}.`;
  return <p>{text}</p>;
}

/**
 * The live pick, shown from the deadline on: the page locks the applicant list
 * through the permissionless crank (its fingerprint appears), waits for the
 * two later blocks (their hashes drop in), and the recipients light up with
 * "$X USDC paid" and Explorer links as each payment lands. Afterwards it stays
 * as the record of who received what.
 */
export function FairReveal({ draw, vault, me }: { draw: FairDrawView; vault: bigint | undefined; me: string | null }) {
  const now = useNowSecs();
  const stage = now ? fairStage(draw, now) : null;
  const { reply, paidSigs } = useCrankLoop(draw, stage ?? "accepting");
  if (!stage || stage === "accepting") return null;

  const locked = draw.committedAt > 0;
  const picked = draw.revealedAt > 0;
  const n = draw.entrants.length;
  const heading =
    stage === "ready_to_lock"
      ? "Applications closed. Locking the list…"
      : stage === "no_applicants"
        ? "Applications closed"
        : stage === "picking"
          ? "List locked. Waiting for two blocks…"
          : stage === "paying"
            ? "Recipients picked. Paying them…"
            : picked
              ? draw.winners.length === 0
                ? "Nobody picked"
                : "Recipients picked"
              : "Closed";

  return (
    <Card className="bg-ink text-white">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold-bright">
        {stage === "complete" || stage === "closed" ? "The pick" : "Live"}
      </p>
      <h2 className="mt-2 text-2xl font-semibold sm:text-3xl" aria-live="polite">
        {heading}
      </h2>

      {stage === "no_applicants" || (stage === "closed" && !picked) ? (
        <p className="mt-3 text-white/75">
          {stage === "closed"
            ? "Nobody was on the list at the deadline, so nobody was picked. The organizer closed the draw and the vault's funds went back to them."
            : "Nobody was on the list at the deadline, so there is nothing to pick. The organizer can close the draw to get the funds back."}
        </p>
      ) : (
        <ol className="mt-6 space-y-6">
          <Step n={1} done={locked} title={locked ? `List locked: ${n} applicant${n === 1 ? "" : "s"}` : `Locking the list of ${n} applicant${n === 1 ? "" : "s"}`}>
            {locked ? (
              <>
                <p>
                  Locked {formatDateTime(draw.committedAt)}, before any random number existed. Its fingerprint (sha256 of every
                  wallet, in order) is stored on chain, so nobody can add, drop or reorder a name afterwards:
                </p>
                <Hash>{bytesToHex(draw.listHash)}</Hash>
                <p>{offerAfterLock(draw)}</p>
              </>
            ) : (
              <>
                <p>The list is being locked. Anyone can do this step; nobody can change the list after it.</p>
                <CoverNote draw={draw} vault={vault} />
                <ReplyNote reply={reply} />
              </>
            )}
          </Step>

          {locked && (
            <Step n={2} done={picked} title={picked ? "Two later blocks, two hashes" : "Waiting for two later blocks"}>
              {picked ? (
                <>
                  <p>
                    Block A, slot <span className="num font-semibold text-white">{draw.hashSlotA.toString()}</span>
                  </p>
                  <Hash className="animate-rise">{bytesToHex(draw.slotHashA)}</Hash>
                  <p>
                    Block B, slot <span className="num font-semibold text-white">{draw.hashSlotB.toString()}</span>
                  </p>
                  <Hash className="animate-rise [animation-delay:300ms]">{bytesToHex(draw.slotHashB)}</Hash>
                  <p className="text-xs text-white/55">
                    Both blocks were made after the lock, by two leader windows: much harder to rig than a single block hash,
                    but not impossible. A VRF is the upgrade path.
                  </p>
                  {draw.rearms > 0 && (
                    <p className="text-xs text-white/75">
                      {rearmsText(draw.rearms).label}: {rearmsText(draw.rearms).detail}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p>
                    The first block from slot <span className="num font-semibold text-white">{draw.targetSlot.toString()}</span> on,
                    and the first from slot{" "}
                    <span className="num font-semibold text-white">{revealReadyAfterSlot(draw).toString()}</span> on. Neither exists
                    yet.
                  </p>
                  <BlocksToGo draw={draw} />
                  <ReplyNote reply={reply} />
                </>
              )}
            </Step>
          )}

          {picked && draw.winners.length === 0 && (
            <Step n={3} done title="Nobody picked">
              <p>
                No grants were on offer when the list was locked: the vault held less than one grant. The organizer can close
                the draw and take back what is in the vault.
              </p>
              {stage === "closed" && <p>The organizer has closed the draw.</p>}
            </Step>
          )}

          {picked && draw.winners.length > 0 && (
            <Step
              n={3}
              done={stage === "complete" || stage === "closed"}
              title={`${draw.winners.length} recipient${draw.winners.length === 1 ? "" : "s"}, picked by the program`}
            >
              <Recipients draw={draw} paidSigs={paidSigs} me={me} />
              {stage === "paying" && <ReplyNote reply={reply} />}
              {stage === "closed" && <p>The organizer has closed the draw; anything left in the vault went back to them.</p>}
              <p className="pt-1">
                Paid straight from the grant vault{" "}
                <AddressLink address={draw.vault}>{shortAddress(draw.vault, 5)}</AddressLink>.{" "}
                <a href="#verify" className="font-semibold text-gold-bright underline underline-offset-2">
                  Verify every pick yourself
                </a>
              </p>
            </Step>
          )}
        </ol>
      )}
    </Card>
  );
}

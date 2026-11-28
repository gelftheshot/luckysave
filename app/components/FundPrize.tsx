"use client";

import Link from "next/link";
import { Fragment, useCallback, useId, useMemo, useState, type ReactNode } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction } from "@solana/web3.js";
import { useSaverActions, type ActionResult } from "@/lib/actions";
import { useCircle } from "@/lib/circle-context";
import { cleanName } from "@/lib/circles";
import { isMockMode } from "@/lib/config";
import { walletErrorMessage } from "@/lib/errors";
import { baseToDecimal, formatUsd, formatUsdShort, parseUsd, shortAddress } from "@/lib/format";
import { useActivity, useAppConfig, useNowSecs } from "@/lib/hooks";
import { buildFundPrizeIx, fetchTokenBalance, getProgram, type PoolView } from "@/lib/program";
import { useSession } from "@/lib/session";
import {
  buildSponsorMemoIx,
  capitalize,
  checkSponsorName,
  demoSponsorNames,
  fetchSponsorNames,
  groupSponsors,
  MAX_SPONSOR_NAME_CHARS,
  rememberDemoSponsorName,
  sponsorHistory,
  sponsorLabel,
  sponsorMemo,
  SPONSOR_PITCH,
  type SponsorContext,
  type SponsorNames,
} from "@/lib/sponsor";
import { timeAgo } from "@/lib/winners";
import { Button, Card, cx, Notice, Skeleton, TxLink } from "./ui";

const PRESETS = [1, 5, 10];
const ZERO = BigInt(0);
const NO_NAMES: SponsorNames = {};

// ---------- data ----------

/** Sponsor names (SPL memos) in the circle's recent transactions, by signature: one request a minute. */
function useSponsorNames() {
  const { connection } = useConnection();
  const { address } = useCircle();
  return useSWR(
    isMockMode ? ["demo:sponsor-names", address] : ["sponsor-names", address, connection.rpcEndpoint],
    () => (isMockMode ? demoSponsorNames() : fetchSponsorNames(connection, new PublicKey(address))),
    { refreshInterval: 60_000 },
  );
}

/**
 * Who funded the current prize of the circle in context, and its recent
 * prizes: the circle's decoded activity (shared with "Your history") plus the
 * sponsor memos.
 */
export function useSponsorHistory() {
  const activity = useActivity();
  const names = useSponsorNames();
  const history = useMemo(
    () => (activity.data ? sponsorHistory(activity.data, names.data ?? NO_NAMES) : undefined),
    [activity.data, names.data],
  );
  return { history, error: activity.error as unknown };
}

/** Keys known without a memo: the app's devnet sponsor (the server's key funds the featured circle) and the creator. */
function useSponsorContext(pool: PoolView): SponsorContext {
  const { data: appConfig } = useAppConfig();
  return { appSponsor: appConfig?.relayer ?? null, creator: pool.creator };
}

/**
 * Sends `fund_prize` and, when the sponsor gives a name, an SPL Memo
 * "LuckySave sponsor: <name>" in the same transaction, signed by the funder.
 */
function useSponsorPrize(pool: PoolView) {
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const { session } = useSession();
  const { fundPrize } = useSaverActions();
  const { mutate } = useSWRConfig();
  const { address } = useCircle();

  return useCallback(
    async (amount: bigint, name: string | null): Promise<ActionResult> => {
      const thanks = (signature?: string): ActionResult => ({
        ok: true,
        signature,
        message: !name
          ? `Thank you! ${formatUsd(amount)} is in the prize pot.`
          : session?.kind === "demo"
            ? `Thank you, ${name}! ${formatUsd(amount)} is in the sample prize pot (demo mode: nothing is sent to Solana).`
            : `Thank you, ${name}! ${formatUsd(amount)} is in the prize pot, and your name is saved on Solana with the payment.`,
      });
      if (!session?.address) return { ok: false, message: "Sign in first." };
      if (amount <= ZERO) return { ok: false, message: "Enter an amount like 5 or 2.50." };

      if (session.kind === "demo") {
        const res = await fundPrize(amount, pool);
        if (!res.ok) return res;
        if (name && res.signature) {
          rememberDemoSponsorName(res.signature, name);
          void mutate(["demo:sponsor-names", address]);
        }
        return thanks(res.signature);
      }
      if (session.kind !== "phantom" || !publicKey) {
        return { ok: false, message: "Sponsoring needs a wallet that signs, like Phantom. Google sign-in can save, but not sponsor." };
      }
      try {
        const held = await fetchTokenBalance(connection, publicKey, new PublicKey(pool.mint));
        if (held < amount) {
          return {
            ok: false,
            message:
              held === ZERO
                ? "You don't have any test dollars yet. Tap “Get test dollars” first."
                : `You only have ${formatUsd(held)} in your account.`,
          };
        }
        const ixs = [await buildFundPrizeIx(getProgram(connection), { funder: publicKey, pool, amount })];
        if (name) ixs.push(buildSponsorMemoIx(name, publicKey));
        const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
        const tx = new Transaction({ feePayer: publicKey, blockhash, lastValidBlockHeight }).add(...ixs);
        const signature = await sendTransaction(tx, connection, { preflightCommitment: "confirmed" });
        const res = await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
        if (res.value.err) throw new Error(`Transaction failed: ${JSON.stringify(res.value.err)}`);
        void mutate(() => true);
        return thanks(signature);
      } catch (err) {
        return { ok: false, message: walletErrorMessage(err) };
      }
    },
    [session, publicKey, connection, sendTransaction, fundPrize, pool, mutate, address],
  );
}

// ---------- "This prize is sponsored by" ----------

/** "A, B and C". */
function joinWithAnd(parts: ReactNode[]): ReactNode {
  return parts.map((part, i) => (
    <Fragment key={i}>
      {i === 0 ? "" : i === parts.length - 1 ? " and " : ", "}
      {part}
    </Fragment>
  ));
}

/**
 * One line on a circle's page: who funded the prize being built now, from the
 * memos of the gifts since the last draw, and a link to sponsor it too.
 */
export function SponsoredBy({ pool }: { pool: PoolView }) {
  const { history } = useSponsorHistory();
  const ctx = useSponsorContext(pool);
  const { paths } = useCircle();

  let line: ReactNode;
  if (pool.prizePot === ZERO) {
    line = "No prize yet: sponsor this circle's next prize.";
  } else if (!history) {
    line = <Skeleton className="h-5 w-64 max-w-full" />;
  } else {
    const groups = groupSponsors(history.current, ctx);
    const known = groups.reduce((sum, g) => sum + g.amount, ZERO);
    if (groups.length === 0 || known > pool.prizePot) {
      // No gift in the recent activity, or the activity is a refresh behind the pot.
      line = `This prize of ${formatUsd(pool.prizePot)} is funded by sponsors.`;
    } else {
      const shown = groups.slice(0, 3);
      const rest = pool.prizePot - shown.reduce((sum, g) => sum + g.amount, ZERO);
      const parts: ReactNode[] = shown.map((g) => (
        <span key={`${g.funder}|${g.label}`}>
          <strong className="font-semibold">{g.label}</strong> (+{formatUsdShort(g.amount)})
        </span>
      ));
      if (rest > ZERO) parts.push(<span key="others">others (+{formatUsdShort(rest)})</span>);
      line = <>This prize is sponsored by {joinWithAnd(parts)}.</>;
    }
  }

  return (
    <section
      aria-label="Prize sponsors"
      className="flex flex-col gap-3 rounded-3xl border border-gold/20 bg-gold-soft px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
    >
      <div className="flex min-w-0 items-start gap-3">
        <GiftIcon />
        <div className="min-w-0">
          <div className="break-words text-sm text-ink">{line}</div>
          <p className="mt-0.5 text-xs text-gold">{SPONSOR_PITCH}</p>
        </div>
      </div>
      <Link
        href={paths.fund}
        className="inline-flex min-h-10 shrink-0 items-center justify-center self-start rounded-xl bg-gold-bright px-4 text-sm font-semibold text-ink hover:brightness-95 sm:self-auto"
      >
        Sponsor it
      </Link>
    </section>
  );
}

// ---------- the sponsor form ----------

/**
 * "Sponsor this prize": anyone with a wallet that signs can add to a circle's
 * prize pot (`fund_prize`), optionally under a public name that is saved on
 * chain as a memo in the same transaction.
 */
export function FundPrizeCard({ pool }: { pool: PoolView }) {
  const { session } = useSession();
  const sponsor = useSponsorPrize(pool);
  const [input, setInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const ids = useId();

  const amount = parseUsd(input);
  const nameCheck = checkSponsorName(nameInput);
  const name = nameCheck.ok ? nameCheck.name : null;
  const nameChars = Array.from(cleanName(nameInput)).length;
  const canSign = session?.kind === "phantom" || session?.kind === "demo";
  const amountProblem = input && amount === null ? "Enter an amount like 5 or 2.50" : null;
  const nameProblem = nameCheck.ok ? null : nameCheck.error;

  async function submit() {
    if (amount === null || !canSign || !nameCheck.ok) return;
    setBusy(true);
    setResult(null);
    const res = await sponsor(amount, nameCheck.name);
    setResult(res);
    setBusy(false);
    if (res.ok) setInput("");
  }

  return (
    <Card>
      <h2 className="text-lg font-semibold">Sponsor this prize</h2>
      <p className="mt-1 text-sm text-muted">{SPONSOR_PITCH}</p>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        A gift goes to the next winner, so it isn&apos;t savings and can&apos;t be withdrawn. On devnet, sponsors give test
        dollars.
      </p>

      <label htmlFor={`${ids}-amount`} className="mt-4 block text-sm font-medium">
        Amount
      </label>
      <div className="mt-1 flex items-center rounded-2xl border border-line bg-white px-4 focus-within:border-brand">
        <span className="text-2xl font-semibold text-muted">$</span>
        <input
          id={`${ids}-amount`}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={input}
          aria-invalid={amountProblem ? true : undefined}
          aria-describedby={amountProblem ? `${ids}-amount-problem` : undefined}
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
            className="min-h-10 rounded-full border border-line bg-white px-4 text-sm font-semibold hover:border-ink/30"
          >
            ${d}
          </button>
        ))}
      </div>
      {amountProblem && (
        <p id={`${ids}-amount-problem`} className="mt-2 text-sm font-medium text-danger">
          {amountProblem}
        </p>
      )}

      <div className="mt-4 flex items-baseline justify-between gap-2">
        <label htmlFor={`${ids}-name`} className="text-sm font-medium">
          Sponsor name <span className="font-normal text-muted">(optional)</span>
        </label>
        <span className={cx("num text-xs", nameChars > MAX_SPONSOR_NAME_CHARS ? "font-semibold text-danger" : "text-muted")}>
          {nameChars}/{MAX_SPONSOR_NAME_CHARS}
        </span>
      </div>
      <input
        id={`${ids}-name`}
        value={nameInput}
        maxLength={80}
        autoComplete="organization"
        placeholder="Your company, club or family"
        aria-invalid={nameProblem ? true : undefined}
        aria-describedby={`${ids}-name-hint`}
        onChange={(e) => {
          setNameInput(e.target.value);
          setResult(null);
        }}
        className="mt-1 w-full rounded-2xl border border-line bg-white px-4 py-2.5 outline-none placeholder:text-muted/60 focus:border-brand"
      />
      <p id={`${ids}-name-hint`} className="mt-1 break-words text-xs leading-relaxed text-muted">
        {nameProblem ? (
          <span className="font-medium text-danger">{nameProblem}</span>
        ) : name ? (
          <>
            Saved on Solana in the same transaction, as the memo{" "}
            <span className="font-mono text-ink">&ldquo;{sponsorMemo(name)}&rdquo;</span>.
          </>
        ) : (
          "Shown on this circle and saved on Solana with your gift. Leave it empty to give anonymously."
        )}
      </p>

      <Button
        className="mt-4"
        variant="gold"
        block
        busy={busy}
        disabled={!canSign || amount === null || !nameCheck.ok}
        onClick={submit}
      >
        {amount ? `Sponsor ${formatUsd(amount)}` : "Sponsor this prize"}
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

      <SponsorList pool={pool} />
    </Card>
  );
}

/** The circle's recent gifts, newest first, with the name from each memo and the wallet that paid. */
function SponsorList({ pool }: { pool: PoolView }) {
  const { history, error } = useSponsorHistory();
  const ctx = useSponsorContext(pool);
  const now = useNowSecs();
  const gifts = history?.recent.slice(0, 8) ?? [];

  return (
    <div className="mt-6 border-t border-line pt-5">
      <h3 className="font-semibold">Sponsored prizes</h3>
      {!history && !error && (
        <div className="mt-3 space-y-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      )}
      {!history && Boolean(error) && <p className="mt-2 text-sm text-muted">We couldn&apos;t load the sponsors right now.</p>}
      {history && gifts.length === 0 && (
        <p className="mt-2 text-sm text-muted">No gifts in this circle&apos;s recent activity yet. Yours can be the first.</p>
      )}
      {gifts.length > 0 && (
        <ul className="mt-2 divide-y divide-line">
          {gifts.map((gift) => {
            const label = sponsorLabel(gift, ctx);
            return (
              <li key={gift.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className={cx("break-words font-medium", label.kind === "named" ? "text-ink" : "text-muted")}>
                    {capitalize(label.label)}
                  </p>
                  <p className="text-xs text-muted">
                    {gift.round === null ? "For the next draw" : `Draw #${gift.round}'s prize`}
                    {now && gift.blockTime ? ` · ${timeAgo(gift.blockTime, now)}` : ""}
                    {" · paid by "}
                    <span className="font-mono">{shortAddress(gift.funder)}</span>
                    {!isMockMode && (
                      <>
                        {" · "}
                        <TxLink signature={gift.signature}>{label.kind === "named" ? "memo" : "details"}</TxLink>
                      </>
                    )}
                  </p>
                </div>
                <span className="num shrink-0 font-semibold text-gold">+{formatUsd(gift.amount)}</span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-2 text-xs leading-relaxed text-muted">
        Names are chosen by sponsors and aren&apos;t checked: each one is a memo in the sponsor&apos;s own transaction, shown
        next to the wallet that paid.
      </p>
    </div>
  );
}

function GiftIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="mt-0.5 size-5 shrink-0 text-gold" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3.5" y="8" width="17" height="4" rx="1" />
      <path d="M5 12v7.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V12M12 8v12.5" strokeLinejoin="round" />
      <path d="M12 8c-1.5-3-5-3.6-5-1.6S10 8 12 8Zm0 0c1.5-3 5-3.6 5-1.6S14 8 12 8Z" strokeLinejoin="round" />
    </svg>
  );
}

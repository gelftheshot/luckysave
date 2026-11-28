"use client";

import { useCallback, useSyncExternalStore } from "react";
import { useSWRConfig } from "swr";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { LAMPORTS_PER_SOL, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import type { SubmitOutcome } from "@pollar/core";
import { checkCircleName, isValidInterval, randomPoolId, withdrawProblem } from "./circles";
import { config, isMockMode } from "./config";
import { MAX_SAVERS, MIN_DEPOSIT, POOL_ACCOUNT_SPACE, TOKEN_ACCOUNT_SPACE, VIA_DEPOSIT_BOX, VIA_WALLET } from "./constants";
import { humanizeError, mayUseFallback, pollarMessage, programErrorName, walletErrorMessage } from "./errors";
import { formatUsd } from "./format";
import { fetchAppConfig } from "./hooks";
import { demoCreateCircle, demoDeposit, demoFaucet, demoFundPrize, demoStartDraw, demoWithdraw } from "./mock";
import { findPoolPda, findVaultAta } from "./pda";
import {
  buildDepositIx,
  buildDrawIx,
  buildFundPrizeIx,
  buildInitializePoolIx,
  buildRearmDrawIx,
  buildStartDrawIx,
  buildWithdrawIx,
  canRearm,
  depositBoxFor,
  fetchPool,
  fetchTokenBalance,
  getProgram,
  nextCrankStep,
  POOL_ADDRESS,
  POOL_ID,
  PROGRAM_ID,
  type PoolView,
} from "./program";
import { useSession } from "./session";

/** "sponsored": the server added the featured circle's devnet sponsor prize; the draw is not due yet. */
export type DrawStep = "start_draw" | "postponed" | "draw" | "rearm_draw" | "sponsored" | "none";
/** `step`: what runDraw did. */
export type ActionResult = { ok: boolean; message: string; signature?: string; step?: DrawStep };
export type CreateCircleResult = ActionResult & { poolId?: bigint };

const ok = (message: string, signature?: string): ActionResult => ({ ok: true, message, signature });
const failed = (message: string): ActionResult => ({ ok: false, message });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ZERO = BigInt(0);

const POSTPONED =
  "Every dollar in this circle arrived after the last draw, so the draw moved back one round. From now on, all of it counts.";

// ---- Pollar payments that were sent but not yet credited (kept so they can be retried) ----

/** `pool` is the circle id (missing on entries saved before circles existed: the featured circle). */
export type PendingCredit = { signature: string; amount: string; at: number; pool?: string };
const pendingKey = (address: string) => `luckysave:pending-credit:${address}`;

export function readPendingCredits(address: string | null): PendingCredit[] {
  if (!address) return [];
  try {
    return JSON.parse(window.localStorage.getItem(pendingKey(address)) ?? "[]") as PendingCredit[];
  } catch {
    return [];
  }
}

const pendingListeners = new Set<() => void>();
const pendingCache = new Map<string, { raw: string; list: PendingCredit[] }>();
const NO_PENDING: PendingCredit[] = [];

function writePendingCredits(address: string, list: PendingCredit[]) {
  try {
    window.localStorage.setItem(pendingKey(address), JSON.stringify(list));
  } catch {
    // ignore: storage unavailable
  }
  pendingListeners.forEach((l) => l());
}

function pendingSnapshot(address: string | null): PendingCredit[] {
  if (!address) return NO_PENDING;
  let raw = "[]";
  try {
    raw = window.localStorage.getItem(pendingKey(address)) ?? "[]";
  } catch {
    return NO_PENDING;
  }
  const cached = pendingCache.get(address);
  if (cached && cached.raw === raw) return cached.list;
  const list = readPendingCredits(address);
  pendingCache.set(address, { raw, list });
  return list;
}

function subscribePending(cb: () => void) {
  pendingListeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    pendingListeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

/** Pollar payments sent but not credited yet (survive reloads), for every circle. */
export function usePendingCredits(address: string | null): PendingCredit[] {
  return useSyncExternalStore(subscribePending, () => pendingSnapshot(address), () => NO_PENDING);
}

/** The circle a pending credit belongs to. */
export function pendingPoolId(p: PendingCredit): bigint {
  return p.pool && /^\d{1,20}$/.test(p.pool) ? BigInt(p.pool) : POOL_ID;
}

async function postJson(url: string, body: unknown, token?: string | null) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { res, data };
}

const NO_CONFIG = "We couldn't load this site's settings. Please try again in a moment.";

const GOOGLE_NOT_HERE =
  "Saving with Google sign-in isn't available in this circle, because it doesn't use LuckySave's server key. Connect Phantom to save here.";

const BOX_SAFE = "Your dollars are safe in your deposit box: tap “Add it to my savings” in a moment.";

/** Progress of a multi-step deposit, for the UI. */
export type DepositStatus = (text: string) => void;

export function useSaverActions() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const { session, pollar } = useSession();
  const { mutate } = useSWRConfig();

  const refresh = useCallback(() => {
    void mutate(() => true);
  }, [mutate]);

  /** A failure as plain words; for Phantom, with the devnet switch when that is the likely cause. */
  const explain = useCallback(
    (err: unknown) => (session?.kind === "phantom" ? walletErrorMessage(err) : humanizeError(err)),
    [session?.kind],
  );

  const sendWithWallet = useCallback(
    async (ixs: TransactionInstruction[]): Promise<string> => {
      if (!publicKey) throw new Error("Wallet not connected");
      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
      const tx = new Transaction({ feePayer: publicKey, blockhash, lastValidBlockHeight }).add(...ixs);
      const signature = await sendTransaction(tx, connection, { preflightCommitment: "confirmed" });
      const res = await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
      if (res.value.err) throw new Error(`Transaction failed: ${JSON.stringify(res.value.err)}`);
      return signature;
    },
    [connection, publicKey, sendTransaction],
  );

  /** Ask the server to credit a Pollar payment; retries while the payment is still landing. */
  const creditPayment = useCallback(
    async (signature: string, amount: string, poolId: bigint = POOL_ID): Promise<ActionResult> => {
      const address = session?.address;
      // The server looks at the payment once per request, so keep asking for about 30 seconds while it lands.
      const attempts = 10;
      for (let attempt = 0; attempt < attempts; attempt++) {
        const token = await pollar.getAccessToken();
        if (!token) return failed("Your session expired. Please sign in again.");
        const { res, data } = await postJson("/api/credit", { signature, amount, pool: poolId.toString() }, token);
        if (res.ok && data.ok) {
          if (address) writePendingCredits(address, readPendingCredits(address).filter((p) => p.signature !== signature));
          refresh();
          return data.status === "already_credited"
            ? ok("This deposit is already in your savings.")
            : ok(`Added ${formatUsd(BigInt(String(data.amount)))} to your savings.`, String(data.signature));
        }
        if (data.retry === true && attempt < attempts - 1) {
          await sleep(3000);
          continue;
        }
        return failed(String(data.error ?? "We couldn't add your deposit yet. Your dollars are safe; try “Finish deposit”."));
      }
      return failed("We couldn't add your deposit yet. Your dollars are safe; try “Finish deposit”.");
    },
    [pollar, session?.address, refresh],
  );

  /**
   * Moves the saver's deposit box into their savings: POST /api/sweep, where
   * the server calls the permissionless `sweep_deposit(owner)`. Retries while
   * a payment is still landing or a draw is running. `expect` (a deposit just
   * paid) lets it notice when another sweep, from another tab or anyone,
   * already added the money.
   */
  const sweepDepositBox = useCallback(
    async (pool: PoolView, expect?: { amount: bigint; balanceBefore: bigint }): Promise<ActionResult> => {
      const owner = session?.address;
      if (!owner) return failed("Sign in first.");
      if (isMockMode) return ok("Nothing is waiting in your deposit box.");
      const attempts = 8;
      for (let attempt = 1; attempt <= attempts; attempt++) {
        const { res, data } = await postJson("/api/sweep", { pool: pool.poolId.toString(), owner });
        if (res.ok && data.ok) {
          refresh();
          return data.status === "swept"
            ? ok(`Added ${formatUsd(BigInt(String(data.amount)))} to your savings.`, String(data.signature))
            : ok("Your deposit is in your savings.");
        }
        const code = String(data.code ?? "");
        const last = attempt === attempts;
        if (code === "DepositBoxEmpty") {
          if (expect) {
            // Empty box: the payment is still landing, or someone else's sweep already added it.
            const now = await fetchPool(connection, new PublicKey(pool.address)).catch(() => null);
            const balance = now?.savers.find((s) => s.owner === owner)?.balance ?? ZERO;
            if (balance >= expect.balanceBefore + expect.amount) {
              refresh();
              return ok(`Added ${formatUsd(expect.amount)} to your savings.`);
            }
          } else {
            refresh();
            return ok("Nothing is waiting in your deposit box.");
          }
          if (!last) {
            await sleep(2_500);
            continue;
          }
          return failed(`We can't see your payment in your deposit box yet. ${BOX_SAFE}`);
        }
        if ((code === "DrawInProgress" || code === "RATE_LIMITED") && !last) {
          await sleep(code === "DrawInProgress" ? 5_000 : 1_500);
          continue;
        }
        refresh();
        return failed(String(data.error ?? `We couldn't add your deposit yet. ${BOX_SAFE}`));
      }
      return failed(`We couldn't add your deposit yet. ${BOX_SAFE}`);
    },
    [session?.address, connection, refresh],
  );

  /** The fallback (docs/SPEC.md): pay the server's deposit address; /api/credit forwards it into the vault and credits it. */
  const depositThroughServer = useCallback(
    async (amount: bigint, live: PoolView, onStatus?: DepositStatus): Promise<ActionResult> => {
      const address = session?.address;
      if (!address) return failed("Sign in first.");
      const info = (await fetch(`/api/credit?pool=${live.poolId}`).then((r) => r.json()).catch(() => null)) as {
        fallbackAddress?: string | null;
      } | null;
      if (!info?.fallbackAddress) return failed("Google sign-in can't pay into this circle right now. Please try again later.");
      onStatus?.(`Sending ${formatUsd(amount)} to LuckySave's deposit address (the fee is on Pollar)…`);
      const outcome = await pollar.sendUsdc(info.fallbackAddress, amount, live.mint);
      if (outcome.status === "error") return failed(pollarMessage(outcome.code, outcome.message ?? outcome.details));
      if (outcome.status === "cosign_pending") return failed("Approve the payment in the Pollar window, then try again.");
      writePendingCredits(address, [
        ...readPendingCredits(address),
        { signature: outcome.hash, amount: amount.toString(), at: Date.now(), pool: live.poolId.toString() },
      ]);
      onStatus?.("Adding it to your savings…");
      return creditPayment(outcome.hash, amount.toString(), live.poolId);
    },
    [session?.address, pollar, creditPayment],
  );

  const deposit = useCallback(
    async (amount: bigint, pool: PoolView, onStatus?: DepositStatus): Promise<ActionResult> => {
      if (!session?.address) return failed("Sign in first.");
      if (amount < MIN_DEPOSIT) return failed("The minimum deposit is $1.");
      if (pool.status === "drawing") return failed("A draw is happening right now. Deposits reopen in a minute.");
      const known = pool.savers.some((s) => s.owner === session.address);
      if (!known && pool.savers.length >= MAX_SAVERS) {
        return failed(`This circle is full (${MAX_SAVERS} savers). Only people already saving here can add more.`);
      }
      try {
        if (session.kind === "demo") {
          const via = session.label.includes("Phantom") ? VIA_WALLET : VIA_DEPOSIT_BOX;
          const sig = await demoDeposit(pool.address, session.address, amount, via);
          return ok(`Added ${formatUsd(amount)} to your savings.`, sig);
        }

        if (session.kind === "phantom") {
          const owner = new PublicKey(session.address);
          const held = await fetchTokenBalance(connection, owner, new PublicKey(pool.mint));
          if (held < amount) {
            return failed(
              held === ZERO
                ? "You don't have any test dollars yet. Tap “Get test dollars” first."
                : `You only have ${formatUsd(held)} in your account.`,
            );
          }
          const ix = await buildDepositIx(getProgram(connection), { owner, pool, amount });
          const sig = await sendWithWallet([ix]);
          refresh();
          return ok(`Added ${formatUsd(amount)} to your savings.`, sig);
        }

        // Pollar (Google sign-in), docs/SPEC.md: a gasless USDC payment into the saver's own
        // deposit box (PDA ["deposit", pool, owner]), then the permissionless sweep_deposit.
        if (!pollar.verified) return failed("Your session is still loading. Try again in a moment.");
        // Right before paying, re-check that the circle is open, has room and uses the app's
        // relayer (withdrawals for Google savers need it).
        const [appConfig, live] = await Promise.all([
          fetchAppConfig().catch(() => null),
          fetchPool(connection, new PublicKey(pool.address)),
        ]);
        if (!appConfig) return failed(NO_CONFIG);
        if (!live) return failed("This circle doesn't exist on the network.");
        if (!appConfig.relayer || live.relayer !== appConfig.relayer) return failed(GOOGLE_NOT_HERE);
        if (live.status === "drawing") return failed("A draw is happening right now. Deposits reopen in a minute.");
        const mine = live.savers.find((s) => s.owner === session.address);
        if (!mine && live.savers.length >= MAX_SAVERS) {
          return failed(`This circle is full (${MAX_SAVERS} savers). Only people already saving here can add more.`);
        }

        // 1. The box's token account must exist before the first payment: the server opens it once.
        const box = depositBoxFor(live, new PublicKey(session.address));
        if (!(await connection.getAccountInfo(box.tokenAccount, "confirmed"))) {
          onStatus?.("Opening your deposit box (first time only)…");
          const token = await pollar.getAccessToken();
          if (!token) return failed("Your session expired. Please sign in again.");
          const { res, data } = await postJson("/api/deposit-box", { pool: live.poolId.toString() }, token);
          if (!res.ok || !data.ok) return failed(String(data.error ?? "We couldn't open your deposit box. Please try again."));
        }

        // 2. Pay into the box. Pollar's gas wallet pays the fee.
        onStatus?.(`Sending ${formatUsd(amount)} to your deposit box (the fee is on Pollar)…`);
        const outcome: SubmitOutcome = await pollar.sendUsdc(box.address.toBase58(), amount, live.mint);
        if (outcome.status === "error" && mayUseFallback(outcome)) {
          // Pollar may refuse an off-curve (program-owned) address like the box. The fallback
          // address is the server's and is not tied to a circle, so only the featured circle uses it.
          if (live.address !== POOL_ADDRESS.toBase58()) {
            return failed(
              `${pollarMessage(outcome.code, outcome.message ?? outcome.details)} Saving with Google sign-in works in the main LuckySave circle, or connect Phantom to save here.`,
            );
          }
          return depositThroughServer(amount, live, onStatus);
        }
        if (outcome.status === "error") return failed(pollarMessage(outcome.code, outcome.message ?? outcome.details));
        if (outcome.status === "cosign_pending") {
          // Don't pay again: once approved, the payment lands in the box and the dashboard offers to add it.
          return failed("Approve the payment in the Pollar window. Once it goes through, it waits in your deposit box, ready to add to your savings.");
        }

        // 3. Sweep the box into savings: permissionless, the box decides who is credited.
        onStatus?.("Adding it to your savings…");
        return sweepDepositBox(live, { amount, balanceBefore: mine?.balance ?? ZERO });
      } catch (err) {
        return failed(explain(err));
      }
    },
    [session, connection, pollar, sendWithWallet, sweepDepositBox, depositThroughServer, refresh, explain],
  );

  const withdraw = useCallback(
    async (amount: bigint | "all", pool: PoolView): Promise<ActionResult> => {
      if (!session?.address) return failed("Sign in first.");
      if (pool.status === "drawing") return failed("A draw is happening right now. Withdrawals reopen in a minute.");
      const saver = pool.savers.find((s) => s.owner === session.address);
      const balance = saver?.balance ?? ZERO;
      const value = amount === "all" ? balance : amount;
      if (value <= ZERO) return failed("There is nothing to withdraw yet.");
      const problem = withdrawProblem(value, balance);
      if (problem) return failed(problem);
      try {
        if (session.kind === "demo") {
          const res = await demoWithdraw(pool.address, session.address, amount);
          return ok(`${formatUsd(res.amount)} is back in your account.`, res.signature);
        }
        if (session.kind === "phantom") {
          const owner = new PublicKey(session.address);
          const ix = await buildWithdrawIx(getProgram(connection), { signer: owner, owner, pool, amount: value });
          const sig = await sendWithWallet([ix]);
          refresh();
          return ok(`${formatUsd(value)} is back in your account.`, sig);
        }
        if (saver && !saver.managed) {
          return failed("These savings were added from a wallet, so only that wallet can withdraw them.");
        }
        const appConfig = await fetchAppConfig().catch(() => null);
        if (!appConfig) return failed(NO_CONFIG);
        if (!appConfig.relayer || pool.relayer !== appConfig.relayer) {
          return failed(
            "This circle no longer uses LuckySave's server key, so the app can't withdraw for you here. Your money can only go to your own account; ask the circle's creator.",
          );
        }
        const token = await pollar.getAccessToken();
        if (!token) return failed("Your session expired. Please sign in again.");
        const { res, data } = await postJson(
          "/api/withdraw",
          { amount: amount === "all" ? "all" : value.toString(), pool: pool.poolId.toString() },
          token,
        );
        if (!res.ok || !data.ok) return failed(String(data.error ?? "The withdrawal didn't go through."));
        refresh();
        return ok(`${formatUsd(BigInt(String(data.amount)))} is back in your account.`, String(data.signature));
      } catch (err) {
        return failed(explain(err));
      }
    },
    [session, connection, pollar, sendWithWallet, refresh, explain],
  );

  const getTestDollars = useCallback(
    async (pool?: PoolView): Promise<ActionResult> => {
      if (!session?.address) return failed("Sign in first.");
      try {
        if (session.kind === "demo") {
          const amount = await demoFaucet();
          return ok(`${formatUsd(amount)} of test dollars added to your account.`);
        }
        const { res, data } = await postJson("/api/faucet", {
          address: session.address,
          sol: session.kind === "phantom",
          ...(pool ? { pool: pool.poolId.toString() } : {}),
        });
        if (!res.ok || !data.ok) return failed(String(data.error ?? "The faucet is not available right now."));
        refresh();
        const sol =
          Number(data.sol ?? 0) > 0
            ? " (plus a little SOL for network fees)"
            : data.solUnavailable === true
              ? ". The faucet can't add SOL for network fees right now: get free devnet SOL at faucet.solana.com"
              : "";
        return ok(`${formatUsd(BigInt(String(data.amount)))} of test dollars are on the way${sol}.`, String(data.signature));
      } catch (err) {
        return failed(humanizeError(err));
      }
    },
    [session, refresh],
  );

  /** Anyone can add to a circle's prize pot (`fund_prize`). Needs a wallet that signs, or the demo. */
  const fundPrize = useCallback(
    async (amount: bigint, pool: PoolView): Promise<ActionResult> => {
      if (!session?.address) return failed("Sign in first.");
      if (amount <= ZERO) return failed("Enter an amount like 5 or 2.50.");
      try {
        if (session.kind === "demo") {
          const sig = await demoFundPrize(pool.address, session.address, amount);
          return ok(`Added ${formatUsd(amount)} to the prize pot.`, sig);
        }
        if (session.kind !== "phantom" || !publicKey) {
          return failed("Adding to the prize pot needs a wallet that can sign, like Phantom. Google sign-in can save, but not sponsor.");
        }
        const held = await fetchTokenBalance(connection, publicKey, new PublicKey(pool.mint));
        if (held < amount) {
          return failed(
            held === ZERO
              ? "You don't have any test dollars yet. Tap “Get test dollars” first."
              : `You only have ${formatUsd(held)} in your account.`,
          );
        }
        const ix = await buildFundPrizeIx(getProgram(connection), { funder: publicKey, pool, amount });
        const sig = await sendWithWallet([ix]);
        refresh();
        return ok(`Added ${formatUsd(amount)} to the prize pot.`, sig);
      } catch (err) {
        return failed(explain(err));
      }
    },
    [session, publicKey, connection, sendWithWallet, refresh, explain],
  );

  /**
   * Creates a prize circle with the user's wallet: `initialize_pool` with a
   * random id (plus `fund_prize` when a starting prize is set, in the same
   * transaction). The relayer is the server's key from /api/config, so Google
   * savers can join; without one, the creator's own wallet relays.
   */
  const createCircle = useCallback(
    async (p: { name: string; intervalSecs: number; prize: bigint }): Promise<CreateCircleResult> => {
      if (!session?.address) return failed("Connect Phantom first.");
      const name = checkCircleName(p.name);
      if (!name.ok) return failed(name.error);
      if (!isValidInterval(p.intervalSecs)) return failed("Choose how often the draw happens.");
      if (p.prize < ZERO) return failed("The starting prize can't be negative.");
      try {
        if (session.kind === "demo") {
          const res = await demoCreateCircle({ creator: session.address, name: name.name, intervalSecs: p.intervalSecs, prize: p.prize });
          return { ...ok("Your circle is ready.", res.signature), poolId: res.poolId };
        }
        if (session.kind !== "phantom" || !publicKey) {
          return failed("Creating a circle needs a wallet that signs, like Phantom. Google sign-in can't sign this one.");
        }

        const [appConfig, featured] = await Promise.all([
          fetchAppConfig().catch(() => null),
          fetchPool(connection).catch(() => null),
        ]);
        // Never guess the relayer: it decides whether Google savers can ever join this circle.
        if (!appConfig) return failed(NO_CONFIG);
        // A server without a relayer key: the creator's own wallet relays (wallet savers only).
        const relayer = appConfig.relayer ? new PublicKey(appConfig.relayer) : publicKey;
        // The featured circle's mint, so the faucet and Google deposits work in the new circle too.
        const mint = new PublicKey(featured?.mint ?? appConfig.usdcMint ?? config.usdcMint);

        const [lamports, poolRent, vaultRent] = await Promise.all([
          connection.getBalance(publicKey, "confirmed"),
          connection.getMinimumBalanceForRentExemption(POOL_ACCOUNT_SPACE),
          connection.getMinimumBalanceForRentExemption(TOKEN_ACCOUNT_SPACE),
        ]);
        const needed = poolRent + vaultRent + 20_000;
        if (lamports < needed) {
          const sol = (n: number) => (n / LAMPORTS_PER_SOL).toFixed(3);
          return failed(
            `Creating a circle needs about ${sol(needed)} devnet SOL for its storage, and this wallet has ${sol(lamports)}. Tap “Get test dollars” (it adds a little devnet SOL when the faucet can), or get free devnet SOL at faucet.solana.com, then try again.`,
          );
        }
        if (p.prize > ZERO) {
          const held = await fetchTokenBalance(connection, publicKey, mint);
          if (held < p.prize) {
            return failed(
              held === ZERO
                ? "You don't have test dollars for a starting prize yet. Get some first, or leave the prize empty."
                : `You only have ${formatUsd(held)} for the starting prize.`,
            );
          }
        }

        // A random id nobody has used (SPEC: random ids, so nobody can claim yours first).
        let poolId = randomPoolId();
        for (let i = 0; i < 5 && (await connection.getAccountInfo(findPoolPda(PROGRAM_ID, poolId), "confirmed")); i++) {
          poolId = randomPoolId();
        }
        const address = findPoolPda(PROGRAM_ID, poolId);
        const program = getProgram(connection);
        const ixs = [
          await buildInitializePoolIx(program, {
            authority: publicKey,
            poolId,
            name: name.name,
            drawIntervalSecs: p.intervalSecs,
            relayer,
            mint,
          }),
        ];
        if (p.prize > ZERO) {
          ixs.push(
            await buildFundPrizeIx(program, {
              funder: publicKey,
              pool: { address: address.toBase58(), mint: mint.toBase58(), vault: findVaultAta(address, mint).toBase58() },
              amount: p.prize,
            }),
          );
        }
        const sig = await sendWithWallet(ixs);
        refresh();
        return { ...ok("Your circle is ready.", sig), poolId };
      } catch (err) {
        return failed(explain(err));
      }
    },
    [session, publicKey, connection, sendWithWallet, refresh, explain],
  );

  /**
   * Permissionless: start or finish the draw. The server crank runs it first.
   * If the server declines, the user's own Phantom signs instead, but only with
   * `wallet: true` (the default, for a click). Automatic runs pass false, so a
   * wallet never pops up unasked.
   */
  const runDraw = useCallback(
    async (pool: PoolView, opts: { wallet?: boolean } = {}): Promise<ActionResult> => {
      if (isMockMode) {
        try {
          const started = await demoStartDraw(pool.address);
          return started === "postponed"
            ? { ...ok(POSTPONED), step: "postponed" }
            : { ...ok("The draw has started. Watch the reveal!"), step: "start_draw" };
        } catch (err) {
          return failed(humanizeError(err));
        }
      }
      try {
        const { res, data } = await postJson(`/api/crank?pool=${pool.poolId}`, {});
        if (res.ok && data.ok) {
          const action = String(data.action) as DrawStep;
          const label =
            action === "start_draw"
              ? "The draw has started."
              : action === "postponed"
                ? POSTPONED
                : action === "draw"
                  ? "The winner has been drawn!"
                  : action === "rearm_draw"
                    ? "The draw was re-armed."
                    : String(data.message ?? "Nothing to do yet.");
          refresh();
          return {
            ok: action !== "none",
            message: label,
            signature: data.signature ? String(data.signature) : undefined,
            step: action,
          };
        }
        // Too many requests from this network: the page simply asks again later.
        if (data.code === "RATE_LIMITED") return { ...failed(String(data.error ?? "Too many requests.")), step: "none" };
        if (opts.wallet === false || session?.kind !== "phantom" || !publicKey) {
          return failed(String(data.error ?? "The draw couldn't run right now."));
        }

        const program = getProgram(connection);
        const slot = BigInt(await connection.getSlot("confirmed"));
        const step = nextCrankStep(pool, Math.floor(Date.now() / 1000), slot);
        if (!step) return failed("It's not time for the draw yet.");
        try {
          if (step === "start_draw") {
            const sig = await sendWithWallet([await buildStartDrawIx(program, { caller: publicKey, pool })]);
            refresh();
            const after = await fetchPool(connection, new PublicKey(pool.address)).catch(() => null);
            return after?.status === "open"
              ? { ...ok(POSTPONED, sig), step: "postponed" }
              : { ...ok("The draw has started.", sig), step: "start_draw" };
          }
          const sig = await sendWithWallet([await buildDrawIx(program, { caller: publicKey, pool })]);
          refresh();
          return { ...ok("The winner has been drawn!", sig), step: "draw" };
        } catch (err) {
          if (programErrorName(err) === "DrawExpired" && canRearm(pool, slot)) {
            const sig = await sendWithWallet([await buildRearmDrawIx(program, { caller: publicKey, pool })]);
            refresh();
            return { ...ok("The draw window passed, so it was re-armed.", sig), step: "rearm_draw" };
          }
          throw err;
        }
      } catch (err) {
        return failed(explain(err));
      }
    },
    [session, publicKey, connection, sendWithWallet, refresh, explain],
  );

  return { deposit, withdraw, getTestDollars, fundPrize, createCircle, runDraw, creditPayment, sweepDepositBox };
}

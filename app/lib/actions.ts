"use client";

import { useCallback, useSyncExternalStore } from "react";
import { useSWRConfig } from "swr";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import type { SubmitOutcome } from "@pollar/core";
import { isMockMode } from "./config";
import { MIN_DEPOSIT, VIA_CREDIT, VIA_WALLET } from "./constants";
import { humanizeError, pollarMessage, programErrorName } from "./errors";
import { formatUsd } from "./format";
import { demoDeposit, demoFaucet, demoStartDraw, demoWithdraw } from "./mock";
import {
  buildDepositIx,
  buildDrawIx,
  buildRearmDrawIx,
  buildStartDrawIx,
  buildWithdrawIx,
  canRearm,
  fetchTokenBalance,
  getProgram,
  nextCrankStep,
  type PoolView,
} from "./program";
import { useSession } from "./session";

export type ActionResult = { ok: boolean; message: string; signature?: string };

const ok = (message: string, signature?: string): ActionResult => ({ ok: true, message, signature });
const failed = (message: string): ActionResult => ({ ok: false, message });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- Pollar payments that were sent but not yet credited (kept so they can be retried) ----

export type PendingCredit = { signature: string; amount: string; at: number };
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

/** Pollar payments sent but not credited yet (survive reloads). */
export function usePendingCredits(address: string | null): PendingCredit[] {
  return useSyncExternalStore(subscribePending, () => pendingSnapshot(address), () => NO_PENDING);
}

/** Errors after which sending to the pool PDA again is pointless but the fallback address may work. */
const NO_FALLBACK = new Set([
  "SDK_CONFIRMATION_DECLINED",
  "SDK_CONFIRMATION_UNAVAILABLE",
  "TX_INSUFFICIENT_BALANCE",
  "TX_NO_TRUSTLINE",
  "SDK_WALLET_NOT_READY",
  "SDK_WALLET_REQUIRED",
  "SDK_CREDITS_INSUFFICIENT",
  "SDK_BILLING_OVERDUE",
  "RATE_LIMITED",
  "SDK_AUTH_TOKEN_EXPIRED",
  "SDK_AUTH_INVALID_TOKEN",
  "POLLAR_NOT_CONFIGURED",
]);

async function postJson(url: string, body: unknown, token?: string | null) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { res, data };
}

export function useSaverActions() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const { session, pollar } = useSession();
  const { mutate } = useSWRConfig();

  const refresh = useCallback(() => {
    void mutate(() => true);
  }, [mutate]);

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
    async (signature: string, amount: string): Promise<ActionResult> => {
      const address = session?.address;
      for (let attempt = 0; attempt < 5; attempt++) {
        const token = await pollar.getAccessToken();
        if (!token) return failed("Your session expired. Please sign in again.");
        const { res, data } = await postJson("/api/credit", { signature, amount }, token);
        if (res.ok && data.ok) {
          if (address) writePendingCredits(address, readPendingCredits(address).filter((p) => p.signature !== signature));
          refresh();
          return data.status === "already_credited"
            ? ok("This deposit is already in your savings.")
            : ok(`Added ${formatUsd(BigInt(String(data.amount)))} to your savings.`, String(data.signature));
        }
        if (data.retry === true && attempt < 4) {
          await sleep(3000);
          continue;
        }
        return failed(String(data.error ?? "We couldn't add your deposit yet. Your dollars are safe; try “Finish deposit”."));
      }
      return failed("We couldn't add your deposit yet. Your dollars are safe; try “Finish deposit”.");
    },
    [pollar, session?.address, refresh],
  );

  const deposit = useCallback(
    async (amount: bigint, pool: PoolView): Promise<ActionResult> => {
      if (!session?.address) return failed("Sign in first.");
      if (amount < MIN_DEPOSIT) return failed("The minimum deposit is $0.10.");
      if (pool.status === "drawing") return failed("A draw is happening right now. Deposits reopen in a minute.");
      try {
        if (session.kind === "demo") {
          const via = session.label.includes("Phantom") ? VIA_WALLET : VIA_CREDIT;
          const sig = await demoDeposit(session.address, amount, via);
          return ok(`Added ${formatUsd(amount)} to your savings.`, sig);
        }

        if (session.kind === "phantom") {
          const owner = new PublicKey(session.address);
          const held = await fetchTokenBalance(connection, owner, new PublicKey(pool.mint));
          if (held < amount) {
            return failed(
              held === BigInt(0)
                ? "You don't have any test dollars yet. Tap “Get test dollars” first."
                : `You only have ${formatUsd(held)} in your account.`,
            );
          }
          const ix = await buildDepositIx(getProgram(connection), { owner, pool, amount });
          const sig = await sendWithWallet([ix]);
          refresh();
          return ok(`Added ${formatUsd(amount)} to your savings.`, sig);
        }

        // Pollar: gasless USDC payment to the pool PDA (lands in its vault ATA), then credit.
        if (!pollar.verified) return failed("Your session is still loading. Try again in a moment.");
        let outcome: SubmitOutcome = await pollar.sendUsdc(pool.address, amount, pool.mint);
        if (outcome.status === "error" && !NO_FALLBACK.has(outcome.code ?? "")) {
          // Fallback (SPEC): Pollar may refuse an off-curve (PDA) destination. Send to the
          // server's deposit address instead; /api/credit forwards it into the vault.
          const info = (await fetch("/api/credit").then((r) => r.json()).catch(() => null)) as { fallbackAddress?: string } | null;
          if (info?.fallbackAddress) outcome = await pollar.sendUsdc(info.fallbackAddress, amount, pool.mint);
        }
        if (outcome.status === "error") return failed(pollarMessage(outcome.code, outcome.message ?? outcome.details));
        if (outcome.status === "cosign_pending") return failed("Approve the payment in the Pollar window, then try again.");
        writePendingCredits(session.address, [
          ...readPendingCredits(session.address),
          { signature: outcome.hash, amount: amount.toString(), at: Date.now() },
        ]);
        return creditPayment(outcome.hash, amount.toString());
      } catch (err) {
        return failed(humanizeError(err));
      }
    },
    [session, connection, pollar, sendWithWallet, creditPayment, refresh],
  );

  const withdraw = useCallback(
    async (amount: bigint | "all", pool: PoolView): Promise<ActionResult> => {
      if (!session?.address) return failed("Sign in first.");
      if (pool.status === "drawing") return failed("A draw is happening right now. Withdrawals reopen in a minute.");
      const saver = pool.savers.find((s) => s.owner === session.address);
      const value = amount === "all" ? (saver?.balance ?? BigInt(0)) : amount;
      if (value <= BigInt(0)) return failed("There is nothing to withdraw yet.");
      try {
        if (session.kind === "demo") {
          const res = await demoWithdraw(session.address, amount);
          return ok(`${formatUsd(res.amount)} is back in your account.`, res.signature);
        }
        if (session.kind === "phantom") {
          const owner = new PublicKey(session.address);
          const ix = await buildWithdrawIx(getProgram(connection), { signer: owner, owner, pool, amount: value });
          const sig = await sendWithWallet([ix]);
          refresh();
          return ok(`${formatUsd(value)} is back in your account.`, sig);
        }
        const token = await pollar.getAccessToken();
        if (!token) return failed("Your session expired. Please sign in again.");
        const { res, data } = await postJson("/api/withdraw", { amount: amount === "all" ? "all" : value.toString() }, token);
        if (!res.ok || !data.ok) return failed(String(data.error ?? "The withdrawal didn't go through."));
        refresh();
        return ok(`${formatUsd(BigInt(String(data.amount)))} is back in your account.`, String(data.signature));
      } catch (err) {
        return failed(humanizeError(err));
      }
    },
    [session, connection, pollar, sendWithWallet, refresh],
  );

  const getTestDollars = useCallback(async (): Promise<ActionResult> => {
    if (!session?.address) return failed("Sign in first.");
    try {
      if (session.kind === "demo") {
        const amount = await demoFaucet();
        return ok(`${formatUsd(amount)} of test dollars added to your account.`);
      }
      const { res, data } = await postJson("/api/faucet", { address: session.address, sol: session.kind === "phantom" });
      if (!res.ok || !data.ok) return failed(String(data.error ?? "The faucet is not available right now."));
      refresh();
      const sol = Number(data.sol ?? 0) > 0 ? " (plus a little SOL for network fees)" : "";
      return ok(`${formatUsd(BigInt(String(data.amount)))} of test dollars are on the way${sol}.`, String(data.signature));
    } catch (err) {
      return failed(humanizeError(err));
    }
  }, [session, refresh]);

  /** Permissionless: start or finish the draw. Server crank first, then the user's own Phantom. */
  const runDraw = useCallback(
    async (pool: PoolView): Promise<ActionResult> => {
      if (isMockMode) {
        await demoStartDraw();
        return ok("The draw has started. Watch the reveal!");
      }
      try {
        const { res, data } = await postJson("/api/crank", {});
        if (res.ok && data.ok) {
          const action = String(data.action);
          const label =
            action === "start_draw" ? "The draw has started." : action === "draw" ? "The winner has been drawn!" : action === "rearm_draw" ? "The draw was re-armed." : String(data.message ?? "Nothing to do yet.");
          refresh();
          return { ok: action !== "none", message: label, signature: data.signature ? String(data.signature) : undefined };
        }
        if (session?.kind !== "phantom" || !publicKey) return failed(String(data.error ?? "The draw couldn't run right now."));

        const program = getProgram(connection);
        const slot = BigInt(await connection.getSlot("confirmed"));
        const step = nextCrankStep(pool, Math.floor(Date.now() / 1000), slot);
        if (!step) return failed("It's not time for the draw yet.");
        try {
          const ix =
            step === "start_draw"
              ? await buildStartDrawIx(program, { caller: publicKey, pool })
              : await buildDrawIx(program, { caller: publicKey, pool });
          const sig = await sendWithWallet([ix]);
          refresh();
          return ok(step === "start_draw" ? "The draw has started." : "The winner has been drawn!", sig);
        } catch (err) {
          if (programErrorName(err) === "DrawExpired" && canRearm(pool, slot)) {
            const sig = await sendWithWallet([await buildRearmDrawIx(program, { caller: publicKey, pool })]);
            refresh();
            return ok("The draw window passed, so it was re-armed.", sig);
          }
          throw err;
        }
      } catch (err) {
        return failed(humanizeError(err));
      }
    },
    [session, publicKey, connection, sendWithWallet, refresh],
  );

  return { deposit, withdraw, getTestDollars, runDraw, creditPayment };
}

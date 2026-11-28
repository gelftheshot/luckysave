"use client";

/**
 * Fair Grants data and actions for the pages in app/grants/**: the draw (read
 * from devnet in the browser, or the demo store), the list (GET
 * /api/fair/list), the vault balance, which transaction paid each recipient,
 * and every action a visitor can take: post grants and fund them (Phantom),
 * apply (Google through POST /api/fair/enter; Phantom with the entry the
 * server builds and co-signs, POST /api/actions/apply), run the next step
 * (POST /api/fair/crank), and the organizer's remove and close.
 */
import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { LAMPORTS_PER_SOL, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { isMockMode } from "@/lib/config";
import { TOKEN_ACCOUNT_SPACE } from "@/lib/constants";
import { humanizeError, walletErrorMessage } from "@/lib/errors";
import {
  buildCloseFairDrawIx,
  buildCreateFairDrawIx,
  buildFundFairDrawIx,
  buildRemoveEntrantIx,
  entryProblem,
  entryTxProblem,
  FAIR_ACCOUNT_SPACE,
  FAIR_VIA_RELAYER,
  FAIR_VIA_SELF,
  fairCloseState,
  fairStage,
  fetchFairDraw,
  findFairDrawPda,
  randomDrawId,
  reasonHash,
  type FairDrawView,
} from "@/lib/fair";
import { closeText, crankDue, matchPayments, type CrankReply, type GrantSummary, type VaultTx } from "@/lib/fairView";
import { formatUsd } from "@/lib/format";
import { fetchAppConfig } from "@/lib/hooks";
import { demoBlockProducers } from "@/lib/mock";
import {
  demoFairApply,
  demoFairClose,
  demoFairCrank,
  demoFairCreate,
  demoFairDraw,
  demoFairFund,
  demoFairRemove,
  demoFairSummaries,
  demoFairVault,
} from "@/lib/mockFair";
import { ENV_USDC_MINT, fetchBlockProducers, fetchTokenAccountAmount, fetchTokenBalance, getProgram, type BlockProducers } from "@/lib/program";
import { useSession } from "@/lib/session";

const ZERO = BigInt(0);

export type FairActionResult = { ok: boolean; message: string; signature?: string; code?: string };
const ok = (message: string, signature?: string): FairActionResult => ({ ok: true, message, signature });
const failed = (message: string, code?: string): FairActionResult => ({ ok: false, message, code });

// ---------- reads ----------

/** How often to re-read a draw: fast while the page drives it, slower while people apply, rarely once it's done. */
function drawRefresh(d: FairDrawView | null | undefined): number {
  if (d === null) return 15_000; // not found: it may have just been created
  if (!d) return 0;
  const stage = fairStage(d, Math.floor(Date.now() / 1000));
  if (crankDue(stage)) return 1_500;
  return stage === "accepting" ? 8_000 : 60_000;
}

/** One grant draw by address; null when the address holds no grant draw. */
export function useFairDraw(address: string) {
  const { connection } = useConnection();
  return useSWR<FairDrawView | null>(
    isMockMode ? ["demo:fair", address] : ["fair", address, connection.rpcEndpoint],
    () => (isMockMode ? demoFairDraw(address) : fetchFairDraw(connection, new PublicKey(address))),
    { refreshInterval: drawRefresh, keepPreviousData: true },
  );
}

/** Every grant draw that uses the app's test dollars, open ones first. */
export function useGrantList() {
  return useSWR<GrantSummary[]>(
    isMockMode ? "demo:fair-list" : "fair-list",
    async () => {
      if (isMockMode) return demoFairSummaries();
      const res = await fetch("/api/fair/list");
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; draws?: GrantSummary[]; error?: string };
      if (!res.ok || !data.ok || !Array.isArray(data.draws)) throw new Error(data.error ?? "We couldn't load the grant draws.");
      return data.draws;
    },
    { refreshInterval: 20_000, keepPreviousData: true },
  );
}

/** USDC in the draw's grant vault (0 when it holds none yet). */
export function useFairVault(draw: Pick<FairDrawView, "address" | "vault" | "amountPerWinner" | "status"> | null | undefined) {
  const { connection } = useConnection();
  const active = draw && draw.amountPerWinner > ZERO;
  return useSWR<bigint>(
    !active ? null : isMockMode ? ["demo:fair-vault", draw.address] : ["fair-vault", draw.vault, connection.rpcEndpoint],
    () => (isMockMode ? demoFairVault(draw!.address) : fetchTokenAccountAmount(connection, new PublicKey(draw!.vault))),
    { refreshInterval: draw?.status === "open" ? 10_000 : 0 },
  );
}

/**
 * Recipient wallet -> the transaction that paid it, read from the grant
 * vault's own transactions since the pick (live mode only: demo payments have
 * no explorer page). Keyed by how many are paid, so it re-reads after each.
 */
export function usePaymentSignatures(draw: FairDrawView | null | undefined) {
  const { connection } = useConnection();
  const paidCount = draw?.paid.filter(Boolean).length ?? 0;
  return useSWR<Map<string, string>>(
    !draw || isMockMode || draw.amountPerWinner <= ZERO || paidCount === 0
      ? null
      : ["fair-payments", draw.address, paidCount, connection.rpcEndpoint],
    async () => {
      const vault = new PublicKey(draw!.vault);
      const sigs = await connection.getSignaturesForAddress(vault, { limit: 40 }, "confirmed");
      const since = draw!.revealedAt - 120;
      const recent = sigs.filter((s) => !s.err && (s.blockTime ?? since) >= since).slice(0, 8);
      const txs = await Promise.all(
        recent.map(async (s): Promise<VaultTx | null> => {
          const tx = await connection.getParsedTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
          return tx ? { signature: s.signature, err: tx.meta?.err, preTokenBalances: tx.meta?.preTokenBalances, postTokenBalances: tx.meta?.postTokenBalances } : null;
        }),
      );
      return matchPayments(draw!, txs.filter((t): t is VaultTx => t !== null));
    },
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
}

/** Who produced blocks A and B (best effort; null fields when the leader schedule is gone). */
export function useFairProducers(draw: Pick<FairDrawView, "address" | "hashSlotA" | "hashSlotB" | "revealedAt"> | null | undefined) {
  const { connection } = useConnection();
  const ready = draw && draw.revealedAt > 0;
  return useSWR<BlockProducers>(
    !ready
      ? null
      : isMockMode
        ? ["demo:fair-producers", draw.address, draw.hashSlotA.toString()]
        : ["fair-producers", draw.address, draw.hashSlotA.toString(), draw.hashSlotB.toString(), connection.rpcEndpoint],
    () => (isMockMode ? demoBlockProducers(draw!) : fetchBlockProducers(connection, draw!)),
    { revalidateOnFocus: false, revalidateIfStale: false, shouldRetryOnError: false },
  );
}

// ---------- actions ----------

async function postJson(url: string, body: unknown, token?: string | null) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { res, data };
}

const sol = (lamports: number) => (lamports / LAMPORTS_PER_SOL).toFixed(3);

/** Words for /api/fair/enter's refusals that need more than the server's own message. */
const ENTER_CODES: Record<string, string> = {
  EXTERNAL_WALLET: "You signed in with your own wallet, so apply from that wallet: sign out, then use Phantom.",
  FOREIGN_RELAYER: "This grant draw doesn't take Google sign-in through LuckySave. Apply with a Solana wallet such as Phantom instead.",
};

export function useFairActions() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction, signTransaction } = useWallet();
  const { session, pollar } = useSession();
  const { mutate } = useSWRConfig();

  const refresh = useCallback(() => {
    void mutate(() => true);
  }, [mutate]);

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

  /**
   * Sends a transaction the server already co-signed: the wallet only adds its
   * own signature (if it changed anything, the co-signature would no longer
   * fit, and nothing is sent), then the page sends it to devnet itself.
   */
  const sendCosigned = useCallback(
    async (tx: Transaction): Promise<string> => {
      if (!publicKey || !tx.recentBlockhash) throw new Error("Wallet not connected");
      const { lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
      let signature: string;
      if (signTransaction) {
        const signed = await signTransaction(tx);
        let raw: Buffer;
        try {
          raw = signed.serialize();
        } catch {
          throw new Error("Your wallet changed the application while signing, so the server's co-signature no longer fits. Please try again.");
        }
        signature = await connection.sendRawTransaction(raw, { preflightCommitment: "confirmed" });
      } else {
        signature = await sendTransaction(tx, connection, { preflightCommitment: "confirmed" });
      }
      const res = await connection.confirmTransaction({ signature, blockhash: tx.recentBlockhash, lastValidBlockHeight }, "confirmed");
      if (res.value.err) throw new Error(`Transaction failed: ${JSON.stringify(res.value.err)}`);
      return signature;
    },
    [connection, publicKey, sendTransaction, signTransaction],
  );

  /** Enough test dollars in the signer's own account? A message when not. */
  const lacksDollars = useCallback(
    async (owner: PublicKey, mint: PublicKey, amount: bigint): Promise<string | null> => {
      const held = await fetchTokenBalance(connection, owner, mint);
      if (held >= amount) return null;
      return held === ZERO
        ? "You don't have any test dollars yet. Tap “Get test dollars” first."
        : `You have ${formatUsd(held)} of test dollars, and this needs ${formatUsd(amount)}.`;
    },
    [connection],
  );

  /**
   * Posts a grant draw with the organizer's Phantom: create_fair_draw (plus
   * fund_fair_draw for `fund` > 0, in the same transaction). The relayer is
   * the server's key from /api/config: it co-signs every application (and
   * enters Google sign-ins), so without it nobody could apply.
   */
  const createGrants = useCallback(
    async (p: {
      name: string;
      criteria: string;
      amountPerWinner: bigint;
      winnersWanted: number;
      closesInSecs: number;
      fund: bigint;
    }): Promise<FairActionResult & { address?: string }> => {
      if (!session?.address) return failed("Connect Phantom first.");
      const closesAt = Math.floor(Date.now() / 1000) + p.closesInSecs;
      try {
        if (session.kind === "demo") {
          const res = await demoFairCreate({ ...p, organizer: session.address, closesAt });
          refresh();
          return { ...ok("Your grants are posted.", res.signature), address: res.address };
        }
        if (session.kind !== "phantom" || !publicKey) {
          return failed("Posting grants needs a wallet that signs, like Phantom. Google sign-in can apply, but it can't sign this.");
        }
        const appConfig = await fetchAppConfig().catch(() => null);
        if (!appConfig) return failed("We couldn't load this site's settings. Please try again in a moment.");
        // Never guess the relayer: it must co-sign every application, so it decides whether anyone can ever apply.
        if (!appConfig.relayer) {
          return failed("This site has no server key to co-sign applications right now, so nobody could apply to new grants. Please try again later.");
        }
        const relayer = new PublicKey(appConfig.relayer);
        const mint = ENV_USDC_MINT;

        const [lamports, drawRent, vaultRent] = await Promise.all([
          connection.getBalance(publicKey, "confirmed"),
          connection.getMinimumBalanceForRentExemption(FAIR_ACCOUNT_SPACE),
          connection.getMinimumBalanceForRentExemption(TOKEN_ACCOUNT_SPACE),
        ]);
        const needed = drawRent + vaultRent + 20_000;
        if (lamports < needed) {
          return failed(
            `Posting grants needs about ${sol(needed)} devnet SOL for the draw's storage, and this wallet has ${sol(lamports)}. Get devnet SOL at faucet.solana.com, then try again.`,
          );
        }
        if (p.fund > ZERO) {
          const short = await lacksDollars(publicKey, mint, p.fund);
          if (short) return failed(`${short} You can also post now and fund the grants later from their page.`);
        }

        // A random id nobody has used: a taken one would fail with "already in use".
        let drawId = randomDrawId();
        for (let i = 0; i < 5 && (await connection.getAccountInfo(findFairDrawPda(publicKey, drawId), "confirmed")); i++) {
          drawId = randomDrawId();
        }
        const program = getProgram(connection);
        const { ix, fairDraw, vault } = await buildCreateFairDrawIx(program, {
          organizer: publicKey,
          drawId,
          name: p.name,
          criteria: p.criteria,
          amountPerWinner: p.amountPerWinner,
          winnersWanted: p.winnersWanted,
          closesAt,
          relayer,
          mint,
        });
        const ixs = [ix];
        if (p.fund > ZERO) {
          const draw = { address: fairDraw.toBase58(), mint: mint.toBase58(), vault: vault.toBase58() };
          ixs.push(await buildFundFairDrawIx(program, { funder: publicKey, draw, amount: p.fund }));
        }
        const signature = await sendWithWallet(ixs);
        refresh();
        return { ...ok("Your grants are posted.", signature), address: fairDraw.toBase58() };
      } catch (err) {
        return failed(explain(err));
      }
    },
    [session, publicKey, connection, sendWithWallet, refresh, explain, lacksDollars],
  );

  /** fund_fair_draw from the signer's own test dollars. Anyone can add before the deadline (the program allows it until the lock). */
  const fundGrants = useCallback(
    async (draw: FairDrawView, amount: bigint): Promise<FairActionResult> => {
      if (!session?.address) return failed("Connect Phantom first.");
      if (amount <= ZERO) return failed("Enter an amount like 50 or 2.50.");
      try {
        if (session.kind === "demo") {
          const sig = await demoFairFund(draw.address, amount);
          refresh();
          return ok(`Added ${formatUsd(amount)} to the grant vault.`, sig);
        }
        if (session.kind !== "phantom" || !publicKey) {
          return failed("Funding grants needs a wallet that signs, like Phantom. Google sign-in can apply, but not fund.");
        }
        const short = await lacksDollars(publicKey, new PublicKey(draw.mint), amount);
        if (short) return failed(short);
        const ix = await buildFundFairDrawIx(getProgram(connection), { funder: publicKey, draw, amount });
        const sig = await sendWithWallet([ix]);
        refresh();
        return ok(`Added ${formatUsd(amount)} to the grant vault.`, sig);
      } catch (err) {
        return failed(explain(err));
      }
    },
    [session, publicKey, connection, sendWithWallet, refresh, explain, lacksDollars],
  );

  /** Google sign-in: the server's relayer enters the signed-in user's own address (POST /api/fair/enter). */
  const applyWithGoogle = useCallback(
    async (draw: FairDrawView): Promise<FairActionResult> => {
      if (!session?.address) return failed("Sign in with Google first.");
      try {
        if (session.kind === "demo") {
          const sig = await demoFairApply(draw.address, session.address, FAIR_VIA_RELAYER);
          refresh();
          return ok("You're on the applicant list.", sig);
        }
        const token = await pollar.getAccessToken();
        if (!token) return failed("Your session expired. Please sign in again.");
        const { res, data } = await postJson("/api/fair/enter", { draw: draw.address }, token);
        if (res.ok && data.ok) {
          refresh();
          return ok("You're on the applicant list.", String(data.signature));
        }
        const code = typeof data.code === "string" ? data.code : undefined;
        if (code === "AlreadyEntered") {
          refresh();
          return ok("You've already applied. You're on the applicant list.");
        }
        return failed((code && ENTER_CODES[code]) ?? String(data.error ?? "We couldn't send your application. Please try again."), code);
      } catch (err) {
        return failed(humanizeError(err));
      }
    },
    [session, pollar, refresh],
  );

  /**
   * Phantom: the server builds this wallet's entry and co-signs it as the
   * draw's relayer, after its rate limits (POST /api/actions/apply, the apply
   * blink's own endpoint). The page checks it is exactly this wallet's
   * application (entryTxProblem); the wallet signs it and pays the tiny
   * network fee.
   */
  const applyWithWallet = useCallback(
    async (draw: FairDrawView): Promise<FairActionResult> => {
      if (!session?.address) return failed("Connect Phantom first.");
      try {
        if (session.kind === "demo") {
          const sig = await demoFairApply(draw.address, session.address, FAIR_VIA_SELF);
          refresh();
          return ok("You're on the applicant list.", sig);
        }
        if (session.kind !== "phantom" || !publicKey) return failed("Connect Phantom first.");
        const problem = entryProblem(draw, publicKey.toBase58(), Math.floor(Date.now() / 1000));
        if (problem) return problem.code === "AlreadyEntered" ? ok(problem.message) : failed(problem.message, problem.code);
        const { res, data } = await postJson(`/api/actions/apply?draw=${encodeURIComponent(draw.address)}`, { account: publicKey.toBase58() });
        const encoded = typeof data.transaction === "string" ? data.transaction : null;
        if (!res.ok || !encoded) {
          return failed(typeof data.message === "string" ? data.message : "We couldn't prepare your application. Please try again.");
        }
        const tx = Transaction.from(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)));
        const wrong = entryTxProblem(tx, { draw, entrant: publicKey });
        if (wrong) return failed(`The server sent a transaction that isn't your application (${wrong}), so nothing was signed.`);
        const sig = await sendCosigned(tx);
        refresh();
        return ok("You're on the applicant list.", sig);
      } catch (err) {
        return failed(explain(err));
      }
    },
    [session, publicKey, sendCosigned, refresh, explain],
  );

  /** One step of the permissionless crank (lock, pick or pay), through the server or the demo store. */
  const crank = useCallback(
    async (draw: Pick<FairDrawView, "address">): Promise<CrankReply> => {
      try {
        const reply = isMockMode
          ? await demoFairCrank(draw.address)
          : ((await postJson(`/api/fair/crank?draw=${encodeURIComponent(draw.address)}`, {})).data as CrankReply);
        if (reply.ok && reply.action && reply.action !== "none") refresh();
        return reply;
      } catch (err) {
        return { ok: false, error: humanizeError(err) };
      }
    },
    [refresh],
  );

  /** Organizer only, until the deadline: remove_entrant with the hash of the published reason. */
  const removeApplicant = useCallback(
    async (draw: FairDrawView, wallet: string, reason: string): Promise<FairActionResult> => {
      if (!session?.address) return failed("Connect Phantom first.");
      if (reason.trim() === "") return failed("Write the reason first: it is published with the removal.");
      if (draw.status !== "open" || Math.floor(Date.now() / 1000) >= draw.closesAt) {
        return failed("Applicants can be removed only until the deadline. From then on, the list can't change.");
      }
      try {
        if (session.kind === "demo") {
          const sig = await demoFairRemove(draw.address, wallet);
          refresh();
          return ok("Removed. The removal and its reason's fingerprint are public.", sig);
        }
        if (session.kind !== "phantom" || !publicKey) return failed("Connect the organizer's Phantom wallet first.");
        const ix = await buildRemoveEntrantIx(getProgram(connection), {
          organizer: publicKey,
          draw,
          entrant: new PublicKey(wallet),
          reasonHash: reasonHash(reason.trim()),
        });
        const sig = await sendWithWallet([ix]);
        refresh();
        return ok("Removed. The removal and its reason's fingerprint are public.", sig);
      } catch (err) {
        return failed(explain(err));
      }
    },
    [session, publicKey, connection, sendWithWallet, refresh, explain],
  );

  /** Organizer only: close_fair_draw, which returns whatever is left in the vault (see fairCloseState for when). */
  const closeGrants = useCallback(
    async (draw: FairDrawView): Promise<FairActionResult> => {
      if (!session?.address) return failed("Connect Phantom first.");
      const close = fairCloseState(draw, Math.floor(Date.now() / 1000));
      if (!close.allowed) return failed(closeText(close));
      try {
        if (session.kind === "demo") {
          const sig = await demoFairClose(draw.address);
          refresh();
          return ok("The draw is closed. Anything left in the vault went back to you.", sig);
        }
        if (session.kind !== "phantom" || !publicKey) return failed("Connect the organizer's Phantom wallet first.");
        const ix = await buildCloseFairDrawIx(getProgram(connection), { organizer: publicKey, draw });
        const sig = await sendWithWallet([ix]);
        refresh();
        return ok("The draw is closed. Anything left in the vault went back to you.", sig);
      } catch (err) {
        return failed(explain(err));
      }
    },
    [session, publicKey, connection, sendWithWallet, refresh, explain],
  );

  return { createGrants, fundGrants, applyWithGoogle, applyWithWallet, crank, removeApplicant, closeGrants, refresh };
}

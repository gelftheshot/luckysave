import {
  Connection,
  Keypair,
  Transaction,
  type ParsedTransactionWithMeta,
  type TransactionInstruction,
} from "@solana/web3.js";
import { serverEnv } from "./env";

let connection: Connection | null = null;

export function serverConnection(): Connection {
  if (!connection) connection = new Connection(serverEnv.rpcUrl, { commitment: "confirmed" });
  return connection;
}

/** Signs with `signers` (the first one pays fees), sends, and waits for confirmation. */
export async function sendAndConfirm(conn: Connection, ixs: TransactionInstruction[], signers: Keypair[]): Promise<string> {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...ixs);
  tx.sign(...signers);
  const signature = await conn.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed" });
  const res = await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
  if (res.value.err) throw new Error(`Transaction ${signature} failed: ${JSON.stringify(res.value.err)}`);
  return signature;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Polls until the transaction is visible at `confirmed`, or returns null after `timeoutMs`. */
export async function waitForParsedTransaction(
  conn: Connection,
  signature: string,
  timeoutMs: number,
): Promise<ParsedTransactionWithMeta | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const tx = await conn.getParsedTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (tx) return tx;
    if (Date.now() + 1500 > deadline) return null;
    await sleep(1500);
  }
}

export type TokenDelta = { owner: string; delta: bigint; decimals: number };

/** Net change per token account of `mint` in a parsed transaction (post - pre). */
export function tokenDeltas(tx: ParsedTransactionWithMeta, mint: string): Map<string, TokenDelta> {
  const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
  const out = new Map<string, TokenDelta>();
  for (const b of tx.meta?.postTokenBalances ?? []) {
    if (b.mint !== mint) continue;
    out.set(keys[b.accountIndex], {
      owner: b.owner ?? "",
      delta: BigInt(b.uiTokenAmount.amount),
      decimals: b.uiTokenAmount.decimals,
    });
  }
  for (const b of tx.meta?.preTokenBalances ?? []) {
    if (b.mint !== mint) continue;
    const key = keys[b.accountIndex];
    const cur = out.get(key) ?? { owner: b.owner ?? "", delta: BigInt(0), decimals: b.uiTokenAmount.decimals };
    cur.delta -= BigInt(b.uiTokenAmount.amount);
    out.set(key, cur);
  }
  return out;
}

import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  Connection,
  Keypair,
  PublicKey,
  type ConfirmedSignatureInfo,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";
import { depositBoxFor, fetchActivity, fetchSaverActivity, getTransactionsGently, IDL, matchTransactions, PROGRAM_ID } from "./program";

// No network access: every RPC method used below is stubbed.

const PID = PROGRAM_ID.toBase58();
const POOL = Keypair.generate().publicKey;
const MINT = Keypair.generate().publicKey;
const saver = Keypair.generate().publicKey;

const u64 = (n: number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};

function eventLine(name: string, ...parts: Buffer[]): string {
  const disc = (IDL.events ?? []).find((e) => e.name === name)?.discriminator;
  if (!disc) throw new Error(`no event ${name} in the IDL`);
  return `Program data: ${Buffer.concat([Buffer.from(disc), ...parts]).toString("base64")}`;
}

const deposited = (amount: number) => eventLine("Deposited", saver.toBuffer(), u64(amount), Buffer.from([0]));
const withdrawn = (amount: number) => eventLine("Withdrawn", saver.toBuffer(), u64(amount), saver.toBuffer());

/** A confirmed transaction of this program that touches the circle and emits `line`. */
function tx(signature: string, blockTime: number, line: string): VersionedTransactionResponse {
  return {
    slot: blockTime,
    blockTime,
    transaction: { signatures: [signature], message: { staticAccountKeys: [saver, POOL, PROGRAM_ID] } },
    meta: {
      err: null,
      loadedAddresses: { writable: [], readonly: [] },
      logMessages: [`Program ${PID} invoke [1]`, line, `Program ${PID} success`],
    },
  } as unknown as VersionedTransactionResponse;
}

const sigInfo = (signature: string, slot: number): ConfirmedSignatureInfo => ({
  signature,
  slot,
  err: null,
  memo: null,
  blockTime: slot,
});

// Newest first, as getSignaturesForAddress returns them.
const NEWEST = tx("sig-new", 300, withdrawn(2_000_000));
const MIDDLE = tx("sig-mid", 200, deposited(5_000_000));
const OLDEST = tx("sig-old", 100, deposited(1_000_000));
const SIGNATURES = [sigInfo("sig-new", 300), sigInfo("sig-mid", 200), sigInfo("sig-old", 100)];
// The public devnet RPC can answer a batch in any order.
const SHUFFLED = [OLDEST, NEWEST, MIDDLE];

function stubConnection(signatures: (address: PublicKey) => ConfirmedSignatureInfo[]) {
  const connection = new Connection("http://127.0.0.1:8899");
  vi.spyOn(connection, "getSignaturesForAddress").mockImplementation(async (address) => signatures(address));
  vi.spyOn(connection, "getTransactions").mockResolvedValue(SHUFFLED);
  // The loaders fetch one transaction at a time (the public RPC refuses batches with 429).
  vi.spyOn(connection, "getTransaction").mockImplementation(
    async (signature: string) => SHUFFLED.find((t) => t.transaction.signatures[0] === signature) ?? null,
  );
  return connection;
}

describe("getTransactionsGently", () => {
  it("keeps the input order, retries a rate-limited request, and leaves a lost one as null", async () => {
    const connection = new Connection("http://127.0.0.1:8899");
    const calls: Record<string, number> = {};
    vi.spyOn(connection, "getTransaction").mockImplementation(async (signature: string) => {
      calls[signature] = (calls[signature] ?? 0) + 1;
      if (signature === "sig-mid" && calls[signature] === 1) throw new Error("429 Too Many Requests");
      if (signature === "sig-lost") throw new Error("429 Too Many Requests");
      return SHUFFLED.find((t) => t.transaction.signatures[0] === signature) ?? null;
    });
    const txs = await getTransactionsGently(connection, ["sig-new", "sig-mid", "sig-lost", "sig-old"], 2, 1);
    expect(txs.map((t) => t?.blockTime ?? null)).toEqual([300, 200, null, 100]);
    expect(calls["sig-mid"]).toBe(2);
    expect(calls["sig-lost"]).toBe(2);
  });
});

describe("matchTransactions", () => {
  it("pairs each signature with its own transaction, whatever order the RPC answered in", () => {
    const pairs = matchTransactions(["sig-new", "sig-mid", "sig-old"], SHUFFLED);
    expect(pairs.map((p) => [p.signature, p.tx.blockTime])).toEqual([
      ["sig-new", 300],
      ["sig-mid", 200],
      ["sig-old", 100],
    ]);
  });

  it("leaves out signatures the RPC did not return", () => {
    const pairs = matchTransactions(["sig-new", "sig-mid", "sig-old"], [null, MIDDLE]);
    expect(pairs.map((p) => p.signature)).toEqual(["sig-mid"]);
  });
});

describe("fetchActivity", () => {
  it("keeps every event with its own transaction's signature and time, newest first", async () => {
    const connection = stubConnection(() => SIGNATURES);
    const items = await fetchActivity(connection, 25, POOL);
    expect(items.map((i) => [i.signature, i.blockTime, i.kind, i.amount])).toEqual([
      ["sig-new", 300, "withdraw", BigInt(2_000_000)],
      ["sig-mid", 200, "deposit", BigInt(5_000_000)],
      ["sig-old", 100, "deposit", BigInt(1_000_000)],
    ]);
  });
});

describe("fetchSaverActivity", () => {
  it("keeps every deposit and withdrawal with its own transaction's signature and time", async () => {
    const pool = { address: POOL.toBase58(), mint: MINT.toBase58() };
    const wallet = getAssociatedTokenAddressSync(MINT, saver, true);
    const box = depositBoxFor(pool, saver).tokenAccount;
    // The wallet saw the newest and oldest transactions, the deposit box the middle one.
    const connection = stubConnection((address) =>
      address.equals(wallet) ? [SIGNATURES[0], SIGNATURES[2]] : address.equals(box) ? [SIGNATURES[1]] : [],
    );
    const items = await fetchSaverActivity(connection, pool, saver);
    expect(items.map((i) => [i.signature, i.blockTime, i.kind])).toEqual([
      ["sig-new", 300, "withdraw"],
      ["sig-mid", 200, "deposit"],
      ["sig-old", 100, "deposit"],
    ]);
  });
});

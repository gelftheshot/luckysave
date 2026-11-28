import { Connection, Keypair, PACKET_DATA_SIZE, PublicKey, Transaction } from "@solana/web3.js";
import { dequal } from "dequal/lite";
import { describe, expect, it } from "vitest";
import { findVaultAta } from "./pda";
import { buildFundPrizeIx, getProgram, POOL_ADDRESS, type ActivityItem } from "./program";
import {
  buildSponsorMemoIx,
  capitalize,
  checkSponsorName,
  fetchSponsorNames,
  groupSponsors,
  MAX_SPONSOR_NAME_CHARS,
  MEMO_PROGRAM_ID,
  memosFromRpcField,
  parseSponsorMemo,
  sponsorHistory,
  sponsorLabel,
  sponsorMemo,
  sponsorNameOf,
  sponsorNamesFromSignatures,
  type Sponsorship,
} from "./sponsor";

const rpcMemo = (...memos: string[]) => memos.map((m) => `[${new TextEncoder().encode(m).length}] ${m}`).join("; ");

describe("sponsor names", () => {
  it("are optional, cleaned like circle names, and at most 32 characters", () => {
    expect(checkSponsorName("")).toEqual({ ok: true, name: null });
    expect(checkSponsorName("   ")).toEqual({ ok: true, name: null });
    expect(checkSponsorName("  Acme   Coffee ")).toEqual({ ok: true, name: "Acme Coffee" });
    // Invisible and direction-changing characters can't make one name look like another.
    expect(checkSponsorName("Acme‮effoC")).toEqual({ ok: true, name: "Acme effoC" });
    expect(checkSponsorName("a".repeat(MAX_SPONSOR_NAME_CHARS))).toEqual({ ok: true, name: "a".repeat(32) });
    expect(checkSponsorName("a".repeat(MAX_SPONSOR_NAME_CHARS + 1)).ok).toBe(false);
    // Characters, not UTF-16 units or bytes: 32 emoji are fine.
    expect(checkSponsorName("🎉".repeat(32)).ok).toBe(true);
    expect(checkSponsorName("🎉".repeat(33)).ok).toBe(false);
  });
});

describe("sponsor memos", () => {
  it("builds an SPL Memo instruction signed by the funder", () => {
    const funder = Keypair.generate().publicKey;
    const ix = buildSponsorMemoIx("  Acme Coffee ", funder);
    expect(ix.programId.equals(MEMO_PROGRAM_ID)).toBe(true);
    expect(MEMO_PROGRAM_ID.toBase58()).toBe("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
    expect(new TextDecoder().decode(ix.data)).toBe("LuckySave sponsor: Acme Coffee");
    expect(ix.keys).toEqual([{ pubkey: funder, isSigner: true, isWritable: false }]);
    expect(buildSponsorMemoIx("Acme").keys).toEqual([]);
    expect(() => buildSponsorMemoIx("")).toThrow(/needs a name/);
    expect(() => buildSponsorMemoIx("x".repeat(33))).toThrow(/32 characters/);
  });

  it("reads the name back, and only from LuckySave sponsor memos", () => {
    expect(parseSponsorMemo(sponsorMemo("Acme Coffee"))).toBe("Acme Coffee");
    expect(parseSponsorMemo(sponsorMemo("Café ☕ Club"))).toBe("Café ☕ Club");
    expect(parseSponsorMemo("LuckySave sponsor:   ")).toBeNull();
    expect(parseSponsorMemo("Game=2 Room=2 Round=168570")).toBeNull();
    expect(parseSponsorMemo("luckysave sponsor: Acme")).toBeNull();
    // Anyone can write a memo: names are cleaned, and an overlong one is cut.
    expect(parseSponsorMemo("LuckySave sponsor: Ac​me\n")).toBe("Ac me");
    const long = parseSponsorMemo(`LuckySave sponsor: ${"b".repeat(40)}`);
    expect(long).toBe(`${"b".repeat(32)}…`);
  });

  it("splits the RPC's memo field by byte length", () => {
    expect(memosFromRpcField(null)).toEqual([]);
    expect(memosFromRpcField("")).toEqual([]);
    expect(memosFromRpcField("[30] LuckySave sponsor: Acme Coffee")).toEqual(["LuckySave sponsor: Acme Coffee"]);
    // Several memos, one containing the "; " separator, and multi-byte characters.
    const memos = ["hello; world", "LuckySave sponsor: Café", "[3] x"];
    expect(memosFromRpcField(rpcMemo(...memos))).toEqual(memos);
    // Garbage ends the list instead of guessing.
    expect(memosFromRpcField("no brackets")).toEqual([]);
    expect(memosFromRpcField("[99] too short")).toEqual([]);
    expect(memosFromRpcField(`${rpcMemo("ok")}, junk`)).toEqual(["ok"]);
  });

  it("maps signatures to sponsor names, skipping failed transactions and other memos", () => {
    const names = sponsorNamesFromSignatures([
      { signature: "a", memo: rpcMemo("order 42", sponsorMemo("Acme")) },
      { signature: "b", memo: rpcMemo(sponsorMemo("Failed Co")), err: { InstructionError: [0, "Custom"] } },
      { signature: "c", memo: null },
      { signature: "d", memo: rpcMemo("just a note") },
    ]);
    expect(names).toEqual({ a: "Acme" });
  });

  it("returns names that SWR can tell apart, so a new sponsor shows up without a reload", () => {
    // SWR compares fetched data with dequal, which sees any two Maps as equal: a Map would never refresh.
    expect(dequal(new Map(), new Map([["a", "Acme"]]))).toBe(true);
    const before = sponsorNamesFromSignatures([]);
    const after = sponsorNamesFromSignatures([{ signature: "a", memo: rpcMemo(sponsorMemo("Acme")) }]);
    expect(dequal(before, after)).toBe(false);
  });

  it("reads the names of a circle's recent transactions in one call", async () => {
    const calls: unknown[] = [];
    const fake = {
      getSignaturesForAddress: async (...args: unknown[]) => {
        calls.push(args);
        return [{ signature: "s1", slot: 1, err: null, memo: rpcMemo(sponsorMemo("Acme")) }];
      },
    } as unknown as Connection;
    const names = await fetchSponsorNames(fake, POOL_ADDRESS);
    expect(names).toEqual({ s1: "Acme" });
    expect(calls).toEqual([[POOL_ADDRESS, { limit: 50 }, "confirmed"]]);
  });

  it("fits in one transaction with fund_prize, even with the longest name", async () => {
    const funder = Keypair.generate().publicKey;
    const mint = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
    const program = getProgram(new Connection("http://127.0.0.1:8899"));
    const pool = { address: POOL_ADDRESS.toBase58(), mint: mint.toBase58(), vault: findVaultAta(POOL_ADDRESS, mint).toBase58() };
    const tx = new Transaction({ feePayer: funder, blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1 }).add(
      await buildFundPrizeIx(program, { funder, pool, amount: BigInt(5_000_000) }),
      buildSponsorMemoIx("🎉".repeat(MAX_SPONSOR_NAME_CHARS), funder),
    );
    const bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
    expect(bytes.length).toBeLessThanOrEqual(PACKET_DATA_SIZE);
    // The funder is the only signer: one wallet approval.
    expect(tx.compileMessage().header.numRequiredSignatures).toBe(1);
  });
});

describe("sponsorship history", () => {
  const creator = Keypair.generate().publicKey.toBase58();
  const app = Keypair.generate().publicKey.toBase58();
  const acme = Keypair.generate().publicKey.toBase58();
  let n = 0;
  const item = (signature: string, kind: ActivityItem["kind"], extra: Partial<ActivityItem> = {}): ActivityItem => ({
    id: `${signature}:${n++}`,
    signature,
    blockTime: 1_000,
    kind,
    ...extra,
  });

  // Newest transaction first, as fetchActivity returns it.
  const activity: ActivityItem[] = [
    item("t6", "prize_funded", { owner: app, amount: BigInt(1_000_000) }),
    item("t6", "draw_started", { round: 3 }),
    item("t5", "draw_completed", { round: 2, winner: acme, prize: BigInt(11_000_000) }),
    item("t4", "prize_funded", { owner: acme, amount: BigInt(5_000_000) }),
    item("t3", "deposit", { owner: acme, amount: BigInt(2_000_000) }),
    // Funded and drawn in one transaction: the gift went into that draw's pot.
    item("t2", "prize_funded", { owner: creator, amount: BigInt(1_000_000) }),
    item("t2", "draw_completed", { round: 1, winner: acme, prize: BigInt(1_000_000) }),
    item("t1", "prize_funded", { owner: creator, amount: BigInt(5_000_000) }),
  ];
  const names = { t4: "Acme Coffee" };

  it("tells the current prize's sponsors from the ones of past draws", () => {
    const history = sponsorHistory(activity, names);
    expect(history.current.map((g) => [g.signature, g.amount, g.round])).toEqual([["t6", BigInt(1_000_000), null]]);
    expect(history.recent.map((g) => [g.signature, g.name, g.round])).toEqual([
      ["t6", null, null],
      ["t4", "Acme Coffee", 2],
      ["t2", null, 1],
      ["t1", null, 1],
    ]);
    expect(sponsorHistory([], names)).toEqual({ current: [], recent: [] });
    // A name only belongs to its own transaction, whatever the signature looks like.
    expect(sponsorNameOf(names, "constructor")).toBeNull();
    expect(sponsorNameOf(names, "t4")).toBe("Acme Coffee");
  });

  it("names sponsors: the memo first, then the app's sponsor and the circle's creator", () => {
    const ctx = { appSponsor: app, creator };
    expect(sponsorLabel({ name: "Acme Coffee", funder: app }, ctx)).toEqual({ kind: "named", label: "Acme Coffee" });
    expect(sponsorLabel({ name: null, funder: app }, ctx)).toEqual({ kind: "app", label: "LuckySave's devnet sponsor" });
    expect(sponsorLabel({ name: null, funder: creator }, ctx)).toEqual({ kind: "creator", label: "the circle's creator" });
    expect(sponsorLabel({ name: null, funder: acme }, ctx)).toEqual({ kind: "anonymous", label: "an anonymous sponsor" });
    expect(sponsorLabel({ name: null, funder: app })).toEqual({ kind: "anonymous", label: "an anonymous sponsor" });
    expect(capitalize("the circle's creator")).toBe("The circle's creator");
  });

  it("adds up each sponsor's gifts, named sponsors first, without merging look-alike names", () => {
    const gift = (funder: string, amount: number, name: string | null = null): Sponsorship => ({
      id: `${funder}${amount}`,
      signature: "s",
      blockTime: null,
      funder,
      amount: BigInt(amount),
      name,
      round: null,
    });
    const impostor = Keypair.generate().publicKey.toBase58();
    const groups = groupSponsors(
      [gift(app, 10), gift(acme, 2, "Acme"), gift(app, 1), gift(impostor, 3, "Acme"), gift(acme, 4, "Acme"), gift(creator, 20)],
      { appSponsor: app, creator },
    );
    expect(groups.map((g) => [g.label, g.funder, g.amount, g.count])).toEqual([
      ["Acme", acme, BigInt(6), 2],
      ["Acme", impostor, BigInt(3), 1],
      ["the circle's creator", creator, BigInt(20), 1],
      ["LuckySave's devnet sponsor", app, BigInt(11), 2],
    ]);
  });
});

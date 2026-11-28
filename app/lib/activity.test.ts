import { BN, EventParser } from "@anchor-lang/core";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";
import {
  buildFeed,
  createsCircle,
  describeFeedItem,
  eventFields,
  eventsFromLogs,
  feedDrawPath,
  feedFromJson,
  fetchActivityFeed,
  isRateLimited,
  MAX_TX_PER_REFRESH,
  showsInFeed,
  SIGNATURE_WINDOW,
  TX_BATCH_SIZE,
  type CachedTx,
  type CircleRef,
  type FeedItem,
  type FeedKind,
  type FeedScope,
} from "./activity";
import { getProgram, IDL, PROGRAM_ID } from "./program";
import { sponsorMemo } from "./sponsor";

// No network access: the connection only builds the coder.
const program = getProgram(new Connection("http://127.0.0.1:8899"));
const parser = new EventParser(PROGRAM_ID, program.coder);
const PID = PROGRAM_ID.toBase58();

// ---------- log fixtures, encoded like the program's emit!() ----------

const u64 = (n: number | string) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const bytes32 = (fill: number) => Buffer.alloc(32, fill);

function eventLine(name: string, ...parts: Buffer[]): string {
  const disc = (IDL.events ?? []).find((e) => e.name === name)?.discriminator;
  if (!disc) throw new Error(`no event ${name} in the IDL`);
  return `Program data: ${Buffer.concat([Buffer.from(disc), ...parts]).toString("base64")}`;
}

/** A transaction's logs: this program runs `instruction` and emits `lines`. */
function programLogs(instruction: string, ...lines: string[]): string[] {
  return [
    `Program ${PID} invoke [1]`,
    `Program log: Instruction: ${instruction}`,
    ...lines,
    `Program ${PID} consumed 12395 of 200000 compute units`,
    `Program ${PID} success`,
  ];
}

const saver = Keypair.generate().publicKey;
const winner = Keypair.generate().publicKey;

const deposited = (amount: number, via: number) =>
  eventLine("Deposited", saver.toBuffer(), u64(amount), Buffer.from([via]));
const withdrawn = (amount: number) => eventLine("Withdrawn", saver.toBuffer(), u64(amount), saver.toBuffer());
const prizeFunded = (funder: PublicKey, amount: number) => eventLine("PrizeFunded", funder.toBuffer(), u64(amount));
const drawStarted = (roundNext: number) => eventLine("DrawStarted", u32(roundNext), u64(527_000_000), u64(3_000_000));
const drawCompleted = (round: number, prize: number) =>
  eventLine("DrawCompleted", u32(round), winner.toBuffer(), u64(prize), u64(2), u64(101), bytes32(1), u64(109), bytes32(2));

/** A real devnet transaction: initialize_pool ("LuckySave Global") then fund_prize ($5) in one transaction. */
const CREATE_AND_FUND_LOGS = [
  `Program ${PID} invoke [1]`,
  "Program log: Instruction: InitializePool",
  "Program 11111111111111111111111111111111 invoke [2]",
  "Program 11111111111111111111111111111111 success",
  "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL invoke [2]",
  "Program log: Create",
  "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL success",
  'Program log: LuckySave circle 14404972323098870850 "LuckySave Global" initialized; first draw at 1795863532',
  `Program ${PID} consumed 40916 of 400000 compute units`,
  `Program ${PID} success`,
  `Program ${PID} invoke [1]`,
  "Program log: Instruction: FundPrize",
  "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
  "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
  "Program data: eZsYM2AdXJnwcdCeujAeniVR/MuytVPFG32drlLeukHcAhI0CpM2I0BLTAAAAAAA",
  `Program ${PID} consumed 12395 of 359084 compute units`,
  `Program ${PID} success`,
];

const FEATURED: CircleRef = { address: Keypair.generate().publicKey.toBase58(), poolId: "14404972323098870850", name: "LuckySave Global" };
const BUILDERS: CircleRef = { address: Keypair.generate().publicKey.toBase58(), poolId: "77", name: "Dev3pack Builders" };
const CIRCLES = new Map([FEATURED, BUILDERS].map((c) => [c.address, c]));
/** The app's test-dollar mint, and a token anyone could mint for themselves. */
const APP_MINT = Keypair.generate().publicKey.toBase58();
const OTHER_MINT = Keypair.generate().publicKey.toBase58();
const SCOPE: FeedScope = { mint: APP_MINT, circles: CIRCLES };

describe("eventFields", () => {
  it("maps decoded events (BN and PublicKey values) to plain feed fields", () => {
    expect(eventFields("Deposited", { owner: saver, amount: new BN(2_000_000), via: 2 })).toEqual({
      kind: "deposit",
      amount: "2000000",
      wallet: saver.toBase58(),
      round: null,
      via: 2,
      count: null,
    });
    expect(eventFields("DrawStarted", { roundNext: 4, targetSlot: new BN(9), snapshotTotal: new BN(1) })).toMatchObject({
      kind: "draw_started",
      round: 4,
    });
    expect(eventFields("DrawCompleted", { round: 3, winner, prize: new BN("18446744073709551615") })).toMatchObject({
      kind: "draw_completed",
      round: 3,
      wallet: winner.toBase58(),
      amount: "18446744073709551615",
    });
    expect(eventFields("FairDrawCreated", { organizer: saver, amountPerWinner: new BN(50_000_000), winnersWanted: 3 })).toMatchObject({
      kind: "grant_created",
      amount: "50000000",
      count: 3,
    });
    expect(eventFields("FairDrawRevealed", { wallets: [saver, winner] })).toMatchObject({ kind: "grant_picked", count: 2 });
    expect(eventFields("SomethingNew", {})).toBeNull();
  });

  it("tells the lock from a re-arm: both emit FairDrawCommitted, a re-arm with rearms above 0", () => {
    const committed = (rearms: number) =>
      eventLine("FairDrawCommitted", bytes32(1), Buffer.from([12, 0]), bytes32(2), u64(500), Buffer.from([3, 0]), Buffer.from([rearms, 0]));
    const [lock, rearm] = [0, 2].map((n) => eventsFromLogs(programLogs("CommitFairDraw", committed(n)), parser, PID)[0]);
    expect(lock).toMatchObject({ kind: "grant_locked", count: 12 });
    expect(rearm).toMatchObject({ kind: "grant_rearmed", count: 2 });
  });
});

describe("eventsFromLogs", () => {
  it("decodes the program's events with the IDL, in log order", () => {
    const logs = programLogs("Deposit", deposited(2_000_000, 0), withdrawn(1_000_000));
    expect(eventsFromLogs(logs, parser, PID).map((e) => [e.kind, e.amount, e.via])).toEqual([
      ["deposit", "2000000", 0],
      ["withdraw", "1000000", null],
    ]);
  });

  it("reads a real devnet transaction: a new circle and its first sponsor prize", () => {
    const events = eventsFromLogs(CREATE_AND_FUND_LOGS, parser, PID);
    expect(events.map((e) => e.kind)).toEqual(["circle_created", "prize_funded"]);
    expect(events[1].amount).toBe("5000000");
    expect(events[1].wallet).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  });

  it("ignores another program's data and survives lines it cannot decode", () => {
    const other = Keypair.generate().publicKey.toBase58();
    const logs = [
      `Program ${other} invoke [1]`,
      "Program log: Instruction: InitializePool",
      deposited(5_000_000, 0),
      `Program ${other} success`,
      ...programLogs("Draw", "Program data: bm90IGFuIGV2ZW50", drawCompleted(3, 1_000_000)),
    ];
    expect(eventsFromLogs(logs, parser, PID).map((e) => e.kind)).toEqual(["draw_completed"]);
    expect(createsCircle(logs, PID)).toBe(false);
    expect(eventsFromLogs(["garbage"], parser, PID)).toEqual([]);
  });
});

function cached(events: string[], keys: string[] = [], blockTime = 1_795_870_000, mints: string[] = []): CachedTx {
  return { blockTime, events: eventsFromLogs(programLogs("X", ...events), parser, PID), keys, mints };
}

describe("showsInFeed", () => {
  const MONEY: FeedKind[] = ["deposit", "withdraw", "prize_funded", "prize_topped_up", "draw_completed"];
  const GRANT_MONEY: FeedKind[] = ["grant_created", "grant_funded", "grant_paid", "grant_closed"];
  const NO_AMOUNT: FeedKind[] = [
    "draw_started",
    "draw_postponed",
    "circle_created",
    "grant_applied",
    "grant_removed",
    "grant_locked",
    "grant_rearmed",
    "grant_picked",
  ];
  const tx = (keys: string[], mints: string[] = []) => ({ keys, mints });

  it("shows a circle's money only for one of the app's circles, and only in the app's mint", () => {
    for (const kind of MONEY) {
      expect(showsInFeed(kind, tx([FEATURED.address], [APP_MINT]), SCOPE, FEATURED)).toBe(true);
      // A draw moves no tokens at all.
      expect(showsInFeed(kind, tx([FEATURED.address]), SCOPE, FEATURED)).toBe(true);
      // A circle with a self-minted token is not one of the app's circles.
      expect(showsInFeed(kind, tx(["SelfMintedCircle"], [OTHER_MINT]), SCOPE, null)).toBe(false);
      // Naming one of the app's circles does not make another token's money dollars.
      expect(showsInFeed(kind, tx([FEATURED.address], [APP_MINT, OTHER_MINT]), SCOPE, FEATURED)).toBe(false);
    }
  });

  it("shows a grant's money only when its transaction names the app's mint and moves no other token", () => {
    for (const kind of GRANT_MONEY) {
      expect(showsInFeed(kind, tx(["Draw", APP_MINT], [APP_MINT]), SCOPE, null)).toBe(true);
      expect(showsInFeed(kind, tx(["Draw", OTHER_MINT], [OTHER_MINT]), SCOPE, null)).toBe(false);
      expect(showsInFeed(kind, tx(["Draw", OTHER_MINT, APP_MINT], [OTHER_MINT]), SCOPE, null)).toBe(false);
    }
  });

  it("always shows events without an amount", () => {
    for (const kind of NO_AMOUNT) expect(showsInFeed(kind, tx(["Anything"], [OTHER_MINT]), SCOPE, null)).toBe(true);
  });
});

describe("buildFeed", () => {
  it("lists events newest first with their circle and the sponsor named in the memo", () => {
    const sponsor = Keypair.generate().publicKey;
    const cache = new Map<string, CachedTx>([
      ["sigNew", cached([drawStarted(1)], [BUILDERS.address], 300)],
      ["sigFund", cached([prizeFunded(sponsor, 1_500_000)], [FEATURED.address], 200)],
      ["sigOld", cached([deposited(2_000_000, 2), deposited(1_000_000, 2)], [FEATURED.address], 100)],
    ]);
    const memo = sponsorMemo("Acme Coffee");
    const feed = buildFeed(
      [
        { signature: "sigNew", err: null, memo: null },
        { signature: "sigFailed", err: { InstructionError: [0, "Custom"] }, memo: null },
        { signature: "sigFund", err: null, memo: `[${Buffer.byteLength(memo)}] ${memo}` },
        { signature: "sigOld", err: null, memo: null },
      ],
      cache,
      SCOPE,
    );
    expect(feed.map((i) => [i.id, i.kind, i.circle?.name ?? null, i.sponsor, i.blockTime])).toEqual([
      ["sigNew:0", "draw_started", "Dev3pack Builders", null, 300],
      ["sigFund:0", "prize_funded", "LuckySave Global", "Acme Coffee", 200],
      ["sigOld:1", "deposit", "LuckySave Global", null, 100],
      ["sigOld:0", "deposit", "LuckySave Global", null, 100],
    ]);
    expect(buildFeed([{ signature: "sigOld", err: null }], cache, SCOPE, 1)).toHaveLength(1);
  });

  it("leaves the circle empty for a transaction outside every known circle", () => {
    const cache = new Map([["s", cached([drawStarted(2)], ["SomeOtherAccount"])]]);
    expect(buildFeed([{ signature: "s", err: null }], cache, SCOPE)[0]).toMatchObject({ kind: "draw_started", circle: null });
  });

  it("leaves out amounts that are not the app's test dollars, keeping the ids of the rest", () => {
    const cache = new Map<string, CachedTx>([
      // A self-minted circle: a million "dollars" saved and a million-dollar prize.
      ["fake", cached([deposited(1_000_000_000_000, 0), drawStarted(1), drawCompleted(1, 1_000_000_000_000)], ["SelfMintedCircle"], 300, [OTHER_MINT])],
      // Another token moved in a transaction that also names one of the app's circles.
      ["mixed", cached([deposited(1_000_000_000_000, 0)], [FEATURED.address], 200, [OTHER_MINT, APP_MINT])],
      ["real", cached([deposited(2_000_000, 0)], [FEATURED.address], 100, [APP_MINT])],
    ]);
    const feed = buildFeed(
      ["fake", "mixed", "real"].map((signature) => ({ signature, err: null })),
      cache,
      SCOPE,
    );
    expect(feed.map((i) => [i.id, i.kind, i.amount])).toEqual([
      ["fake:1", "draw_started", null],
      ["real:0", "deposit", "2000000"],
    ]);
  });
});

describe("fetchActivityFeed", () => {
  const sig = (i: number) => `${"5".repeat(60)}${i.toString().padStart(4, "0")}`;
  function tx(signature: string, lines: string[], keys: string[] = [FEATURED.address], mints: string[] = [APP_MINT]) {
    const balances = mints.map((mint, accountIndex) => ({ accountIndex, mint, uiTokenAmount: { amount: "0", decimals: 6 } }));
    return {
      blockTime: 1_795_870_000,
      meta: {
        logMessages: programLogs("Deposit", ...lines),
        loadedAddresses: { writable: [], readonly: [] },
        preTokenBalances: balances,
        postTokenBalances: balances,
      },
      transaction: { signatures: [signature], message: { staticAccountKeys: keys.map((k) => ({ toBase58: () => k })) } },
    };
  }

  function fakeConnection(count: number) {
    let sigs = Array.from({ length: count }, (_, i) => ({ signature: sig(i), err: null, memo: null, blockTime: 1, slot: 1 }));
    return {
      setSigs: (next: typeof sigs) => (sigs = next),
      getSignaturesForAddress: vi.fn(async (_address: PublicKey, opts: { limit: number }) => sigs.slice(0, opts.limit)),
      getTransactions: vi.fn(async (list: string[]) => list.map((s) => tx(s, [deposited(1_000_000, 0)]))),
      getTransaction: vi.fn<(signature: string) => Promise<ReturnType<typeof tx> | null>>(async (s) => tx(s, [withdrawn(1_000_000)])),
    };
  }

  it("makes one signature call and fetches at most MAX_TX_PER_REFRESH transactions in small batches, then only new ones", async () => {
    const connection = fakeConnection(SIGNATURE_WINDOW);
    const cache = new Map<string, CachedTx>();
    const deps = { connection: connection as never, programId: PROGRAM_ID, parser, mint: APP_MINT, circles: CIRCLES, cache, pauseMs: 0 };
    const fetched = () => connection.getTransactions.mock.calls.flatMap((c) => c[0]);
    const first = await fetchActivityFeed(deps);
    expect(connection.getSignaturesForAddress).toHaveBeenCalledTimes(1);
    expect(connection.getSignaturesForAddress.mock.calls[0][1]).toEqual({ limit: SIGNATURE_WINDOW });
    expect(connection.getTransactions.mock.calls.every((c) => c[0].length <= TX_BATCH_SIZE)).toBe(true);
    expect(fetched()).toEqual(Array.from({ length: MAX_TX_PER_REFRESH }, (_, i) => sig(i)));
    expect(first).toHaveLength(MAX_TX_PER_REFRESH);
    expect(first[0]).toMatchObject({ kind: "deposit", circle: FEATURED, signature: sig(0) });

    // The next refresh only asks for the transactions it has not decoded yet.
    await fetchActivityFeed(deps);
    expect(fetched()).toEqual(Array.from({ length: SIGNATURE_WINDOW }, (_, i) => sig(i)));
    const calls = connection.getTransactions.mock.calls.length;
    await fetchActivityFeed(deps);
    expect(connection.getTransactions).toHaveBeenCalledTimes(calls);
    expect(connection.getTransaction).not.toHaveBeenCalled();
  });

  it("stops at the first rate-limited answer and keeps what it already decoded", async () => {
    const connection = fakeConnection(12);
    connection.getTransactions
      .mockImplementationOnce(async (list: string[]) => list.map((s) => tx(s, [deposited(1_000_000, 0)])))
      .mockRejectedValueOnce(new Error("429 Too Many Requests: rate limited"));
    const cache = new Map<string, CachedTx>();
    const feed = await fetchActivityFeed({ connection: connection as never, programId: PROGRAM_ID, parser, mint: APP_MINT, circles: CIRCLES, cache, pauseMs: 0 });
    expect(connection.getTransactions).toHaveBeenCalledTimes(2);
    expect(connection.getTransaction).not.toHaveBeenCalled();
    expect(feed.map((i) => i.signature)).toEqual(Array.from({ length: TX_BATCH_SIZE }, (_, i) => sig(i)));
    expect(cache.size).toBe(TX_BATCH_SIZE);
    expect(isRateLimited(new Error("Server responded with 429 Too Many Requests."))).toBe(true);
    expect(isRateLimited(new Error("batch requests are disabled"))).toBe(false);
  });

  it("falls back to single requests when the RPC refuses batches, and retries transactions not found yet", async () => {
    const connection = fakeConnection(6);
    connection.getTransactions.mockRejectedValue(new Error("batch requests are disabled"));
    connection.getTransaction.mockImplementation(async (s: string) => (s === sig(5) ? null : tx(s, [withdrawn(2_000_000)])));
    const cache = new Map<string, CachedTx>();
    const feed = await fetchActivityFeed({ connection: connection as never, programId: PROGRAM_ID, parser, mint: APP_MINT, circles: CIRCLES, cache, pauseMs: 0 });
    // One refused batch, then single requests only.
    expect(connection.getTransactions).toHaveBeenCalledTimes(1);
    expect(connection.getTransaction).toHaveBeenCalledTimes(6);
    expect(feed.map((i) => i.kind)).toEqual(Array(5).fill("withdraw"));
    expect(cache.has(sig(5))).toBe(false);
  });

  it("matches each transaction by its own signature when the RPC answers a batch out of order", async () => {
    const connection = fakeConnection(3);
    connection.getTransactions.mockImplementationOnce(async (list: string[]) =>
      [...list].reverse().map((s) => (s === sig(1) ? tx(s, [withdrawn(1_000_000)]) : tx(s, [deposited(2_000_000, 0)]))),
    );
    const feed = await fetchActivityFeed({ connection: connection as never, programId: PROGRAM_ID, parser, mint: APP_MINT, circles: CIRCLES, cache: new Map(), pauseMs: 0 });
    expect(feed.map((i) => [i.signature, i.kind])).toEqual([
      [sig(0), "deposit"],
      [sig(1), "withdraw"],
      [sig(2), "deposit"],
    ]);
  });

  it("records the token mints of each transaction and leaves out another token's money", async () => {
    const connection = fakeConnection(2);
    connection.getTransactions.mockImplementationOnce(async (list: string[]) =>
      list.map((s) => (s === sig(0) ? tx(s, [deposited(9_000_000_000_000, 0)], [FEATURED.address], [OTHER_MINT]) : tx(s, [deposited(1_000_000, 0)]))),
    );
    const cache = new Map<string, CachedTx>();
    const feed = await fetchActivityFeed({ connection: connection as never, programId: PROGRAM_ID, parser, mint: APP_MINT, circles: CIRCLES, cache, pauseMs: 0 });
    expect(cache.get(sig(0))?.mints).toEqual([OTHER_MINT]);
    expect(cache.get(sig(1))?.mints).toEqual([APP_MINT]);
    expect(feed.map((i) => [i.signature, i.amount])).toEqual([[sig(1), "1000000"]]);
  });

  it("skips failed transactions without fetching them", async () => {
    const connection = fakeConnection(0);
    connection.setSigs([
      { signature: sig(1), err: "failed" as never, memo: null, blockTime: 1, slot: 1 },
      { signature: sig(2), err: null, memo: null, blockTime: 1, slot: 1 },
    ]);
    await fetchActivityFeed({ connection: connection as never, programId: PROGRAM_ID, parser, mint: APP_MINT, circles: CIRCLES, cache: new Map(), pauseMs: 0 });
    expect(connection.getTransactions.mock.calls[0][0]).toEqual([sig(2)]);
  });
});

const item = (p: Partial<FeedItem>): FeedItem => ({
  id: "s:0",
  signature: "5ttkadfPJbNxjdxAunqUvKkcbL1mgszFatGPzSm4aTrsk4nkzDnuSCsLAGmR9Ny5ynFc3CBXyYPkR214zX67RgnM",
  blockTime: 1,
  kind: "deposit",
  amount: null,
  wallet: null,
  round: null,
  via: null,
  count: null,
  sponsor: null,
  circle: null,
  ...p,
});

describe("feedFromJson", () => {
  it("keeps well-formed items and drops malformed ones", () => {
    const good = item({ kind: "draw_completed", amount: "1500000", round: 3, wallet: winner.toBase58(), circle: BUILDERS });
    const parsed = feedFromJson(JSON.parse(JSON.stringify([good, { ...good, kind: "rug_pull" }, { ...good, signature: "x" }, null, 7])));
    expect(parsed).toEqual([good]);
    expect(feedFromJson([{ ...good, amount: "-5", circle: { address: 1 } }])).toEqual([{ ...good, amount: null, circle: null }]);
    expect(feedFromJson({ items: [] })).toEqual([]);
  });
});

describe("describeFeedItem", () => {
  it("says what happened in plain words, with the amount", () => {
    expect(describeFeedItem(item({ kind: "deposit", amount: "2000000", via: 2 }))).toEqual({
      title: "Saved with Google sign-in",
      amount: "+$2",
      tone: "in",
    });
    expect(describeFeedItem(item({ kind: "deposit", amount: "1500000", via: 0 })).title).toBe("Saved from a wallet");
    expect(describeFeedItem(item({ kind: "withdraw", amount: "1000000" })).amount).toBe("-$1");
    expect(describeFeedItem(item({ kind: "prize_funded", amount: "5000000", sponsor: "Acme Coffee" }))).toEqual({
      title: "Acme Coffee added to the prize",
      amount: "$5",
      tone: "gift",
    });
    expect(describeFeedItem(item({ kind: "prize_funded", amount: "1000000" })).title).toBe("A sponsor added to the prize");
    expect(describeFeedItem(item({ kind: "draw_completed", round: 4, amount: "1000000", wallet: "HBbWM3DhCEpwm6MkM1MptfxKVR6NPcrdRTP89G24QgC2" }))).toEqual({
      title: "HBbW…QgC2 won draw #4",
      amount: "+$1",
      tone: "win",
    });
    expect(describeFeedItem(item({ kind: "circle_created", circle: BUILDERS })).title).toBe("New circle: Dev3pack Builders");
    expect(describeFeedItem(item({ kind: "grant_created", amount: "50000000", count: 3 })).title).toBe("Fair Grants: 3 grants of $50 opened");
    expect(describeFeedItem(item({ kind: "grant_created", amount: "0", count: 1 })).title).toBe("Fair Grants: 1 place opened");
  });

  it("links a finished draw to its verification page", () => {
    const done = item({ kind: "draw_completed", round: 4, circle: FEATURED });
    expect(feedDrawPath(done, FEATURED.poolId)).toBe("/draws/4");
    expect(feedDrawPath({ ...done, circle: BUILDERS }, FEATURED.poolId)).toBe("/c/77/draws/4");
    expect(feedDrawPath({ ...done, kind: "draw_started" }, FEATURED.poolId)).toBeNull();
    expect(feedDrawPath({ ...done, circle: null }, FEATURED.poolId)).toBeNull();
  });
});

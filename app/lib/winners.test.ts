import { BN } from "@anchor-lang/core";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { findPoolPda } from "./pda";
import { drawRecordAddress, getProgram, POOL_ADDRESS, PROGRAM_ID, toDrawRecordView, type DrawRecordView, type PoolView } from "./program";
import {
  decodeDrawSummary,
  DRAW_SUMMARY_BYTES,
  fetchRecentWins,
  recentDrawRefs,
  timeAgo,
  winFromDraw,
  winHeadline,
  winPath,
  winsFromDraws,
  winShareText,
  winsKey,
  winTotals,
  winUrl,
  type Win,
} from "./winners";

// No network access: the connection is only needed to build the coder.
const program = getProgram(new Connection("http://127.0.0.1:8899"));

function rawDraw(p: { pool: PublicKey; round: number; winner?: PublicKey; prize?: number; drawnAt?: number; savers?: number }) {
  const winner = p.winner ?? Keypair.generate().publicKey;
  const count = p.savers ?? 2;
  return {
    pool: p.pool,
    round: p.round,
    targetSlot: new BN(100),
    hashSlotA: new BN(101),
    slotHashA: Array.from({ length: 32 }, (_, i) => i),
    hashSlotB: new BN(109),
    slotHashB: Array.from({ length: 32 }, (_, i) => 100 + i),
    random: Array.from({ length: 32 }, (_, i) => 255 - i),
    snapshotTotal: new BN(7),
    ticket: new BN(5),
    winnerIndex: count > 0 ? count - 1 : 0,
    winner,
    prize: new BN(p.prize ?? 12_500_000),
    drawnAt: new BN(p.drawnAt ?? 1_800_000_000),
    savers: Array.from({ length: count }, (_, i) => ({
      owner: i === count - 1 ? winner : Keypair.generate().publicKey,
      balance: new BN(3 + i),
    })),
  };
}

const encodeDraw = (raw: ReturnType<typeof rawDraw>) => program.coder.accounts.encode("drawRecord", raw);

function circle(poolId: number, round: number, name = `Circle ${poolId}`): PoolView {
  const address = findPoolPda(PROGRAM_ID, BigInt(poolId)).toBase58();
  return { address, poolId: BigInt(poolId), round, name } as PoolView;
}

describe("DrawRecord summaries", () => {
  it("decodes the winner, prize, time and saver count from the first bytes of a record", async () => {
    const winner = Keypair.generate().publicKey;
    const pool = findPoolPda(PROGRAM_ID, BigInt(7));
    const data = await encodeDraw(rawDraw({ pool, round: 4, winner, prize: 2_350_000, drawnAt: 1_795_870_000, savers: 3 }));
    const address = drawRecordAddress(4, pool).toBase58();
    const full = toDrawRecordView(drawRecordAddress(4, pool), program.coder.accounts.decode("drawRecord", data));

    // Only the head is needed, as the RPC returns it with a data slice.
    const summary = decodeDrawSummary(address, data.subarray(0, DRAW_SUMMARY_BYTES));
    expect(summary).toEqual({
      address,
      pool: full.pool,
      round: full.round,
      winner: full.winner,
      prize: full.prize,
      drawnAt: full.drawnAt,
      savers: full.savers.length,
    });
    expect(summary?.winner).toBe(winner.toBase58());
    expect(summary?.prize).toBe(BigInt(2_350_000));
    expect(summary?.savers).toBe(3);
  });

  it("knows where the fixed head of a DrawRecord ends", async () => {
    // With no savers, the record is exactly the fixed fields plus the empty vec's length.
    const data = await encodeDraw(rawDraw({ pool: POOL_ADDRESS, round: 1, savers: 0 }));
    expect(data.length).toBe(DRAW_SUMMARY_BYTES);
  });

  it("refuses short data and other accounts", async () => {
    const data = await encodeDraw(rawDraw({ pool: POOL_ADDRESS, round: 1 }));
    expect(decodeDrawSummary("x", data.subarray(0, DRAW_SUMMARY_BYTES - 1))).toBeNull();
    const other = Uint8Array.from(data);
    other[0] ^= 0xff; // another account type's discriminator
    expect(decodeDrawSummary("x", other)).toBeNull();
  });
});

describe("recent wins across circles", () => {
  it("reads the newest rounds of every circle that has had a draw", () => {
    const circles = [circle(1, 0), circle(2, 3), circle(3, 20)];
    const refs = recentDrawRefs(circles, 12);
    expect(refs.map((r) => [r.circle.poolId, r.round])).toEqual([
      [BigInt(2), 3],
      [BigInt(2), 2],
      [BigInt(2), 1],
      ...Array.from({ length: 12 }, (_, i) => [BigInt(3), 20 - i]),
    ]);
    expect(refs[0].address.equals(drawRecordAddress(3, new PublicKey(circles[1].address)))).toBe(true);
  });

  it("fetches record heads in batches of 100, newest draw first, and skips what doesn't match", async () => {
    // 9 circles with 12 draws each: 108 records, so two calls.
    const circles = Array.from({ length: 9 }, (_, i) => circle(i + 1, 12, i === 0 ? "Family Circle" : ""));
    const byAddress = new Map<string, { data: Buffer; owner: PublicKey }>();
    for (const c of circles) {
      for (let round = 1; round <= 12; round++) {
        const pool = new PublicKey(c.address);
        // Circle 1, round 12 is the newest draw; round 11 belongs to the wrong circle; round 10 has the wrong owner.
        const recordPool = c.poolId === BigInt(1) && round === 11 ? findPoolPda(PROGRAM_ID, BigInt(999)) : pool;
        const data = await encodeDraw(
          rawDraw({ pool: recordPool, round, drawnAt: 1_800_000_000 + round * 600 + (c.poolId === BigInt(1) ? 30 : 0) }),
        );
        const owner = c.poolId === BigInt(1) && round === 10 ? Keypair.generate().publicKey : PROGRAM_ID;
        byAddress.set(drawRecordAddress(round, pool).toBase58(), { data, owner });
      }
    }
    // Circle 2 has no record for round 12 yet.
    byAddress.delete(drawRecordAddress(12, new PublicKey(circles[1].address)).toBase58());

    const calls: { count: number; config: unknown }[] = [];
    const fake = {
      getMultipleAccountsInfo: async (keys: PublicKey[], config: unknown) => {
        calls.push({ count: keys.length, config });
        return keys.map((k) => {
          const found = byAddress.get(k.toBase58());
          return found ? { data: found.data.subarray(0, DRAW_SUMMARY_BYTES), owner: found.owner, executable: false, lamports: 1 } : null;
        });
      },
    } as unknown as Connection;

    const featured = circles[0].address;
    const wins = await fetchRecentWins(fake, circles, { limit: 20, featured });
    expect(calls.map((c) => c.count)).toEqual([100, 8]);
    expect(calls[0].config).toEqual({ commitment: "confirmed", dataSlice: { offset: 0, length: DRAW_SUMMARY_BYTES } });

    expect(wins).toHaveLength(20);
    expect(wins[0]).toMatchObject({ circle: "Family Circle", featured: true, round: 12, poolId: BigInt(1) });
    // Newest first, and never the mismatched records.
    for (let i = 1; i < wins.length; i++) expect(wins[i - 1].drawnAt).toBeGreaterThanOrEqual(wins[i].drawnAt);
    const circleOne = wins.filter((w) => w.poolId === BigInt(1)).map((w) => w.round);
    expect(circleOne).not.toContain(11);
    expect(circleOne).not.toContain(10);
    expect(wins.some((w) => w.poolId === BigInt(2) && w.round === 12)).toBe(false);
    // A circle without a name is shown by its number.
    expect(wins.find((w) => w.poolId === BigInt(3))?.circle).toBe("Circle #3");
    expect(wins.filter((w) => w.featured).every((w) => w.poolId === BigInt(1))).toBe(true);
  });

  it("makes no RPC call when no circle has had a draw", async () => {
    let called = false;
    const fake = {
      getMultipleAccountsInfo: async () => {
        called = true;
        return [];
      },
    } as unknown as Connection;
    expect(await fetchRecentWins(fake, [circle(1, 0)])).toEqual([]);
    expect(called).toBe(false);
  });

  it("builds wins from full draw records (demo mode) and adds them up", () => {
    const a = circle(1, 2, "LuckySave Global");
    const b = circle(2, 1, "Book Club");
    const draw = (c: PoolView, round: number, prize: number, drawnAt: number): DrawRecordView =>
      ({
        address: drawRecordAddress(round, new PublicKey(c.address)).toBase58(),
        pool: c.address,
        round,
        winner: Keypair.generate().publicKey.toBase58(),
        prize: BigInt(prize),
        drawnAt,
        savers: [{ owner: "x", balance: BigInt(1) }],
      }) as DrawRecordView;
    const wins = winsFromDraws(
      [
        { circle: a, draws: [draw(a, 2, 5_000_000, 300), draw(a, 1, 1_000_000, 100)] },
        { circle: b, draws: [draw(b, 1, 2_500_000, 200)] },
      ],
      { featured: a.address },
    );
    expect(wins.map((w) => [w.circle, w.round, w.featured])).toEqual([
      ["LuckySave Global", 2, true],
      ["Book Club", 1, false],
      ["LuckySave Global", 1, true],
    ]);
    expect(winTotals(wins)).toEqual({ draws: 3, prizes: BigInt(8_500_000), circles: 2 });
    expect(winFromDraw(draw(b, 1, 1, 1), b, a.address).savers).toBe(1);

    // The SWR key changes when a circle completes a draw, whatever the list order.
    expect(winsKey([a, b])).toBe(winsKey([b, a]));
    expect(winsKey([a, b])).not.toBe(winsKey([{ ...a, round: 3 }, b]));
  });
});

describe("share cards", () => {
  const featured: Win = {
    address: "d",
    pool: POOL_ADDRESS.toBase58(),
    round: 12,
    winner: "w",
    prize: BigInt(12_500_000),
    drawnAt: 0,
    savers: 5,
    poolId: BigInt(1),
    circle: "LuckySave Global",
    featured: true,
  };
  const other: Win = { ...featured, poolId: BigInt(7), circle: "Family Circle", featured: false, prize: BigInt(5_000_000) };

  it("links to the draw's verify page", () => {
    expect(winPath(featured)).toBe("/draws/12");
    expect(winPath(other)).toBe("/c/7/draws/12");
    expect(winUrl("https://luckysave.example/", other)).toBe("https://luckysave.example/c/7/draws/12");
  });

  it("says what was won, where, and that anyone can check it, without overpromising", () => {
    expect(winHeadline(featured)).toBe("Won $12.50 in LuckySave Global · verified on Solana");
    expect(winHeadline(other)).toBe("Won $5 in Family Circle · verified on Solana");
    const text = winShareText(other);
    expect(text.startsWith(winHeadline(other))).toBe(true);
    expect(text).toMatch(/devnet test dollars/);
    expect(text).toMatch(/sponsors fund the prize/);
    expect(text).not.toMatch(/\bfree\b|risk-free|unriggable|never lose/i);
    expect(text.length + 24).toBeLessThan(280); // fits a post with the link
  });

  it("says how long ago a draw happened", () => {
    const now = 1_800_000_000;
    expect(timeAgo(now - 5, now)).toBe("just now");
    expect(timeAgo(now + 30, now)).toBe("just now"); // clock skew
    expect(timeAgo(now - 60, now)).toBe("1 min ago");
    expect(timeAgo(now - 59 * 60, now)).toBe("59 min ago");
    expect(timeAgo(now - 3_600, now)).toBe("1 hour ago");
    expect(timeAgo(now - 5 * 3_600, now)).toBe("5 hours ago");
    expect(timeAgo(now - 86_400, now)).toBe("1 day ago");
    expect(timeAgo(now - 6 * 86_400, now)).toBe("6 days ago");
    expect(timeAgo(now - 30 * 86_400, now)).toMatch(/\d{4}$/); // a date
  });
});

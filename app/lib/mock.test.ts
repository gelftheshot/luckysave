import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { totalDrawWeight } from "./circles";
import {
  DEMO_RELAYER,
  DEMO_USER,
  demoCircles,
  demoCreateCircle,
  demoDeposit,
  demoDraws,
  demoFaucet,
  demoFundPrize,
  demoPool,
  demoPoolAt,
  demoSlot,
  demoStartDraw,
  demoWithdraw,
} from "./mock";
import { LEADER_GAP_SLOTS } from "./constants";
import { POOL_ADDRESS } from "./program";
import { verifyDraw } from "./verifyDraw";

const usd = (n: number) => BigInt(Math.round(n * 1_000_000));
// The demo store pauses like a real network; run its timers instantly.
const run = async <T>(p: Promise<T>): Promise<T> => {
  await vi.runAllTimersAsync();
  return p;
};
const fails = async (p: Promise<unknown>, pattern: RegExp) => {
  const settled = p.then(
    () => "resolved",
    (e: Error) => e.message,
  );
  await vi.runAllTimersAsync();
  expect(await settled).toMatch(pattern);
};

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
});
afterAll(() => {
  vi.useRealTimers();
});

describe("demo circles follow the program's rules", () => {
  it("lists the featured circle and the samples", async () => {
    const circles = await demoCircles();
    expect(circles.length).toBeGreaterThanOrEqual(3);
    expect(circles[0].address).toBe(POOL_ADDRESS.toBase58());
    expect(circles.some((c) => c.relayer !== DEMO_RELAYER)).toBe(true); // one sample is wallet-only
    expect(await demoPoolAt("11111111111111111111111111111111")).toBeNull();
  });

  it("creates a circle, funds its prize, and counts deposits before the first draw right away", async () => {
    for (let i = 0; i < 3; i++) await run(demoFaucet()); // $30
    await fails(demoCreateCircle({ creator: DEMO_USER, name: "   ", intervalSecs: 120, prize: BigInt(0) }), /InvalidName/);
    await fails(demoCreateCircle({ creator: DEMO_USER, name: "Ok", intervalSecs: 30, prize: BigInt(0) }), /InvalidDrawInterval/);

    const created = await run(demoCreateCircle({ creator: DEMO_USER, name: "  Test Circle ", intervalSecs: 120, prize: usd(5) }));
    const pool = (await demoPoolAt(created.address))!;
    expect(pool.name).toBe("Test Circle");
    expect(pool.creator).toBe(DEMO_USER);
    expect(pool.prizePot).toBe(usd(5));
    expect(pool.round).toBe(0);

    await fails(demoDeposit(created.address, DEMO_USER, usd(0.5), 0), /AmountTooSmall/);
    await run(demoDeposit(created.address, DEMO_USER, usd(10), 0));
    const after = (await demoPoolAt(created.address))!;
    expect(after.savers[0].fresh).toBe(BigInt(0)); // round 0: nothing is fresh
    expect(totalDrawWeight(after)).toBe(usd(10));
  });

  it("keeps money added after a draw out of the next one, and draws with weights", async () => {
    const featured = POOL_ADDRESS.toBase58();
    const before = await demoPool();
    await run(demoDeposit(featured, DEMO_USER, usd(5), 0));
    const pool = await demoPool();
    const me = pool.savers.find((s) => s.owner === DEMO_USER)!;
    expect(me.fresh).toBe(usd(5));
    expect(totalDrawWeight(pool)).toBe(totalDrawWeight(before)); // the deposit added no weight

    await fails(demoWithdraw(featured, DEMO_USER, usd(4.5)), /RemainderTooSmall/);

    expect(await demoStartDraw(featured)).toBe("started");
    const drawing = await demoPool();
    expect(drawing.status).toBe("drawing");
    expect(drawing.snapshotTotal).toBe(totalDrawWeight(before));

    // Let both blocks pass (target + 8), then the draw completes on the next read.
    vi.useRealTimers();
    const ready = drawing.targetSlot + BigInt(LEADER_GAP_SLOTS);
    expect(await demoDraws(featured).then((d) => d[0]?.round)).toBe(before.round); // not yet at the target
    while (demoSlot() <= ready) await new Promise((r) => setTimeout(r, 100));
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const [record] = await demoDraws(featured);
    expect(record.round).toBe(before.round + 1);
    expect(record.savers.find((s) => s.owner === DEMO_USER)?.balance).toBe(BigInt(0)); // weight 0 this time
    expect(record.hashSlotA).toBeGreaterThanOrEqual(record.targetSlot);
    expect(record.hashSlotB).toBeGreaterThanOrEqual(record.targetSlot + BigInt(LEADER_GAP_SLOTS));
    const verified = verifyDraw(record);
    expect(verified.problems).toEqual([]);
    expect(verified.slots).toMatchObject({ followRule: true, sameBlock: false });

    const settled = await demoPool();
    expect(settled.status).toBe("open");
    expect(settled.savers.every((s) => s.fresh === BigInt(0))).toBe(true); // a completed draw matures everything
  }, 15_000);

  it("postpones a draw when every dollar is new", async () => {
    const created = await run(demoCreateCircle({ creator: DEMO_USER, name: "Postpone", intervalSecs: 60, prize: BigInt(0) }));
    await run(demoFaucet());
    await run(demoDeposit(created.address, DEMO_USER, usd(2), 0));
    // Run one draw so that later deposits are fresh.
    expect(await demoStartDraw(created.address)).toBe("started");
    vi.useRealTimers();
    const ready = (await demoPoolAt(created.address))!.targetSlot + BigInt(LEADER_GAP_SLOTS);
    while (demoSlot() <= ready) await new Promise((r) => setTimeout(r, 100));
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    await run(demoWithdraw(created.address, DEMO_USER, "all"));
    await run(demoDeposit(created.address, DEMO_USER, usd(3), 0));
    await run(demoFundPrize(created.address, DEMO_USER, usd(1)));
    expect(totalDrawWeight((await demoPoolAt(created.address))!)).toBe(BigInt(0));
    expect(await demoStartDraw(created.address)).toBe("postponed");
    const pool = (await demoPoolAt(created.address))!;
    expect(pool.status).toBe("open");
    expect(totalDrawWeight(pool)).toBe(usd(3));
  }, 15_000);
});

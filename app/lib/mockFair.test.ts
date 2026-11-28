import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fairStage } from "./fair";
import { nextCrankDelay } from "./fairView";
import {
  demoFairApply,
  demoFairClose,
  demoFairCrank,
  demoFairCreate,
  demoFairDraw,
  demoFairDraws,
  demoFairFund,
  demoFairLiveAddress,
  demoFairRemove,
  demoFairSummaries,
  demoFairVault,
  resetDemoFair,
} from "./mockFair";
import { TAMPER_FAKE_WALLET, fairDrawToVerify, tamperTest, verifyFairDraw } from "./verifyFair";

const usd = (n: number) => BigInt(Math.round(n * 1_000_000));
const ME = "9hSR6S7WPtxmTojgo6GG3k4yDPecgJY292j7xrsUGWBu";

describe("demo grant draws", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-28T18:00:00Z"));
    resetDemoFair();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("offers one of each kind, open draws first", async () => {
    const list = await demoFairSummaries();
    expect(list.map((d) => d.stage)).toEqual(["accepting", "accepting", "accepting", "complete"]);
    expect(list.every((d) => d.googleSignIn)).toBe(true);
    expect(list.some((d) => d.amountPerWinner === "0")).toBe(true);
  });

  it("verifies the finished sample draw green, and the tamper test turns it red", async () => {
    const done = (await demoFairDraws()).find((d) => d.status === "revealed")!;
    expect(done.winners).toHaveLength(3);
    expect(new Set(done.winners).size).toBe(3);
    expect(done.paid).toEqual([true, true, true]);
    const check = verifyFairDraw(done, { a: "A", b: "B" });
    expect(check.ok && check.complete).toBe(true);
    const tampered = tamperTest(fairDrawToVerify(done));
    expect(tampered.fakeWallet).toBe(TAMPER_FAKE_WALLET);
    expect(tampered.listHashMatches).toBe(false);
    expect(tampered.verification.ok).toBe(false);
  });

  it("follows the program's rules for applications", async () => {
    const address = demoFairLiveAddress();
    await demoFairApply(address, ME, 1);
    await expect(demoFairApply(address, ME, 1)).rejects.toThrow(/already applied/);
    expect((await demoFairDraw(address))!.entrants.at(-1)).toEqual({ wallet: ME, via: 1 });
    await demoFairRemove(address, ME);
    await expect(demoFairApply(address, ME, 0)).rejects.toThrow(/removed/);
    expect((await demoFairDraw(address))!.removed).toContain(ME);
  });

  it("runs the live draw step by step once the deadline passes", async () => {
    const address = demoFairLiveAddress();
    expect((await demoFairCrank(address)).wait).toBe("accepting");
    vi.advanceTimersByTime(151_000);

    const locked = await demoFairCrank(address);
    expect(locked).toMatchObject({ ok: true, action: "commit", stage: "picking" });
    expect(nextCrankDelay(locked)).toBe(2000);
    expect((await demoFairDraw(address))!.status).toBe("committed");

    // The blocks don't exist yet.
    expect((await demoFairCrank(address)).wait).toBe("waiting_for_blocks");
    vi.advanceTimersByTime(10_000);

    const picked = await demoFairCrank(address);
    expect(picked).toMatchObject({ action: "reveal", stage: "paying" });
    const revealed = (await demoFairDraw(address))!;
    expect(revealed.winners).toHaveLength(2);
    expect(verifyFairDraw(revealed).ok).toBe(true);

    const paid = await demoFairCrank(address);
    expect(paid).toMatchObject({ action: "pay", stage: "complete", paid: [0, 1], remaining: 0 });
    expect(nextCrankDelay(paid)).toBeNull();
    expect(await demoFairVault(address)).toBe(BigInt(0));
    const final = (await demoFairDraw(address))!;
    expect(fairStage(final, Date.now() / 1000)).toBe("complete");
    await demoFairClose(address);
    expect((await demoFairDraw(address))!.status).toBe("closed");
  });

  it("locks an underfunded draw at the deadline, offering only the grants the vault can pay", async () => {
    const now = Math.floor(Date.now() / 1000);
    const { address } = await demoFairCreate({
      organizer: ME,
      name: "Book grants",
      criteria: "",
      amountPerWinner: usd(10),
      winnersWanted: 2,
      closesAt: now + 60,
      fund: usd(5),
    });
    await demoFairFund(address, usd(10)); // $15 in the vault: one grant of $10
    await demoFairApply(address, "AKnL4NNf3DGWZJS6cPknBuEGnVsV4A4m5tgebLHaRSZ9", 0);
    await demoFairApply(address, ME, 1);
    vi.advanceTimersByTime(61_000);
    // Removals end at the deadline.
    await expect(demoFairRemove(address, ME)).rejects.toThrow(/until the deadline/);
    expect(await demoFairCrank(address)).toMatchObject({ action: "commit", stage: "picking" });
    expect((await demoFairDraw(address))!.winnersWanted).toBe(1);
    await expect(demoFairFund(address, usd(1))).rejects.toThrow(/locked/);
    // Not closable until the pick is paid.
    await expect(demoFairClose(address)).rejects.toThrow(/30 days after the pick/);
    vi.advanceTimersByTime(10_000);
    expect(await demoFairCrank(address)).toMatchObject({ action: "reveal", stage: "paying" });
    expect(await demoFairCrank(address)).toMatchObject({ action: "pay", paid: [0], remaining: 0, stage: "complete" });
    const picked = (await demoFairDraw(address))!;
    expect(picked.winners).toHaveLength(1);
    expect(verifyFairDraw(picked).ok).toBe(true);
    expect(await demoFairVault(address)).toBe(usd(5)); // the $5 left over goes back to the organizer at close
    await demoFairClose(address);
    expect(await demoFairVault(address)).toBe(BigInt(0));
  });

  it("picks nobody when the vault held less than one grant at the lock, and can close at once", async () => {
    const now = Math.floor(Date.now() / 1000);
    const { address } = await demoFairCreate({
      organizer: ME,
      name: "Empty grants",
      criteria: "",
      amountPerWinner: usd(10),
      winnersWanted: 3,
      closesAt: now + 60,
      fund: usd(9),
    });
    await demoFairApply(address, ME, 1);
    vi.advanceTimersByTime(61_000);
    expect((await demoFairCrank(address)).action).toBe("commit");
    vi.advanceTimersByTime(10_000);
    expect(await demoFairCrank(address)).toMatchObject({ action: "reveal", stage: "complete" });
    const draw = (await demoFairDraw(address))!;
    expect([draw.winnersWanted, draw.winners, draw.paid]).toEqual([0, [], []]);
    expect(verifyFairDraw(draw).ok).toBe(true);
    await demoFairClose(address);
    expect((await demoFairDraw(address))!.status).toBe("closed");
  });
});

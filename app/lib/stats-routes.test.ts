import type { GetProgramAccountsConfig, PublicKey } from "@solana/web3.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ENV_USDC_MINT, PROGRAM_ID } from "./program";

// The routes read the env when imported: each test imports them fresh.
const ENV_KEYS = ["NEXT_PUBLIC_PROGRAM_ID", "NEXT_PUBLIC_POOL_ID"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

function liveEnv() {
  process.env.NEXT_PUBLIC_PROGRAM_ID = PROGRAM_ID.toBase58();
  process.env.NEXT_PUBLIC_POOL_ID = "14404972323098870850";
}

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.doUnmock("@/lib/server/chain");
  vi.resetModules();
  vi.restoreAllMocks();
});

describe("GET /api/stats", () => {
  it("answers in demo mode without touching the chain", async () => {
    for (const k of ENV_KEYS) delete process.env[k];
    vi.resetModules();
    const getProgramAccounts = vi.fn();
    vi.doMock("@/lib/server/chain", () => ({ serverConnection: () => ({ getProgramAccounts }) }));
    const { GET } = await import("@/app/api/stats/route");
    expect(await (await GET()).json()).toEqual({ ok: true, mock: true, stats: null });
    expect(getProgramAccounts).not.toHaveBeenCalled();
  });

  it("sends the numbers with the CDN cache header, reading the chain once per minute", async () => {
    liveEnv();
    vi.resetModules();
    const getProgramAccounts = vi.fn<(programId: PublicKey, config: GetProgramAccountsConfig) => Promise<never[]>>(async () => []);
    vi.doMock("@/lib/server/chain", () => ({ serverConnection: () => ({ getProgramAccounts }) }));
    const { GET } = await import("@/app/api/stats/route");
    const res = await GET();
    // Only circles that use the app's test dollars count: Pool.mint sits at byte 80.
    const filters = getProgramAccounts.mock.calls.flatMap(([, config]) => config.filters ?? []);
    expect(filters).toContainEqual({ memcmp: { offset: 80, bytes: ENV_USDC_MINT.toBase58() } });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("s-maxage=60, stale-while-revalidate=300");
    expect(await res.json()).toMatchObject({
      ok: true,
      mock: false,
      stale: false,
      stats: { savers: 0, circles: 0, draws: 0, saved: "0", prizesPaid: "0", lastDrawAt: null },
    });
    await GET();
    expect(getProgramAccounts).toHaveBeenCalledTimes(2);
  });

  it("answers 503 without caching when the chain cannot be read and nothing was loaded yet", async () => {
    liveEnv();
    vi.resetModules();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.doMock("@/lib/server/chain", () => ({
      serverConnection: () => ({
        getProgramAccounts: async () => {
          throw new Error("429 Too Many Requests");
        },
      }),
    }));
    const { GET } = await import("@/app/api/stats/route");
    const res = await GET();
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: false, error: "The live numbers are unavailable right now." });
  });
});

describe("GET /api/activity", () => {
  it("answers in demo mode without touching the chain", async () => {
    for (const k of ENV_KEYS) delete process.env[k];
    vi.resetModules();
    const { GET } = await import("@/app/api/activity/route");
    const res = await GET();
    expect(res.headers.get("cache-control")).toBe("s-maxage=30, stale-while-revalidate=120");
    expect(await res.json()).toEqual({ ok: true, mock: true, items: [] });
  });
});

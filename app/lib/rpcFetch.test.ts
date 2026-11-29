import { describe, expect, it } from "vitest";
import { gentleFetch } from "./rpcFetch";

const reply = (status: number, headers: Record<string, string> = {}) => new Response("{}", { status, headers });
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("gentleFetch", () => {
  it("retries a 429 quietly, honouring Retry-After, then returns the answer", async () => {
    const answers = [reply(429, { "retry-after": "2" }), reply(429), reply(200)];
    const sleeps: number[] = [];
    let calls = 0;
    const f = gentleFetch(async () => answers[calls++], { perSecond: 1000, sleep: async (ms) => void sleeps.push(ms) });
    const res = await f("https://rpc.example", { method: "POST", body: "{}" });
    expect(res.status).toBe(200);
    expect(calls).toBe(3);
    // 2 s from Retry-After, then the second growing delay (500 * 2).
    expect(sleeps.filter((ms) => ms >= 500)).toEqual([2000, 1000]);
  });

  it("hands the 429 back after the last retry", async () => {
    let calls = 0;
    const f = gentleFetch(
      async () => {
        calls += 1;
        return reply(429);
      },
      { retries: 2, perSecond: 1000, sleep: async () => {} },
    );
    expect((await f("https://rpc.example")).status).toBe(429);
    expect(calls).toBe(3);
  });

  it("never runs more than maxInFlight requests at once, and runs them all", async () => {
    let running = 0;
    let peak = 0;
    const gates: (() => void)[] = [];
    const f = gentleFetch(
      async () => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise<void>((resolve) => gates.push(resolve));
        running -= 1;
        return reply(200);
      },
      { maxInFlight: 2, perSecond: 1000, sleep: async () => {} },
    );
    const all = Promise.all(Array.from({ length: 7 }, () => f("https://rpc.example")));
    for (let i = 0; i < 40; i += 1) {
      await tick();
      gates.splice(0).forEach((open) => open());
    }
    const results = await all;
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(peak).toBe(2);
  });

  it("spaces request starts by 1/perSecond", async () => {
    let clock = 0;
    const starts: number[] = [];
    const f = gentleFetch(
      async () => {
        starts.push(clock);
        return reply(200);
      },
      {
        perSecond: 4,
        maxInFlight: 10,
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
      },
    );
    for (let i = 0; i < 3; i += 1) await f("https://rpc.example");
    expect(starts).toEqual([0, 250, 500]);
  });
});

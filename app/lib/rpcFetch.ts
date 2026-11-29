/**
 * The browser's fetch for Solana JSON-RPC.
 *
 * The public devnet endpoint allows about 100 requests per 10 seconds per IP (40 per method), and a page here can
 * read a lot at once (a circle's pool, activity, history, draws and winners). web3.js answers each 429 by logging
 * "Server responded with 429. Retrying..." as a console error and retrying. This fetch keeps requests under the limit
 * instead: at most `maxInFlight` at a time and `perSecond` per second, and it retries a 429 quietly after the
 * server's Retry-After (or a growing delay). Only if every retry is refused does web3.js see the 429.
 */
export type GentleFetchOptions = {
  maxInFlight?: number;
  perSecond?: number;
  /** Quiet retries of a 429 before it is handed back. */
  retries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function gentleFetch(base: Fetch, options: GentleFetchOptions = {}): Fetch {
  const maxInFlight = Math.max(1, options.maxInFlight ?? 4);
  const gapMs = 1000 / Math.max(1, options.perSecond ?? 8);
  const retries = Math.max(0, options.retries ?? 4);
  const baseDelayMs = options.baseDelayMs ?? 500;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => Date.now());

  let inFlight = 0;
  let nextStart = 0;
  const waiting: (() => void)[] = [];

  async function acquire(): Promise<void> {
    // A finished request hands its slot straight to the next waiter, so the count never goes over the limit.
    if (inFlight >= maxInFlight) await new Promise<void>((resolve) => waiting.push(resolve));
    else inFlight += 1;
    const t = now();
    const start = Math.max(t, nextStart);
    nextStart = start + gapMs;
    if (start > t) await sleep(start - t);
  }

  function release(): void {
    const next = waiting.shift();
    if (next) next();
    else inFlight -= 1;
  }

  return async (input, init) => {
    for (let attempt = 0; ; attempt += 1) {
      await acquire();
      let res: Response;
      try {
        res = await base(input, init);
      } finally {
        release();
      }
      if (res.status !== 429 || attempt >= retries) return res;
      const retryAfter = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : baseDelayMs * 2 ** attempt);
    }
  };
}

/** The one instance the app's ConnectionProvider uses, shared by every component's reads. */
export const rpcFetch = gentleFetch((input, init) => fetch(input, init));

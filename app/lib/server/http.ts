import { humanizeError, programErrorName } from "../errors";
import { AuthError } from "./pollar";

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

export function fail(status: number, error: string, extra: Record<string, unknown> = {}): Response {
  return json({ ok: false, error, ...extra }, status);
}

export function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

export function clientIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown";
}

export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = (await req.json()) as unknown;
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const PROGRAM_STATUS: Record<string, number> = {
  DrawInProgress: 409,
  PoolFull: 409,
  InsufficientBalance: 400,
  AmountTooSmall: 400,
  SaverNotFound: 404,
  Unauthorized: 403,
  UnallocatedFundsMissing: 409,
};

/** Maps any thrown error to a JSON error response with a human message. */
export function errorResponse(err: unknown): Response {
  if (err instanceof AuthError) return fail(err.status, err.message, { code: err.code });
  const code = programErrorName(err);
  console.error("[luckysave] request failed:", err);
  return fail(code ? (PROGRAM_STATUS[code] ?? 400) : 500, humanizeError(err), code ? { code } : {});
}

/** Simple in-memory sliding-window limiter (per server instance; fine for a demo). */
const buckets = new Map<string, number[]>();

export function rateLimit(key: string, max: number, windowMs: number): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) {
    buckets.set(key, hits);
    return { ok: false, retryAfterSec: Math.ceil((windowMs - (now - hits[0])) / 1000) };
  }
  hits.push(now);
  buckets.set(key, hits);
  return { ok: true, retryAfterSec: 0 };
}

/**
 * POST /api/fair/enter: apply to a grant draw after Google sign-in.
 *   Authorization: Bearer <Pollar access token>   (or body.token)
 *   body (JSON): { draw: string }   the FairDraw address
 *   200 { ok: true, signature, draw, entrant, via: 1, applicants }
 *   4xx/5xx { ok: false, error, code? }   code: a program error name (AlreadyEntered,
 *     FairClosedForEntries, FairFull, RemovedByOrganizer, FairNotOpen), FOREIGN_RELAYER,
 *     FOREIGN_MINT, EXTERNAL_WALLET, RATE_LIMITED, or a Pollar sign-in code
 *
 * The relayer signs enter_fair_draw(entrant) for the signed-in user's own
 * Solana address, which comes only from Pollar's check of the access token:
 * the body cannot name anyone else, so nobody can apply for someone else. The
 * relayer sits in both the `signer` and the `relayer` (co-signer) positions
 * and signs once, paying the fee. The program records such an entry with
 * via = 1 (entered by the relayer), and only accepts it when the draw's
 * relayer is this server's key.
 *
 * Checked before sending, so a refused application costs nothing: the draw
 * exists, uses the app's test dollars and this server's relayer key, is open,
 * its deadline has not passed, it is not full, and the user is neither on the
 * list nor removed by the organizer (the account's list, plus the
 * EntrantRemoved events once that list is full). A user who signed in with
 * their own wallet applies from that wallet instead (the apply blink, or the
 * page, which get the relayer's co-signature from /api/actions/apply).
 *
 * Limits, per server instance: 20 requests a minute per IP (before Pollar is
 * asked), 10 applications per user and 40 per draw every 10 minutes, and 300
 * an hour in total, so one draw cannot use up the relayer's budget.
 */
import { PublicKey } from "@solana/web3.js";
import { isMockMode } from "@/lib/config";
import { buildEnterFairDrawIx, entryProblem, fetchFairDraw, FAIR_VIA_RELAYER, parseFairDrawAddress } from "@/lib/fair";
import { getProgram } from "@/lib/program";
import { sendAndConfirm, serverConnection } from "@/lib/server/chain";
import { getRelayer } from "@/lib/server/env";
import { FAIR_FOREIGN_MINT_MESSAGE, fairErrorResponse, removedWallets, usesAppMint } from "@/lib/server/fair";
import { bearerToken, clientIp, fail, json, rateLimit, readJson, refundRateLimit, requireJson, takeLimits } from "@/lib/server/http";
import { isExternalWallet, verifyPollarUser } from "@/lib/server/pollar";

export const runtime = "nodejs";
export const maxDuration = 60;

const HOUR = 60 * 60_000;

export async function POST(req: Request) {
  const notJson = requireJson(req);
  if (notJson) return notJson;
  if (isMockMode) return fail(503, "Demo mode: this site isn't connected to Solana, so applications can't be sent.", { mock: true });
  const relayer = getRelayer();
  if (!relayer) return fail(503, "The server's relayer key is not configured.");

  const body = await readJson(req);
  if (!body) return fail(400, "Invalid request body.");
  const token = bearerToken(req) ?? (typeof body.token === "string" ? body.token : null);
  if (!token) return fail(401, "Please sign in with Google first.");
  const address = parseFairDrawAddress(body.draw);
  if (!address) return fail(400, "That grant draw address isn't valid.");

  const perIp = rateLimit(`fair-enter-ip:${clientIp(req)}`, 20, 60_000);
  if (!perIp.ok) {
    return fail(429, `Too many requests. Try again in ${perIp.retryAfterSec}s.`, {
      code: "RATE_LIMITED",
      retryAfterSec: perIp.retryAfterSec,
    });
  }

  try {
    // The only source of the applicant's address: the verified sign-in.
    const user = await verifyPollarUser(token);
    if (isExternalWallet(user)) {
      return fail(409, "You signed in with your own wallet, so apply from that wallet.", { code: "EXTERNAL_WALLET" });
    }
    const entrant = new PublicKey(user.solanaAddress);
    if (entrant.equals(relayer.publicKey)) return fail(403, "This account can't apply.", { code: "Unauthorized" });

    const budget = takeLimits([
      { key: `fair-enter:${entrant.toBase58()}`, max: 10, windowMs: 10 * 60_000 },
      { key: `fair-enter-draw:${address.toBase58()}`, max: 40, windowMs: 10 * 60_000 },
      { key: "fair-enter:all", max: 300, windowMs: HOUR },
    ]);
    if (!budget.ok) {
      return fail(429, `Too many applications right now. Try again in ${budget.retryAfterSec}s.`, {
        code: "RATE_LIMITED",
        retryAfterSec: budget.retryAfterSec,
      });
    }
    // Nothing was sent: the attempt costs nothing, so it does not use up the budget.
    const refuse = (res: Response) => {
      budget.keys.forEach(refundRateLimit);
      return res;
    };
    // Neither does a read that fails.
    const read = async <T>(pending: Promise<T>): Promise<T> => {
      try {
        return await pending;
      } catch (err) {
        budget.keys.forEach(refundRateLimit);
        throw err;
      }
    };

    const connection = serverConnection();
    const draw = await read(fetchFairDraw(connection, address));
    if (!draw) return refuse(fail(404, "That grant draw doesn't exist.", { code: "NOT_FOUND" }));
    if (!usesAppMint(draw)) return refuse(fail(409, FAIR_FOREIGN_MINT_MESSAGE, { code: "FOREIGN_MINT" }));
    if (draw.relayer !== relayer.publicKey.toBase58()) {
      return refuse(
        fail(409, "This grant draw doesn't accept Google sign-in through LuckySave. Apply with a Solana wallet instead.", {
          code: "FOREIGN_RELAYER",
        }),
      );
    }
    const problem = entryProblem(draw, entrant.toBase58(), Math.floor(Date.now() / 1000));
    if (problem) {
      const status = problem.code === "RemovedByOrganizer" || problem.code === "Unauthorized" ? 403 : 409;
      return refuse(fail(status, problem.message, { code: problem.code }));
    }
    // Removals after the first 50 are not on the account, and the program would let those wallets back in.
    if ((await read(removedWallets(connection, draw))).has(entrant.toBase58())) {
      return refuse(
        fail(403, "The organizer removed this account from this grant draw, so it can't apply again.", { code: "RemovedByOrganizer" }),
      );
    }

    // The relayer is both the signer (via = 1) and the draw's co-signer: one signature, and it pays the fee.
    const ix = await buildEnterFairDrawIx(getProgram(connection), { signer: relayer.publicKey, draw, entrant });
    let signature: string;
    try {
      signature = await sendAndConfirm(connection, [ix], [relayer]);
    } catch (err) {
      budget.keys.forEach(refundRateLimit);
      throw err;
    }
    return json({
      ok: true,
      signature,
      draw: draw.address,
      entrant: entrant.toBase58(),
      via: FAIR_VIA_RELAYER,
      applicants: draw.entrants.length + 1,
    });
  } catch (err) {
    return fairErrorResponse(err);
  }
}

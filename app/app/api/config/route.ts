/**
 * GET /api/config: this deployment's public settings, for the browser.
 *
 * Only public values: the relayer's PUBLIC key (derived from
 * RELAYER_SECRET_KEY, which never leaves the server), the program id, the
 * USDC mint and the featured circle. /circles/new uses the relayer key as the
 * new circle's relayer, so Google-login savers can join it.
 */
import { config, isMockMode } from "@/lib/config";
import { CLUSTER } from "@/lib/constants";
import { POOL_ADDRESS, POOL_ID, PROGRAM_ID } from "@/lib/program";
import { getRelayer } from "@/lib/server/env";

export const runtime = "nodejs";

export function GET() {
  const relayer = getRelayer();
  return Response.json(
    {
      ok: true,
      mock: isMockMode,
      cluster: CLUSTER,
      programId: PROGRAM_ID.toBase58(),
      usdcMint: config.usdcMint,
      featuredPoolId: POOL_ID.toString(),
      featuredPool: POOL_ADDRESS.toBase58(),
      relayer: relayer ? relayer.publicKey.toBase58() : null,
    },
    { headers: { "cache-control": "public, max-age=60, s-maxage=60" } },
  );
}

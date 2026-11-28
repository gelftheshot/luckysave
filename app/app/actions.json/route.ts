/**
 * GET /actions.json: tells blink clients which site URLs are Solana Actions.
 * /c/<id> maps to /api/actions/join?pool=<id>, and /api/actions/** maps to
 * itself. Served from a route (not public/) so it carries the CORS headers
 * the spec requires.
 */
import { ACTIONS_JSON, actionJson, actionOptions } from "@/lib/actions/spec";

export function GET() {
  return actionJson(ACTIONS_JSON, { cache: "public, max-age=300, s-maxage=300" });
}

export function OPTIONS() {
  return actionOptions();
}

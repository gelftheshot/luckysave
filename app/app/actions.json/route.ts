/**
 * GET /actions.json: tells blink clients which site URLs are Solana Actions.
 * /grants/<address> maps to /api/actions/apply?draw=<address> (apply for a
 * grant), /c/<id> maps to /api/actions/join?pool=<id>, and /api/actions/**
 * maps to itself. Served from a route (not public/) so it carries the CORS
 * headers the spec requires.
 */
import type { ActionsJson } from "@solana/actions";
import { APPLY_ACTIONS_RULE } from "@/lib/actions/apply";
import { ACTIONS_JSON, actionJson, actionOptions } from "@/lib/actions/spec";

/** The grant rule first: rules are matched in order, and the idempotent /api/actions/** rule stays last. */
const RULES: ActionsJson = { rules: [APPLY_ACTIONS_RULE, ...ACTIONS_JSON.rules] };

export function GET() {
  return actionJson(RULES, { cache: "public, max-age=300, s-maxage=300" });
}

export function OPTIONS() {
  return actionOptions();
}

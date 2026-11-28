import { describe, expect, it } from "vitest";
import { ACTIONS_JSON, actionJson } from "./spec";
import {
  blinkApiUrl,
  circleUrl,
  dialToUrl,
  shareMessage,
  shareOnWhatsAppUrl,
  shareOnXUrl,
  solanaActionUrl,
} from "./urls";

const ORIGIN = "https://luckysave.example";

describe("blink links", () => {
  it("builds the Action API URL for a circle", () => {
    expect(blinkApiUrl(ORIGIN, BigInt(7))).toBe("https://luckysave.example/api/actions/join?pool=7");
    expect(blinkApiUrl(`${ORIGIN}/`, "42")).toBe("https://luckysave.example/api/actions/join?pool=42");
    expect(circleUrl(`${ORIGIN}//`, 7)).toBe("https://luckysave.example/c/7");
    expect(solanaActionUrl(blinkApiUrl(ORIGIN, 7))).toBe(
      "solana-action:https://luckysave.example/api/actions/join?pool=7",
    );
  });

  it("builds the dial.to devnet link with a URL-encoded action", () => {
    const url = dialToUrl(blinkApiUrl(ORIGIN, 7));
    expect(url).toBe(
      "https://dial.to/?action=solana-action:https%3A%2F%2Fluckysave.example%2Fapi%2Factions%2Fjoin%3Fpool%3D7&cluster=devnet",
    );
    // A blink client reads `action` back as the exact solana-action: URL.
    const parsed = new URL(url);
    expect(parsed.searchParams.get("action")).toBe("solana-action:https://luckysave.example/api/actions/join?pool=7");
    expect(parsed.searchParams.get("cluster")).toBe("devnet");
  });

  it("builds X and WhatsApp share links", () => {
    const link = circleUrl(ORIGIN, 7);
    const text = shareMessage(7);
    expect(text).toContain("Join Circle #7 on LuckySave");
    expect(shareMessage("15424965880289153162", "Study Group Savers")).toContain("Join Study Group Savers on LuckySave");
    expect(shareMessage(7, "  ")).toContain("Join Circle #7");
    for (const t of [text, shareMessage(7, "Family")]) expect(t).not.toMatch(/never lose|every cent|every week/i);

    const x = new URL(shareOnXUrl(link, text));
    expect(x.origin + x.pathname).toBe("https://x.com/intent/tweet");
    expect(x.searchParams.get("text")).toBe(text);
    expect(x.searchParams.get("url")).toBe(link);

    const wa = new URL(shareOnWhatsAppUrl(link, text));
    expect(wa.origin + wa.pathname).toBe("https://wa.me/");
    expect(wa.searchParams.get("text")).toBe(`${text} ${link}`);
    expect(shareOnWhatsAppUrl(link, "a b")).toContain("text=a%20b%20https");
  });
});

/** Dialect's mapping (blinks-core BlinksURLMapper) for relative rules, used to check our actions.json. */
function mapWithRules(siteUrl: string): string | null {
  const url = new URL(siteUrl);
  for (const rule of ACTIONS_JSON.rules) {
    const pattern = new RegExp(`^${rule.pathPattern.replace(/\*\*/g, "(.*)").replace(/\/(\*)/g, "/([^/]+)")}$`);
    const match = url.pathname.match(pattern);
    if (!match) continue;
    let mapped = rule.apiPath;
    for (const group of match.slice(1)) mapped = mapped.replace(/\*+/, group);
    return `${url.origin}${mapped}${url.search}`;
  }
  return null;
}

describe("actions.json", () => {
  it("maps circle links to the join action and passes the API through", () => {
    expect(mapWithRules(circleUrl(ORIGIN, 7))).toBe(blinkApiUrl(ORIGIN, 7));
    expect(mapWithRules(`${ORIGIN}/api/actions/join?pool=7&amount=5`)).toBe(`${ORIGIN}/api/actions/join?pool=7&amount=5`);
    expect(mapWithRules(`${ORIGIN}/app`)).toBeNull();
    expect(mapWithRules(`${ORIGIN}/c/7/extra`)).toBeNull();
  });

  it("uses relative apiPaths (clients drop the query of absolute ones)", () => {
    for (const rule of ACTIONS_JSON.rules) {
      expect(rule.apiPath.startsWith("/")).toBe(true);
      expect(rule.pathPattern.startsWith("/")).toBe(true);
    }
  });

  it("is served as JSON with Access-Control-Allow-Origin: *", async () => {
    const res = actionJson(ACTIONS_JSON);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({
      rules: [
        { pathPattern: "/c/*", apiPath: "/api/actions/join?pool=*" },
        { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" },
      ],
    });
  });
});

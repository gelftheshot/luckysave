import { describe, expect, it } from "vitest";
import { ACTIONS_JSON, actionJson } from "./spec";
import * as urls from "./urls";
import {
  blinkApiUrl,
  circleUrl,
  LIVE_ORIGIN,
  matchActionsRule,
  publicOrigin,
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

  it("sends nobody to a third-party blink viewer", () => {
    // dial.to answered 403 for this Action, so the app draws the Blink itself (components/BlinkPreview).
    expect(Object.keys(urls)).not.toContain("dialToUrl");
    const link = circleUrl(ORIGIN, 7);
    for (const url of [shareOnXUrl(link, "hi"), shareOnWhatsAppUrl(link, "hi"), blinkApiUrl(ORIGIN, 7)]) {
      expect(url).not.toMatch(/dial\.to|dialect/i);
    }
  });
});

describe("publicOrigin", () => {
  it("uses the production host when there is one", () => {
    expect(publicOrigin("luckysave-lovat.vercel.app")).toBe("https://luckysave-lovat.vercel.app");
    expect(publicOrigin(" LuckySave.Example ")).toBe("https://luckysave.example");
    expect(publicOrigin("https://luckysave.example/")).toBe("https://luckysave.example");
  });

  it("falls back to the live site for a missing or odd value", () => {
    expect(LIVE_ORIGIN).toBe("https://luckysave-lovat.vercel.app");
    for (const raw of [undefined, null, "", "   ", "localhost", "not a host", "evil.example/path", "javascript:alert(1)"]) {
      expect(publicOrigin(raw)).toBe(LIVE_ORIGIN);
    }
  });

  it("makes a circle link a phone can open", () => {
    expect(circleUrl(publicOrigin(undefined), "14404972323098870850")).toBe(
      "https://luckysave-lovat.vercel.app/c/14404972323098870850",
    );
  });
});

describe("actions.json", () => {
  const map = (siteUrl: string) => matchActionsRule(siteUrl, ACTIONS_JSON.rules)?.apiUrl ?? null;

  it("maps circle links to the join action and passes the API through", () => {
    expect(map(circleUrl(ORIGIN, 7))).toBe(blinkApiUrl(ORIGIN, 7));
    expect(map(`${ORIGIN}/api/actions/join?pool=7&amount=5`)).toBe(`${ORIGIN}/api/actions/join?pool=7&amount=5`);
    expect(map(`${ORIGIN}/app`)).toBeNull();
    expect(map(`${ORIGIN}/c/7/extra`)).toBeNull();
    expect(map(`${ORIGIN}/c/`)).toBeNull();
  });

  it("says which rule matched", () => {
    const match = matchActionsRule(circleUrl(ORIGIN, "14404972323098870850"), ACTIONS_JSON.rules);
    expect(match?.rule).toEqual({ pathPattern: "/c/*", apiPath: "/api/actions/join?pool=*" });
    expect(match?.apiUrl).toBe(blinkApiUrl(ORIGIN, "14404972323098870850"));
  });

  it("keeps an absolute apiPath as it is and skips broken rules", () => {
    const rules = [
      { pathPattern: "/(", apiPath: "/never" },
      { pathPattern: "/x/*", apiPath: "https://api.example/act/*" },
    ];
    expect(matchActionsRule(`${ORIGIN}/x/9?ref=1`, rules)?.apiUrl).toBe("https://api.example/act/9");
    expect(matchActionsRule("not a url", rules)).toBeNull();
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

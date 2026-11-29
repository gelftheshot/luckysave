import { existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import data from "./voice-explainers.json";

describe("voice explainers", () => {
  it("has one language per entry and a generated recording for each", () => {
    const langs = data.explainers.map((e) => e.lang);
    expect(new Set(langs).size).toBe(langs.length);
    for (const e of data.explainers) {
      expect(e.label.length).toBeGreaterThan(0);
      expect(e.text).toContain("LuckySave");
      const file = fileURLToPath(new URL(`../public/voice/${e.lang}.mp3`, import.meta.url));
      expect(existsSync(file), `public/voice/${e.lang}.mp3`).toBe(true);
      expect(statSync(file).size).toBeGreaterThan(50_000);
    }
  });
});

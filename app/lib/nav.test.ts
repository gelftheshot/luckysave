import { describe, expect, it } from "vitest";
import { isNavItemActive, pathMatches, SITE_NAV } from "./nav";

const item = (label: string) => SITE_NAV.find((i) => i.label === label)!;
const activeOn = (pathname: string) => SITE_NAV.filter((i) => isNavItemActive(i, pathname)).map((i) => i.label);

describe("site navigation", () => {
  it("lists the five sections in order", () => {
    expect(SITE_NAV.map((i) => [i.label, i.href])).toEqual([
      ["Save", "/app"],
      ["Circles", "/circles"],
      ["Grants", "/grants"],
      ["Winners", "/winners"],
      ["Try to cheat", "/try-to-cheat"],
    ]);
  });

  it("matches a path and the pages below it, not other paths that share its first letters", () => {
    expect(pathMatches("/c/14404972323098870850", "/c")).toBe(true);
    expect(pathMatches("/circles", "/c")).toBe(false);
    expect(pathMatches("/grants/42", "/grants")).toBe(true);
    expect(pathMatches("/apple-icon.png", "/app")).toBe(false);
  });

  it("marks exactly one section as current on each page", () => {
    expect(activeOn("/app")).toEqual(["Save"]);
    expect(activeOn("/live")).toEqual(["Save"]);
    expect(activeOn("/circles/new")).toEqual(["Circles"]);
    expect(activeOn("/c/14404972323098870850/draws/3")).toEqual(["Circles"]);
    expect(activeOn("/grants")).toEqual(["Grants"]);
    expect(activeOn("/draws/12")).toEqual(["Winners"]);
    expect(activeOn("/try-to-cheat")).toEqual(["Try to cheat"]);
  });

  it("marks nothing on the home page", () => {
    expect(activeOn("/")).toEqual([]);
    expect(isNavItemActive(item("Save"), "/")).toBe(false);
  });
});

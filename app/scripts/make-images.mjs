#!/usr/bin/env node
// Renders LuckySave's static images with next/og (satori), so their text follows the copy rules in docs/STORY.md
// ("What we do not claim"): no "never lose a cent", no "weekly".
//
//   node scripts/make-images.mjs --fonts <dir with Geist-Regular.ttf, Geist-SemiBold.ttf and Geist-Bold.ttf> [--out <dir>]
//
// --out writes the files under another directory (same relative paths), to preview them first.
// Geist (SIL Open Font License) is the site's font. To get the files:
//   npm pack geist@1.3.1 && tar -xzf geist-1.3.1.tgz   ->   package/dist/fonts/geist-sans/
//
// Writes:
//   app/favicon.ico              32x32 "L" tile (a PNG inside an ICO container)
//   app/icon.png                 64x64 "L" tile
//   app/apple-icon.png           180x180 "L" tile
//   public/og.png                1200x630 link preview for the site (layout.tsx openGraph/twitter)
//   public/blinks/luckysave-join.png   1024x1024 blink card image (lib/actions/join.ts BLINK_ICON_PATH)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createElement as h } from "react";

const { values } = parseArgs({ options: { fonts: { type: "string" }, out: { type: "string" } } });
if (!values.fonts) {
  console.error("Usage: node scripts/make-images.mjs --fonts <dir with Geist-Regular.ttf, Geist-SemiBold.ttf, Geist-Bold.ttf>");
  process.exit(1);
}
const og = await import("next/og.js");
const ImageResponse = og.ImageResponse ?? og.default?.ImageResponse;

const APP = values.out ?? fileURLToPath(new URL("..", import.meta.url));
const font = (file, weight) => ({ name: "Geist", data: readFileSync(join(values.fonts, file)), weight, style: "normal" });
const fonts = [font("Geist-Regular.ttf", 400), font("Geist-SemiBold.ttf", 600), font("Geist-Bold.ttf", 700)];

const BRAND = "#0b6e57";
const BRAND_DEEP = "#064e3e";
const GOLD = "#f5bd4f";
const INK = "#0f1f1c";

async function render(element, width, height) {
  const res = new ImageResponse(element, { width, height, fonts });
  return Buffer.from(await res.arrayBuffer());
}

/** The "L" tile from the site header: white L on brand green, or green on white. */
function tile(size, { inverted = false } = {}) {
  return h(
    "div",
    {
      style: {
        width: size,
        height: size,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: Math.round(size * 0.24),
        background: inverted ? "#ffffff" : BRAND,
        color: inverted ? BRAND : "#ffffff",
        fontSize: Math.round(size * 0.62),
        fontWeight: 700,
        lineHeight: 1,
      },
    },
    "L",
  );
}

/** A 1-image ICO file holding a PNG (supported by every current browser). */
function icoFromPng(png, size) {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(1, 4); // one image
  header.writeUInt8(size >= 256 ? 0 : size, 6);
  header.writeUInt8(size >= 256 ? 0 : size, 7);
  header.writeUInt8(0, 8); // no palette
  header.writeUInt8(0, 9);
  header.writeUInt16LE(1, 10); // planes
  header.writeUInt16LE(32, 12); // bits per pixel
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(22, 18); // offset of the PNG
  return Buffer.concat([header, png]);
}

function pill(text, { gold = false, fontSize }) {
  return h(
    "div",
    {
      style: {
        display: "flex",
        padding: `${Math.round(fontSize * 0.55)}px ${Math.round(fontSize * 1.1)}px`,
        borderRadius: 999,
        background: gold ? GOLD : "rgba(255,255,255,0.14)",
        border: gold ? "none" : "2px solid rgba(255,255,255,0.28)",
        color: gold ? INK : "#ffffff",
        fontSize,
        fontWeight: 600,
      },
    },
    text,
  );
}

function coin(size, top, left) {
  return h(
    "div",
    {
      style: {
        position: "absolute",
        top,
        left,
        width: size,
        height: size,
        borderRadius: size,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundImage: "radial-gradient(circle at 35% 30%, #ffe3a1 0%, #f5bd4f 45%, #c98a1c 100%)",
        border: `${Math.round(size * 0.05)}px solid #e0a63a`,
        color: "#8a5a0c",
        fontSize: Math.round(size * 0.55),
        fontWeight: 700,
      },
    },
    "$",
  );
}

function card({ width, headlineSize, lines, sub, pills, small, coins }) {
  const pad = Math.round(width * 0.075);
  return h(
    "div",
    {
      style: {
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: pad,
        backgroundImage: `linear-gradient(160deg, ${BRAND} 0%, ${BRAND_DEEP} 100%)`,
        color: "#ffffff",
        fontFamily: "Geist",
        position: "relative",
      },
    },
    ...coins.map((c) => coin(c.size, c.top, c.left)),
    h(
      "div",
      { style: { display: "flex", alignItems: "center", gap: Math.round(headlineSize * 0.3) } },
      tile(Math.round(headlineSize * 1.05), { inverted: true }),
      h("div", { style: { fontSize: Math.round(headlineSize * 0.62), fontWeight: 700 } }, "LuckySave"),
    ),
    h(
      "div",
      { style: { display: "flex", flexDirection: "column" } },
      ...lines.map((text, i) =>
        h(
          "div",
          {
            style: {
              fontSize: headlineSize,
              fontWeight: 700,
              lineHeight: 1.08,
              letterSpacing: -1.5,
              color: i === lines.length - 1 ? GOLD : "#ffffff",
            },
          },
          text,
        ),
      ),
      h(
        "div",
        {
          style: {
            marginTop: Math.round(headlineSize * 0.45),
            fontSize: Math.round(headlineSize * 0.36),
            lineHeight: 1.35,
            color: "rgba(255,255,255,0.86)",
            maxWidth: width - pad * 2,
          },
        },
        sub,
      ),
    ),
    h(
      "div",
      { style: { display: "flex", flexDirection: "column", gap: Math.round(headlineSize * 0.3) } },
      h(
        "div",
        { style: { display: "flex", flexWrap: "wrap", gap: Math.round(headlineSize * 0.22) } },
        ...pills.map((p, i) => pill(p, { gold: i === 0, fontSize: Math.round(headlineSize * 0.3) })),
      ),
      h("div", { style: { fontSize: Math.round(headlineSize * 0.24), color: "rgba(255,255,255,0.7)" } }, small),
    ),
  );
}

const HEADLINE = ["Save in dollars.", "Withdraw anytime.", "Win prizes."];
const SMALL = "Solana devnet demo with test dollars. Prizes come only from interest; on devnet a sponsor funds them.";

const files = [
  ["app/favicon.ico", async () => icoFromPng(await render(tile(32), 32, 32), 32)],
  ["app/icon.png", () => render(tile(64), 64, 64)],
  ["app/apple-icon.png", () => render(tile(180), 180, 180)],
  [
    "public/og.png",
    () =>
      render(
        card({
          width: 1200,
          height: 630,
          headlineSize: 60,
          lines: HEADLINE,
          sub: "Prize-linked savings on Solana. Deposits are never used for prizes.",
          pills: ["Re-check every draw", "From 1 USDC", "Google sign-in or Phantom"],
          small: SMALL,
          coins: [
            { size: 200, top: 70, left: 910 },
            { size: 130, top: 235, left: 1010 },
          ],
        }),
        1200,
        630,
      ),
  ],
  [
    "public/blinks/luckysave-join.png",
    () =>
      render(
        card({
          width: 1024,
          height: 1024,
          headlineSize: 92,
          lines: HEADLINE,
          sub: "Prize-linked savings on Solana. Join a circle in one click; deposits are never used for prizes.",
          pills: ["Withdraw anytime", "From 1 USDC", "Re-check every draw"],
          small: SMALL,
          coins: [
            { size: 170, top: 45, left: 790 },
            { size: 115, top: 70, left: 655 },
            { size: 80, top: 170, left: 885 },
          ],
        }),
        1024,
        1024,
      ),
  ],
];

for (const [path, make] of files) {
  const data = await make();
  mkdirSync(dirname(join(APP, path)), { recursive: true });
  writeFileSync(join(APP, path), data);
  console.log(`${path}  ${data.length} bytes`);
}

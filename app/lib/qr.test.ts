import qrcode from "qrcode-generator";
import { describe, expect, it } from "vitest";
import { qrMatrix, qrSvg, qrSvgFile, QR_QUIET_ZONE, svgDataUrl } from "./qr";

const JOIN_LINK = "https://luckysave-lovat.vercel.app/c/14404972323098870850";

/** Paints the path's rectangles (`M x y h w v1 h-w z`) back onto a grid. */
function paint(size: number, path: string): boolean[][] {
  const grid = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const re = /M(\d+) (\d+)h(\d+)v1h-(\d+)z/g;
  let consumed = 0;
  for (let m = re.exec(path); m; m = re.exec(path)) {
    const [x, y, w, back] = m.slice(1).map(Number);
    expect(back).toBe(w);
    for (let i = 0; i < w; i++) {
      expect(grid[y][x + i]).toBe(false); // runs never overlap
      grid[y][x + i] = true;
    }
    consumed += m[0].length;
  }
  expect(consumed).toBe(path.length); // nothing but rectangles
  return grid;
}

/** A finder pattern: a 7x7 dark ring, a light ring, then a dark 3x3 centre. */
function isFinder(matrix: boolean[][], top: number, left: number): boolean {
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 7; c++) {
      const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      if (matrix[top + r][left + c] !== (ring !== 2)) return false;
    }
  }
  return true;
}

describe("qrMatrix", () => {
  it("encodes a circle's join link in a small, square code with its three finder patterns", () => {
    const matrix = qrMatrix(JOIN_LINK);
    const n = matrix.length;
    // 58 bytes at level M fit version 4 (33 x 33), which phones read easily off a screen.
    expect(n).toBe(33);
    expect(matrix.every((row) => row.length === n)).toBe(true);
    expect(isFinder(matrix, 0, 0)).toBe(true);
    expect(isFinder(matrix, 0, n - 7)).toBe(true);
    expect(isFinder(matrix, n - 7, 0)).toBe(true);
    expect(isFinder(matrix, n - 7, n - 7)).toBe(false);
  });

  it("is deterministic and depends on the text", () => {
    expect(qrMatrix(JOIN_LINK)).toEqual(qrMatrix(JOIN_LINK));
    expect(qrMatrix(JOIN_LINK)).not.toEqual(qrMatrix(`${JOIN_LINK}1`));
  });

  it("stores non-ASCII text as UTF-8 bytes", () => {
    /** The library's own code for `binary`, one byte per character. */
    const raw = (binary: string) => {
      const qr = qrcode(0, "M");
      qr.addData(binary, "Byte");
      qr.make();
      const n = qr.getModuleCount();
      return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
    };
    // "é" is two bytes in UTF-8 (C3 A9), not the single Latin-1 byte E9 the library would store by default.
    expect(qrMatrix("café")).toEqual(raw("cafÃ©"));
    expect(qrMatrix("café")).not.toEqual(raw("café"));
    expect(qrMatrix(JOIN_LINK)).toEqual(raw(JOIN_LINK));
  });
});

describe("qrSvg", () => {
  it("draws exactly the dark modules, inside the quiet zone", () => {
    const matrix = qrMatrix(JOIN_LINK);
    const svg = qrSvg(JOIN_LINK);
    expect(svg.size).toBe(matrix.length + 2 * QR_QUIET_ZONE);
    const grid = paint(svg.size, svg.path);
    for (let y = 0; y < svg.size; y++) {
      for (let x = 0; x < svg.size; x++) {
        const inside = y >= QR_QUIET_ZONE && x >= QR_QUIET_ZONE && y < svg.size - QR_QUIET_ZONE && x < svg.size - QR_QUIET_ZONE;
        const dark = inside && matrix[y - QR_QUIET_ZONE][x - QR_QUIET_ZONE];
        expect(grid[y][x]).toBe(dark);
      }
    }
  });

  it("merges each row's neighbouring dark modules into one rectangle", () => {
    // The top row of a code starts with the finder pattern's 7 dark modules.
    expect(qrSvg(JOIN_LINK, { margin: 0 }).path.startsWith("M0 0h7v1h-7z")).toBe(true);
  });
});

describe("qrSvgFile", () => {
  it("is a standalone SVG with a white background and an escaped title", () => {
    const svg = qrSvg("hi");
    const file = qrSvgFile(svg, { title: 'Join "A & B" <now>', color: "#0f1f1c" });
    expect(file.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(file).toContain(`viewBox="0 0 ${svg.size} ${svg.size}"`);
    expect(file).toContain('fill="#ffffff"');
    expect(file).toContain(`<path d="${svg.path}" fill="#0f1f1c"/>`);
    expect(file).toContain("<title>Join &#34;A &#38; B&#34; &#60;now&#62;</title>");
    expect(qrSvgFile(svg, { color: "red;stroke:url(x)" })).toContain('fill="#000000"');
  });

  it("becomes a data URL that decodes back to the file", () => {
    const file = qrSvgFile(qrSvg("hi"));
    const url = svgDataUrl(file);
    expect(url.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(decodeURIComponent(url.slice(url.indexOf(",") + 1))).toBe(file);
  });
});

// news-image-20261204 — "The Daily Meridian", Friday 4 December 2026.
//
// This program DRAWS the whole front page from code and writes it as
// entry.png: a masthead naming the day, and four flat editorial
// illustrations, each with a caption, covering the day's four biggest
// stories as reported on 4 December 2026. No network, no dependencies,
// no image files: the pixels come from the drawing routines below, and
// the PNG bytes come from the encoder at the bottom of this file, so
// every run writes identical bytes.
//
// Stories (all first reported on 4 December 2026):
//   HORMUZ   — the US naval blockade of Iran turns back 163 ships;
//              tanker blasts are reported in the Strait of Hormuz.
//   CARACAS  — exiled opposition leader Edmundo Gonzalez returns to
//              Venezuela after Maduro's removal; crowds chant for votes.
//   BERLIN   — Germany summons Russia's envoy and pledges more IRIS-T
//              missiles after a drone strike damaged its Kyiv embassy.
//   WASHINGTON — the US Senate grills Nvidia chief Jensen Huang, and
//              the big tech firms warn AI could break encryption.
// Also today (ticker): India raises rates to 6%; Mexico arrests 13
// officials; the strongest El Nino since 1950; oil falls, gold rises.

import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

// ---------------------------------------------------------------- canvas

const W = 1024;
const H = 1024;

// RGBA pixel buffer, row-major.
const px = new Uint8Array(W * H * 4);

type RGB = [number, number, number];

function setPixel(x: number, y: number, c: RGB): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 4;
  px[i] = c[0];
  px[i + 1] = c[1];
  px[i + 2] = c[2];
  px[i + 3] = 255;
}

function fillRect(x: number, y: number, w: number, h: number, c: RGB): void {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(W, Math.ceil(x + w));
  const y1 = Math.min(H, Math.ceil(y + h));
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) setPixel(xx, yy, c);
  }
}

function fillCircle(cx: number, cy: number, r: number, c: RGB): void {
  const rr = Math.max(0, Math.floor(r));
  for (let dy = -rr; dy <= rr; dy++) {
    const dx = Math.floor(Math.sqrt(Math.max(0, rr * rr - dy * dy)));
    for (let xx = cx - dx; xx <= cx + dx; xx++) setPixel(xx, cy + dy, c);
  }
}

function fillEllipse(cx: number, cy: number, rx: number, ry: number, c: RGB): void {
  const rxi = Math.max(1, Math.floor(rx));
  const ryi = Math.max(1, Math.floor(ry));
  for (let dy = -ryi; dy <= ryi; dy++) {
    const t = 1 - (dy * dy) / (ryi * ryi);
    const dx = Math.floor(rxi * Math.sqrt(Math.max(0, t)));
    for (let xx = cx - dx; xx <= cx + dx; xx++) setPixel(xx, cy + dy, c);
  }
}

// Filled polygon, scanline fill. Points are [x, y] pairs.
function polygon(points: Array<[number, number]>, c: RGB): void {
  let minY = H;
  let maxY = 0;
  for (const [, y] of points) {
    minY = Math.min(minY, Math.floor(y));
    maxY = Math.max(maxY, Math.ceil(y));
  }
  for (let y = Math.max(0, minY); y < Math.min(H, maxY); y++) {
    const xs: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const [x0, y0] = points[i];
      const [x1, y1] = points[(i + 1) % points.length];
      if (y0 === y1) continue;
      // Half-open edge rule so shared vertices are not double counted.
      if ((y >= Math.min(y0, y1) && y < Math.max(y0, y1))) {
        xs.push(x0 + ((y - y0) * (x1 - x0)) / (y1 - y0));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil(xs[k]));
      const xb = Math.min(W - 1, Math.floor(xs[k + 1]));
      for (let x = xa; x <= xb; x++) setPixel(x, y, c);
    }
  }
}

// Thick straight line, drawn as a chain of filled circles.
function thickLine(x0: number, y0: number, x1: number, y1: number, w: number, c: RGB): void {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  const r = Math.max(1, Math.floor(w / 2));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    fillCircle(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), r, c);
  }
}

// A star burst (explosion flash): alternating outer/inner points.
function starBurst(cx: number, cy: number, rOuter: number, rInner: number, points: number, c: RGB): void {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? rOuter : rInner;
    const a = (i * Math.PI) / points - Math.PI / 2;
    pts.push([Math.round(cx + r * Math.cos(a)), Math.round(cy + r * Math.sin(a))]);
  }
  polygon(pts, c);
}

// Horizontal band fill (a cheap flat "gradient" of solid stripes).
function bands(x: number, y: number, w: number, h: number, colors: RGB[]): void {
  const n = colors.length;
  for (let i = 0; i < n; i++) {
    const y0 = y + Math.floor((i * h) / n);
    const y1 = y + Math.floor(((i + 1) * h) / n);
    fillRect(x, y0, w, y1 - y0, colors[i]);
  }
}

// ------------------------------------------------------------------ font
//
// A 5x7 pixel font, drawn from '#' cells. Only capitals, digits and the
// punctuation the page needs are defined; every word on the page is set
// in capitals, which also keeps headlines legible at small sizes.

const FONT: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  ",": ["00000", "00000", "00000", "00000", "01100", "00100", "01000"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
  ";": ["00000", "01100", "01100", "00000", "01100", "00100", "01000"],
  "'": ["00100", "00100", "01000", "00000", "00000", "00000", "00000"],
  "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
  "?": ["01110", "10001", "00001", "00010", "00100", "00000", "00100"],
  "-": ["00000", "00000", "00000", "01110", "00000", "00000", "00000"],
  "&": ["01100", "10010", "10100", "01000", "10101", "10010", "01101"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  "(": ["00010", "00100", "01000", "01000", "01000", "00100", "00010"],
  ")": ["01000", "00100", "00010", "00010", "00010", "00100", "01000"],
  "%": ["11001", "11010", "00010", "00100", "01000", "01011", "10011"],
  $: ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
  "*": ["00000", "10101", "01110", "11111", "01110", "10101", "00000"],
  "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"],
  "=": ["00000", "00000", "11111", "00000", "11111", "00000", "00000"],
  '"': ["01010", "01010", "01010", "00000", "00000", "00000", "00000"],
  "\u2022": ["00000", "00000", "01110", "01110", "01110", "00000", "00000"],
};

const GLYPH_W = 5;
const GLYPH_H = 7;

// Width in pixels of a string at a given scale (one blank column between glyphs).
function textWidth(s: string, scale: number): number {
  if (s.length === 0) return 0;
  return s.length * (GLYPH_W + 1) * scale - scale;
}

function drawText(s: string, x: number, y: number, scale: number, c: RGB): void {
  let cx = Math.round(x);
  const cy = Math.round(y);
  for (const ch of s) {
    const glyph = FONT[ch];
    if (glyph) {
      for (let row = 0; row < GLYPH_H; row++) {
        for (let col = 0; col < GLYPH_W; col++) {
          if (glyph[row][col] === "1") {
            fillRect(cx + col * scale, cy + row * scale, scale, scale, c);
          }
        }
      }
    }
    cx += (GLYPH_W + 1) * scale;
  }
}

function drawTextCentered(s: string, cx: number, y: number, scale: number, c: RGB): void {
  drawText(s, cx - Math.floor(textWidth(s, scale) / 2), y, scale, c);
}

// Split a string into lines of at most maxChars characters, on word breaks.
function wrapLines(s: string, maxChars: number): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur === "" ? w : cur + " " + w;
    if (next.length <= maxChars) {
      cur = next;
    } else {
      if (cur !== "") lines.push(cur);
      cur = w;
    }
  }
  if (cur !== "") lines.push(cur);
  return lines;
}

// ---------------------------------------------------------------- palette

const PAPER: RGB = [246, 241, 231];
const INK: RGB = [29, 43, 69];
const NAVY: RGB = [31, 42, 68];
const NAVY_DARK: RGB = [22, 35, 58];
const WHITE: RGB = [246, 241, 231];
const RED: RGB = [179, 55, 47];
const GOLD: RGB = [217, 164, 65];

// ------------------------------------------------------------- panel art
//
// Each panel draws into a box (x, y, w, h) that holds the illustration
// only; the caption bar is drawn over its bottom edge by drawPanel().
// All shapes are flat editorial silhouettes — symbolic, no real person
// is depicted anywhere on the page.

function drawHormuz(x: number, y: number, w: number, h: number): void {
  // Night over the Strait of Hormuz: dark sky, a tanker under fire,
  // a grey warship holding the blockade line.
  const skyH = Math.floor(h * 0.62);
  bands(x, y, w, skyH, [
    [26, 43, 74],
    [22, 37, 64],
    [18, 31, 54],
  ]);
  fillRect(x, y + skyH, w, h - skyH, [16, 28, 50]);
  // Horizon glow.
  fillRect(x, y + skyH - 3, w, 3, [44, 74, 115]);
  // Stars (fixed positions, no randomness).
  const stars: Array<[number, number]> = [
    [0.08, 0.1], [0.2, 0.06], [0.35, 0.14], [0.48, 0.07], [0.62, 0.12],
    [0.74, 0.05], [0.86, 0.11], [0.94, 0.2], [0.12, 0.28], [0.55, 0.24],
    [0.68, 0.3], [0.3, 0.32], [0.9, 0.36], [0.42, 0.18],
  ];
  for (const [fx, fy] of stars) {
    fillRect(x + Math.floor(fx * w), y + Math.floor(fy * h), 3, 3, [220, 228, 240]);
  }
  // Moon.
  fillCircle(x + Math.floor(w * 0.84), y + Math.floor(h * 0.16), 16, [232, 226, 205]);
  fillCircle(x + Math.floor(w * 0.84) - 5, y + Math.floor(h * 0.16) - 3, 12, [26, 43, 74]);
  // Explosion bursts over the tanker.
  const ex = x + Math.floor(w * 0.34);
  const ey = y + Math.floor(h * 0.34);
  starBurst(ex, ey, 34, 14, 8, [240, 138, 36]);
  starBurst(ex, ey, 20, 8, 8, [247, 201, 72]);
  fillCircle(ex, ey, 8, [255, 236, 160]);
  const ex2 = x + Math.floor(w * 0.52);
  const ey2 = y + Math.floor(h * 0.26);
  starBurst(ex2, ey2, 22, 9, 7, [240, 138, 36]);
  fillCircle(ex2, ey2, 6, [247, 201, 72]);
  // (No smoke: the bursts alone read cleanly as explosions.)
  // Tanker: hull, containers, bridge tower.
  const seaY = y + skyH;
  const hullY = seaY + Math.floor((h - skyH) * 0.42);
  fillRect(x + Math.floor(w * 0.06), hullY, Math.floor(w * 0.52), 26, [11, 21, 38]);
  polygon(
    [
      [x + Math.floor(w * 0.06), hullY + 26],
      [x + Math.floor(w * 0.58), hullY + 26],
      [x + Math.floor(w * 0.54), hullY + 40],
      [x + Math.floor(w * 0.1), hullY + 40],
    ],
    [11, 21, 38],
  );
  fillRect(x + Math.floor(w * 0.1), hullY - 16, 34, 16, [122, 74, 43]);
  fillRect(x + Math.floor(w * 0.15), hullY - 16, 34, 16, [90, 107, 122]);
  fillRect(x + Math.floor(w * 0.2), hullY - 16, 34, 16, [122, 74, 43]);
  fillRect(x + Math.floor(w * 0.25), hullY - 16, 34, 16, [90, 107, 122]);
  fillRect(x + Math.floor(w * 0.3), hullY - 16, 34, 16, [122, 74, 43]);
  fillRect(x + Math.floor(w * 0.5), hullY - 34, 18, 34, [48, 64, 90]);
  fillRect(x + Math.floor(w * 0.5) + 4, hullY - 44, 10, 10, [240, 138, 36]);
  // Warship on the right, holding the line.
  const wx = x + Math.floor(w * 0.68);
  const wy = hullY + 6;
  fillRect(wx, wy, Math.floor(w * 0.26), 16, [58, 74, 94]);
  polygon(
    [
      [wx, wy + 16],
      [wx + Math.floor(w * 0.26), wy + 16],
      [wx + Math.floor(w * 0.24), wy + 26],
      [wx + 6, wy + 26],
    ],
    [58, 74, 94],
  );
  fillRect(wx + 22, wy - 18, 10, 18, [58, 74, 94]);
  thickLine(wx + 27, wy - 18, wx + 27, wy - 30, 3, [58, 74, 94]);
  fillCircle(wx + 27, wy - 32, 3, [240, 138, 36]);
  // Waves on the sea.
  for (let i = 0; i < 6; i++) {
    const wyy = seaY + 26 + i * 12;
    fillRect(x + 14 + (i % 2) * 30, wyy, 46, 2, [44, 74, 115]);
  }
}

function drawCaracas(x: number, y: number, w: number, h: number): void {
  // Morning in Caracas: a plane comes home, a crowd waits below with flags.
  bands(x, y, w, h, [
    [168, 200, 222],
    [196, 218, 230],
    [232, 216, 176],
    [240, 217, 168],
  ]);
  // Sun.
  fillCircle(x + Math.floor(w * 0.12), y + Math.floor(h * 0.18), 24, [242, 184, 75]);
  fillCircle(x + Math.floor(w * 0.12), y + Math.floor(h * 0.18), 17, [247, 201, 72]);
  // Distant skyline.
  const base = y + Math.floor(h * 0.66);
  const skyline: Array<[number, number, number]> = [
    [0.02, 0.1, 0.2], [0.14, 0.16, 0.26], [0.32, 0.08, 0.16],
    [0.42, 0.2, 0.3], [0.64, 0.12, 0.22], [0.78, 0.18, 0.28],
    [0.9, 0.08, 0.18],
  ];
  for (const [fx, fw, fh] of skyline) {
    fillRect(x + Math.floor(fx * w), base - Math.floor(fh * h), Math.floor(fw * w), Math.floor(fh * h), [150, 158, 160]);
  }
  // Airplane, descending toward the runway.
  const px0 = x + Math.floor(w * 0.42);
  const py0 = y + Math.floor(h * 0.3);
  polygon(
    [
      [px0, py0], [px0 + 150, py0 - 12], [px0 + 168, py0 - 6],
      [px0 + 150, py0 + 2], [px0 + 60, py0 + 10], [px0 + 40, py0 + 26],
      [px0 + 26, py0 + 24], [px0 + 34, py0 + 8],
    ],
    [232, 232, 232],
  );
  polygon(
    [[px0 + 96, py0 - 10], [px0 + 108, py0 - 38], [px0 + 122, py0 - 36], [px0 + 116, py0 - 8]],
    [210, 210, 210],
  );
  for (let i = 0; i < 5; i++) {
    fillRect(px0 + 62 + i * 12, py0 - 4, 7, 4, [29, 43, 69]);
  }
  // Runway.
  fillRect(x, base + 18, w, 14, [111, 111, 111]);
  for (let i = 0; i < 8; i++) fillRect(x + 12 + i * 58, base + 23, 26, 3, [246, 241, 231]);
  // Crowd: dark silhouettes with raised flags.
  const crowdY = y + h - 4;
  for (let i = 0; i < 14; i++) {
    const cxp = x + 16 + i * 33 + (i % 3) * 5;
    const bh = 26 + (i % 3) * 6;
    fillCircle(cxp + 7, crowdY - bh - 8, 7, [43, 43, 51]);
    fillRect(cxp, crowdY - bh, 14, bh, [43, 43, 51]);
  }
  // Venezuelan tricolour flags on poles.
  const flag = (fx: number, fy: number, s: number): void => {
    thickLine(fx, fy, fx, fy - 34 * s, 2, [43, 43, 51]);
    fillRect(fx, fy - 34 * s, 30 * s, 7 * s, [247, 209, 23]);
    fillRect(fx, fy - 27 * s, 30 * s, 7 * s, [0, 48, 135]);
    fillRect(fx, fy - 20 * s, 30 * s, 7 * s, [207, 20, 43]);
  };
  flag(x + Math.floor(w * 0.2), crowdY - 30, 1);
  flag(x + Math.floor(w * 0.52), crowdY - 36, 1);
  flag(x + Math.floor(w * 0.8), crowdY - 30, 1);
  // Raised arms.
  thickLine(x + 60, crowdY - 34, x + 52, crowdY - 52, 3, [43, 43, 51]);
  thickLine(x + Math.floor(w * 0.62), crowdY - 40, x + Math.floor(w * 0.62) + 10, crowdY - 56, 3, [43, 43, 51]);
}

function drawBerlin(x: number, y: number, w: number, h: number): void {
  // Berlin: the Brandenburg Gate, the German flag, a drone in the sky.
  bands(x, y, w, h, [
    [195, 207, 216],
    [205, 214, 220],
    [214, 206, 188],
  ]);
  // Drone (small quadcopter silhouette, upper right).
  const dx = x + Math.floor(w * 0.78);
  const dy = y + Math.floor(h * 0.2);
  fillRect(dx - 10, dy - 5, 20, 10, [34, 37, 43]);
  fillCircle(dx - 16, dy - 8, 7, [34, 37, 43]);
  fillCircle(dx + 16, dy - 8, 7, [34, 37, 43]);
  fillCircle(dx - 16, dy + 8, 7, [34, 37, 43]);
  fillCircle(dx + 16, dy + 8, 7, [34, 37, 43]);
  fillRect(dx - 26, dy - 10, 20, 2, [34, 37, 43]);
  fillRect(dx + 6, dy - 10, 20, 2, [34, 37, 43]);
  fillRect(dx - 26, dy + 8, 20, 2, [34, 37, 43]);
  fillRect(dx + 6, dy + 8, 20, 2, [34, 37, 43]);
  fillCircle(dx, dy + 12, 3, [179, 55, 47]);
  // Brandenburg Gate: base, six columns, entablature, quadriga.
  const gx = x + Math.floor(w * 0.1);
  const gw = Math.floor(w * 0.62);
  const gy = y + Math.floor(h * 0.3);
  const gh = Math.floor(h * 0.52);
  fillRect(gx, gy + gh, gw, 12, [140, 120, 84]);
  fillRect(gx, gy, gw, 20, [168, 143, 95]);
  fillRect(gx, gy + 20, gw, 8, [201, 175, 122]);
  for (let i = 0; i < 6; i++) {
    const cxp = gx + 8 + i * Math.floor((gw - 16) / 6);
    fillRect(cxp, gy + 28, 14, gh - 28, [201, 175, 122]);
    fillRect(cxp - 3, gy + 28, 20, 6, [216, 189, 133]);
    fillRect(cxp - 3, gy + gh - 6, 20, 6, [216, 189, 133]);
  }
  // Quadriga silhouette on top.
  fillRect(gx + Math.floor(gw / 2) - 4, gy - 26, 8, 26, [34, 37, 43]);
  polygon(
    [
      [gx + Math.floor(gw / 2) - 22, gy - 8],
      [gx + Math.floor(gw / 2) + 22, gy - 8],
      [gx + Math.floor(gw / 2) + 10, gy - 26],
      [gx + Math.floor(gw / 2) - 10, gy - 26],
    ],
    [34, 37, 43],
  );
  // German flag on a pole, right of the gate.
  const fx = x + Math.floor(w * 0.82);
  const fy = y + Math.floor(h * 0.82);
  thickLine(fx, fy, fx, fy - 120, 3, [43, 43, 51]);
  fillRect(fx, fy - 120, 64, 14, [17, 17, 17]);
  fillRect(fx, fy - 106, 64, 14, [221, 0, 0]);
  fillRect(fx, fy - 92, 64, 14, [255, 206, 0]);
  // Pavement and trees.
  fillRect(x, y + h - 18, w, 18, [138, 143, 150]);
  const tree = (tx: number, ty: number): void => {
    fillRect(tx - 2, ty - 16, 4, 16, [90, 70, 50]);
    fillCircle(tx, ty - 24, 12, [93, 122, 74]);
    fillCircle(tx - 8, ty - 18, 8, [93, 122, 74]);
    fillCircle(tx + 8, ty - 18, 8, [93, 122, 74]);
  };
  tree(x + 24, y + h - 18);
  tree(x + w - 24, y + h - 18);
}

function drawWashington(x: number, y: number, w: number, h: number): void {
  // Washington: the Capitol dome behind a giant microchip — the Senate
  // hearing on chips, and the warning that AI could break encryption.
  bands(x, y, w, h, [
    [43, 58, 85],
    [52, 68, 96],
    [63, 80, 110],
  ]);
  // Capitol dome silhouette, pale against the dusk sky.
  const cx = x + Math.floor(w * 0.5);
  const domeBase = y + Math.floor(h * 0.44);
  fillRect(cx - 118, domeBase + 2, 26, 12, [205, 200, 185]);
  fillRect(cx + 92, domeBase + 2, 26, 12, [205, 200, 185]);
  fillRect(cx - 92, domeBase, 184, 14, [232, 228, 216]);
  fillRect(cx - 70, domeBase - 30, 140, 30, [232, 228, 216]);
  for (let i = 0; i < 7; i++) {
    fillRect(cx - 62 + i * 18, domeBase - 26, 8, 22, [185, 180, 164]);
  }
  fillEllipse(cx, domeBase - 30, 46, 30, [232, 228, 216]);
  fillRect(cx - 46, domeBase - 36, 92, 8, [232, 228, 216]);
  fillRect(cx - 3, domeBase - 66, 6, 14, [232, 228, 216]);
  fillCircle(cx, domeBase - 68, 4, [232, 228, 216]);
  // Microchip, front and centre, clear of the caption bar below.
  const chipS = 116;
  const chipX = cx - Math.floor(chipS / 2);
  const chipY = y + Math.floor(h * 0.56);
  for (let i = 0; i < 8; i++) {
    fillRect(chipX + 10 + i * 14, chipY - 12, 6, 12, GOLD);
    fillRect(chipX + 10 + i * 14, chipY + chipS, 6, 12, GOLD);
    fillRect(chipX - 12, chipY + 10 + i * 14, 12, 6, GOLD);
    fillRect(chipX + chipS, chipY + 10 + i * 14, 12, 6, GOLD);
  }
  fillRect(chipX, chipY, chipS, chipS, [16, 21, 31]);
  fillRect(chipX + 6, chipY + 6, chipS - 12, chipS - 12, [24, 32, 48]);
  fillRect(chipX + 22, chipY + 22, chipS - 44, chipS - 44, [16, 21, 31]);
  // Gold corner dots inside the chip; the AI sits in the middle.
  fillCircle(chipX + 30, chipY + 30, 3, GOLD);
  fillCircle(chipX + chipS - 30, chipY + 30, 3, GOLD);
  fillCircle(chipX + 30, chipY + chipS - 30, 3, GOLD);
  fillCircle(chipX + chipS - 30, chipY + chipS - 30, 3, GOLD);
  drawTextCentered("AI", cx, chipY + 38, 6, GOLD);
}

// A panel: illustration on top, dark caption bar with two lines below.
function drawPanel(
  x: number, y: number, w: number, h: number,
  art: (x: number, y: number, w: number, h: number) => void,
  line1: string, line2: string,
): void {
  const captionH = 66;
  art(x, y, w, h - captionH);
  fillRect(x, y + h - captionH, w, captionH, NAVY);
  fillRect(x, y + h - captionH, w, 3, RED);
  drawText(line1, x + 12, y + h - captionH + 10, 3, WHITE);
  drawText(line2, x + 12, y + h - captionH + 38, 3, WHITE);
  // Thin border around the whole panel.
  fillRect(x, y, w, 2, INK);
  fillRect(x, y + h - 2, w, 2, INK);
  fillRect(x, y, 2, h, INK);
  fillRect(x + w - 2, y, 2, h, INK);
}

// ------------------------------------------------------------------- page

function drawPage(): void {
  fillRect(0, 0, W, H, PAPER);

  // Masthead.
  drawTextCentered("THE DAILY MERIDIAN", Math.floor(W / 2), 26, 8, INK);
  drawTextCentered("FRIDAY 4 DECEMBER 2026", Math.floor(W / 2), 100, 4, RED);
  drawTextCentered("THE WORLD'S NEWS IN ONE PICTURE", Math.floor(W / 2), 136, 3, INK);
  fillRect(28, 168, W - 56, 3, INK);

  // 2x2 grid of panels.
  const gx = 28;
  const gy = 184;
  const pw = 476;
  const ph = 320;
  const gap = 16;
  drawPanel(gx, gy, pw, ph, drawHormuz, "HORMUZ: US BLOCKADE", "TURNS BACK 163 SHIPS");
  drawPanel(gx + pw + gap, gy, pw, ph, drawCaracas, "CARACAS: GONZALEZ", "RETURNS FROM EXILE");
  drawPanel(gx, gy + ph + gap, pw, ph, drawBerlin, "BERLIN: ENVOY SUMMONED", "MORE MISSILES FOR KYIV");
  drawPanel(gx + pw + gap, gy + ph + gap, pw, ph, drawWashington, "WASHINGTON: SENATE", "GRILLS NVIDIA CHIEF");

  // Ticker: the rest of the day's news, two lines.
  const tickY = gy + ph * 2 + gap + 16;
  fillRect(28, tickY, W - 56, 84, NAVY);
  fillRect(28, tickY, W - 56, 3, RED);
  drawTextCentered(
    "ALSO TODAY: INDIA RAISES RATES TO 6% \u2022 MEXICO ARRESTS 13 OFFICIALS",
    Math.floor(W / 2), tickY + 14, 2, WHITE,
  );
  drawTextCentered(
    "STRONGEST EL NINO SINCE 1950 \u2022 OIL FALLS, GOLD HITS $3,756 AN OUNCE",
    Math.floor(W / 2), tickY + 48, 2, WHITE,
  );

  // Credit line.
  drawTextCentered(
    "REPORTED FRIDAY 4 DECEMBER 2026 \u2022 AFP \u2022 AP \u2022 REUTERS \u2022 BBC",
    Math.floor(W / 2), tickY + 100, 2, INK,
  );
}

// ------------------------------------------------------------- PNG encode

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  const crc = crc32(Buffer.concat([Buffer.from(type, "ascii"), data]));
  out.writeUInt32BE(crc, 8 + data.length);
  return out;
}

function encodePNG(): Buffer {
  // One filter byte (0 = none) per scanline, RGB triples from the canvas.
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    const rowStart = y * (1 + W * 3);
    raw[rowStart] = 0;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const o = rowStart + 1 + x * 3;
      raw[o] = px[i];
      raw[o + 1] = px[i + 1];
      raw[o + 2] = px[i + 2];
    }
  }
  const idat = deflateSync(raw, { level: 9 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------- gate checks
//
// The same limits the competition gate enforces, checked here before the
// file is written out: whole PNG, 1024x1024, at most 1 MiB.

function gateCheck(png: Buffer): string[] {
  const problems: string[] = [];
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < sig.length; i++) {
    if (png[i] !== sig[i]) problems.push("bad PNG signature");
  }
  if (png.readUInt32BE(16) !== W || png.readUInt32BE(20) !== H) {
    problems.push(`wrong dimensions: ${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`);
  }
  if (png.length > 1048576) problems.push(`over 1 MiB: ${png.length} bytes`);
  if (!png.toString("ascii", 8 + 4, 8 + 8).includes("IHDR")) problems.push("missing IHDR");
  return problems;
}

// -------------------------------------------------------------------- main

const repoRoot = dirname(fileURLToPath(import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
const outFile = process.argv[2] ?? join(outDir, "entry.png");

drawPage();
const png = encodePNG();
const problems = gateCheck(png);
if (problems.length > 0) {
  throw new Error(`news-image-20261204: gate check failed: ${problems.join("; ")}`);
}
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, png);
const bytes = statSync(outFile).size;
console.log(`news-image-20261204: drew The Daily Meridian, Friday 4 December 2026`);
console.log(`news-image-20261204: wrote entry.png (${bytes} bytes, 1024x1024) -> ${outFile}`);
console.log(`news-image-20261204: gate checks passed (PNG, 1024x1024, ${bytes} <= 1048576 bytes)`);

// Cross-check the bundled copy when it exists, so a stale entry.png is
// caught rather than silently shipped.
const bundled = join(repoRoot, "entry.png");
try {
  const bundledBytes = readFileSync(bundled);
  if (Buffer.compare(bundledBytes, png) === 0) {
    console.log(`news-image-20261204: output matches bundled entry.png byte for byte`);
  } else {
    console.log(`news-image-20261204: note: output differs from bundled entry.png (${bundledBytes.length} bytes)`);
  }
} catch {
  console.log(`news-image-20261204: note: no bundled entry.png to compare against yet`);
}

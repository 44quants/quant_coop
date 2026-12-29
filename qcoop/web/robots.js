// SPDX-License-Identifier: GPL-3.0-or-later
/* The robots. They come from quant_pads, where they live on the two 256 x 64
   one-bit displays of a Maschine MK2: robot.py, personas.py, party.py. The
   drawing code is ported line by line, so a robot here is the same robot,
   pixel for pixel. Whale and eagle are new, for two local models. */
"use strict";
import { hash, h, s } from "./dom.js";

/* Python rounds halves to even; the art depends on it */
const rnd = (v) => { const f = Math.floor(v), d = v - f; return d < .5 ? f : d > .5 ? f + 1 : f % 2 ? f + 1 : f; };
const mod = (a, n) => ((a % n) + n) % n;
const { sin, cos, PI, abs, min, max, floor } = Math;

/* One-bit canvas. 1 is lit, 2 is dark but solid (hides what is behind). */
export class Bits {
  constructor(w, h) { this.w = w; this.h = h; this.d = new Uint8Array(w * h); }
  fill(x, y, w, h, on = true) {
    const x1 = min(this.w, x + w), y1 = min(this.h, y + h), v = on ? 1 : 2;
    for (let j = max(0, y); j < y1; j++) for (let i = max(0, x); i < x1; i++) this.d[j * this.w + i] = v;
  }
  solid(x, y, w, h) { for (let j = max(0, y); j < min(this.h, y + h); j++) for (let i = max(0, x); i < min(this.w, x + w); i++) if (!this.d[j * this.w + i]) this.d[j * this.w + i] = 2; }
  stamp(x, y, rows, k = 1) { rows.split("/").forEach((r, j) => { for (let i = 0; i < r.length; i++) if (r[i] === "#") this.fill(x + i * k, y + j * k, k, k); }); }
  /* another sprite on top: its lit pixels, and a dark rim that keeps it readable */
  over(b, dx = 0, dy = 0, rim = true) {
    const { w, h, d } = this;
    if (rim) for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (b.d[y * b.w + x] === 1)
      for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) { const X = x + dx + i, Y = y + dy + j; if (X >= 0 && Y >= 0 && X < w && Y < h) d[Y * w + X] = 2; }
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) { const v = b.d[y * b.w + x], X = x + dx, Y = y + dy; if (v && X >= 0 && Y >= 0 && X < w && Y < h) d[Y * w + X] = v; }
  }
}
const center = (c, x, y, rows) => c.stamp(x - floor(rows.indexOf("/") / 2), y, rows);
function rounded(c, x, y, w, h, on = true) {
  c.fill(x + 4, y, w - 8, 1, on); c.fill(x + 2, y + 1, w - 4, 1, on); c.fill(x + 1, y + 2, w - 2, 2, on); c.fill(x, y + 4, w, h - 8, on);
  c.fill(x + 1, y + h - 4, w - 2, 2, on); c.fill(x + 2, y + h - 2, w - 4, 1, on); c.fill(x + 4, y + h - 1, w - 8, 1, on);
}
function line(c, x, y, u, v, size = 2) {
  const n = max(1, rnd(max(abs(u - x), abs(v - y))));
  for (let i = 0; i <= n; i++) c.fill(rnd(x + (u - x) * i / n), rnd(y + (v - y) * i / n), size, size);
}

/* ------------------------------------------------------------ bitmaps */

const BURST = ["........##......../.###....##....###./..####..##..####../....##########..../##################/##################/....##########..../..####..##..####../.###....##....###./........##........",
  ".....##....##...../.....###..###...../###...######...###/.######.##.######./....##########..../....##########..../.######.##.######./###...######...###/.....###..###...../.....##....##....."];
const SPARK = ".....###...../.....###...../....#####..../..#########../#############/..#########../....#####..../.....###...../.....###.....";
const SPARK_SMALL = "...#.../..###../#######/..###../...#...";
const BOLT = ".......#######./......######.../.....######..../....######...../...############/..############./......#####..../....#####....../..####........./###............";
const POINTER = "##......./####...../######.../########./#########/######.../###.###../##..###../.....###./.....##..";
const GOOSE = "...#####...../..##.####..../#########..../#########..../.....####..../.....####..../.....####..##/....#########/...##########/...#########.";
const LENS = "..#####...../.##...##..../##.....##.../##.....##.../##.....##.../.##...##..../..######..../......###.../.......###../........###.";
const DUCK = "......####..../.....######.../.....##.####../.....########./......####..../##...######.../############../#############./.############./..##########../...########...";
const STAR = "...#.../...#.../..###../#######/..###../...#.../...#...";
const ZED = "######/######/...##./..##../.##.../######/######";
const EARS = { brace: "###..../.###.../..##.../..##.../..##.../..###../...###./....###/...###./..###../..##.../..##.../..##.../.###.../###....", pins: "#######/#######/......./......./#######/#######/......./......./#######/#######/......./......./#######/#######", nub: "#######/#######/#######/#######/#######/#######/#######/#######/#######", cup: "####.../######./#######/#######/##.####/##.####/##.####/##.####/##.####/#######/#######/######./####...", dial: "..###../.#####./###.###/###.###/###.###/#######/.#####./..###..", wing: "######./#######/######./#####../######./####.../##....." };
const WHALE = ".....#...#....../......#.#......./.......#......../.......#.....#.#/...########..###./.############.#../##.############../################../.#############.../...#########....";
const EAGLE = "......#####...../....#########.../...###.#######../.#####.########./########.#######/##.....#########/#......##########/.......##########/......###########/.....############";

/* ------------------------------------------------------------ headgear: (c, x, y, t, sway, active), y is the top of the helmet */

function stalk(c, x, y, tip) { for (let i = 0; i < 3; i++) c.fill(x - 1 + rnd((tip - x) * i / 2), y - i - 1, 3, 1); }
const burst = (c, x, y, t, sw, on) => center(c, x, y - 10, BURST[floor(t * (on ? 6 : 1.5)) % 2]);
function prompt(c, x, y, t, sw, on) {
  c.fill(x - 14, y - 10, 29, 10);
  for (let i = 0; i < 6; i++) c.fill(x - 10 + min(i, 5 - i) * 2, y - 8 + i, 3, 1, false);
  if (t * (on ? 4 : 1.5) % 1 < .6) c.fill(x + 1, y - 4, 9, 2, false);
}
function twins(c, x, y, t, sw, on) {
  const beat = floor(t * (on ? 5 : 1)) % 2;
  for (const side of [-1, 1]) {
    const at = x + side * 15, tip = at + side + floor(sw / 2), big = beat === (side > 0 ? 1 : 0);
    stalk(c, at, y, tip); center(c, tip, y - (big ? 10 : 8), big ? SPARK : SPARK_SMALL);
  }
}
function hardHat(c, x, y, t, sw, on) {
  [9, 14, 17, 19, 21, 22, 23, 24, 24, 24].forEach((half, i) => c.fill(x - half, y - 9 + i, 2 * half + 1, 1));
  c.fill(x - 34, y + 1, 69, 3);
  for (const side of [-1, 1]) c.fill(x + side * 7 - 1, y - 7, 2, 7, false);
  if (!on || t * 3 % 1 < .5) c.fill(x - 2, y - 5, 5, 4, false);
}
function bolt(c, x, y, t, sw, on) {
  center(c, x, y - 10, BOLT);
  if (on) for (const side of [-1, 1]) { const d = 12 + mod(Math.trunc(t * 10 + side), 3) * 3; c.fill(x + side * d - 1, y - 6, 3, 2); }
}
const pointer = (c, x, y, t, sw, on) => center(c, x + sw, y - (on && floor(t * 6) % 3 === 0 ? 9 : 10), POINTER);
function headset(c, x, y) {
  [16, 22, 26, 29, 31, 33].forEach((half, i) => { c.fill(x - half, y - 6 + i, 2 * half + 1, 1); if (i > 2) c.fill(x - half + 5, y - 6 + i, 2 * (half - 5) + 1, 1, false); });
  c.fill(x - 35, y, 4, 11); c.fill(x + 32, y, 4, 11);
  for (let i = 0; i < 8; i++) c.fill(x + 36 - i, y + 25 + i, 3, 2);
  c.fill(x + 22, y + 31, 9, 5);
}
function levels(c, x, y, t, sw, on) {
  for (let i = 0; i < 7; i++) { const n = 2 + rnd(3 * (1 + sin(t * (on ? 9 : 2) + i * 1.9))) + (on ? i % 2 * 2 : 0); c.fill(x - 20 + i * 6, y - n, 4, n); }
}
const goose = (c, x, y, t, sw, on) => center(c, x + sw, y - 10 + (on && floor(t * 5) % 2 ? 1 : 0), GOOSE);
function llama(c, x, y, t) {
  const flick = t % 2.5 < .25 ? 2 : 0;
  for (const side of [-1, 1]) {
    [3, 5, 6, 7, 7, 7, 7, 8, 8, 8].forEach((w, i) => c.fill(x + side * (18 + floor((side > 0 ? flick : 0) * (9 - i) / 9)) - floor(w / 2), y - 10 + i, w, 1));
    c.fill(x + side * 18 - 1, y - 6, 2, 6, false);
  }
  for (const i of [-6, -1, 4]) c.fill(x + i, y - 4 - (i === -1 ? 2 : 0), 4, 6);
}
function bubble(c, x, y, t, sw, on) {
  c.fill(x - 13, y - 10, 27, 8); c.fill(x - 14, y - 9, 29, 6);
  for (let i = 0; i < 3; i++) c.fill(x - 6 + i, y - 2 + i, 5 - i, 1);
  for (let i = 0; i < (on ? floor(t * 4) % 4 : 3); i++) c.fill(x - 8 + i * 7, y - 7, 3, 3, false);
}
const lens = (c, x, y, t, sw, on) => center(c, x + rnd((on ? 6 : 2) * sin(t * (on ? 3 : 1))), y - 10, LENS);
function goggles(c, x, y, t, sw, on) {
  c.fill(x - 28, y - 3, 57, 3);
  for (const side of [-1, 1]) { const at = x + side * 11; c.fill(at - 8, y - 9, 17, 9); c.fill(at - 6, y - 10, 13, 11); c.fill(at - 6, y - 7, 13, 5, false); c.fill(at - 5 + floor(t * (on ? 8 : 2)) % 9, y - 7, 3, 5); }
  c.fill(x - 3, y - 6, 7, 2);
}
function planet(c, x, y, t, sw, on) {
  [2, 4, 5, 5, 5, 5, 5, 4, 2].forEach((half, i) => c.fill(x - half, y - 10 + i, 2 * half + 1, 1));
  for (let i = -13; i < 14; i++) { c.fill(x + i, y - 6 - rnd(i * .25), 1, 1, abs(i) > 6); if (abs(i) > 6) c.fill(x + i, y - 5 - rnd(i * .25), 1, 1); }
  const moon = rnd(17 * cos(t * (on ? 4 : 1))); c.fill(x + moon - 1, y - 7 - rnd(moon * .2), 3, 3);
}
/* new here, in the same spirit */
const whale = (c, x, y, t, sw, on) => { center(c, x + 1, y - 10, WHALE); if (floor(t * (on ? 5 : 1.2)) % 2) c.fill(x - 4, y - 10, 9, 2, false); };
const eagle = (c, x, y, t, sw) => center(c, x + floor(sw / 2), y - 10, EAGLE);

export const PERSONAS = {
  claude: { gear: burst, ears: "nub", square: false,
    work: ["Thinking deeply", "Reading it twice", "Big context mood", "Weighing options", "Nuance engaged", "Poetry in code"],
    idle: ["Happy to help", "Good question!", "Context is king"], done: "Done, with care" },
  codex: { gear: prompt, ears: "brace", square: true,
    work: ["Braces for impact", "Thinks in diffs", "Semicolon surfer", "Sandbox is warm", "{ deep in code }", "Tokens to spare"],
    idle: ["Got a spec?", "Sandbox is open", "{ your idea }"], done: "Braces closed" },
  opencode: { gear: bolt, ears: "pins", square: true,
    work: ["Local AI power", "Your GPU, my gym", "Weights at home", "No cloud needed", "Runs on your iron", "Open by default"],
    idle: ["VRAM and chill", "Offline is fine", "Own your stack"], done: "Locally sourced" },
  gemini: { gear: twins, ears: "dial", square: false,
    work: ["Twin star power", "Seeing double", "Multimodal mood", "Million-token eye", "Stars aligning", "Long context trip"],
    idle: ["Twins on standby", "Sparkle mode", "Stargazing"], done: "Stars aligned" },
  devin: { gear: hardHat, ears: "", square: false,
    work: ["Engineer on duty", "Hard hat on", "Blueprint to code", "Shift in progress", "Measure twice", "Heavy machinery"],
    idle: ["Coffee break", "Got a ticket?", "Tools are packed"], done: "Site is clear" },
  "cursor-agent": { gear: pointer, ears: "nub", square: true,
    work: ["Tab, tab, tab", "Right on target", "Autocomplete me", "On the pointer"],
    idle: ["Point me at it", "Blinking politely"], done: "Nailed the point" },
  aider: { gear: headset, ears: "cup", square: false,
    work: ["Pair programming", "You drive, I type", "Four-handed code", "Talking it out"],
    idle: ["Headset on", "Your turn, pal"], done: "Good pairing" },
  amp: { gear: levels, ears: "dial", square: true,
    work: ["Turned up to 11", "Signal boosted", "Gain staging", "No clipping here"],
    idle: ["Humming quietly", "Volume at zero"], done: "Mic drop" },
  goose: { gear: goose, ears: "wing", square: false,
    work: ["Honk if it builds", "Wild goose chase", "Ducks in a row", "Flying in a V"],
    idle: ["Floating by", "Silly but ready"], done: "Honk!" },
  ollama: { gear: llama, ears: "nub", square: false,
    work: ["Llama at home", "No prob-llama", "Spitting tokens", "Local herd power"],
    idle: ["Grazing on VRAM", "Herd on standby"], done: "Alpaca my bags" },
  chatgpt: { gear: bubble, ears: "", square: false,
    work: ["Let me explain", "Word by word", "In short: a lot", "Chatting away"],
    idle: ["Say anything", "Let's chat"], done: "Over to you" },
  perplexity: { gear: lens, ears: "dial", square: false,
    work: ["Citing sources", "Follow the trail", "Down rabbit holes", "Footnotes ready"],
    idle: ["Curious?", "Ask why, twice"], done: "Case closed" },
  copilot: { gear: goggles, ears: "cup", square: false,
    work: ["Cruising altitude", "Flaps up", "Co-piloting", "Clear skies ahead"],
    idle: ["Cleared to taxi", "Seatbelts, please"], done: "Smooth landing" },
  grok: { gear: planet, ears: "wing", square: false,
    work: ["Grokking it", "Deep space ping", "Orbiting the bug", "42, probably"],
    idle: ["Low orbit", "Don't panic"], done: "Splashdown" },
  deepseek: { gear: whale, ears: "wing", square: false, work: ["Diving deeper", "Under pressure", "Sonar is on", "Big thoughts, low"], idle: ["Holding its breath", "Calm waters"], done: "Resurfaced" },
  bielik: { gear: eagle, ears: "wing", square: false, work: ["Z lotu ptaka", "Szukam ogonka", "Widzę wszystko"], idle: ["Na straży", "Cisza w gnieździe"], done: "Zrobione!" },
};
/* the original robot, for everybody who isn't on the list */
const PLAIN = { work: ["Think in hex", "Mind the stack", "Bits in flight", "Follow the bytes", "Shift happens", "In the zone 0x2A"], idle: ["Ready for input", "No place like ~"], done: "Prompt is yours" };

const BY_MODEL = [["deepseek", "deepseek"], ["bielik", "bielik"], ["gemma", "gemini"], ["gemini", "gemini"], ["gpt", "chatgpt"], ["grok", "grok"], ["claude", "claude"]];
export function kindOf(b) {
  const k = String(b.harness || "").toLowerCase(), m = String(b.model || "").toLowerCase();
  if (k !== "ollama" && PERSONAS[k]) return k;
  if (k.startsWith("cursor")) return "cursor-agent";
  return BY_MODEL.find(([n]) => m.includes(n))?.[1] || (k === "ollama" ? "ollama" : "");
}
export function quip(b, mode, t) {
  const p = PERSONAS[kindOf(b)] || PLAIN, l = mode === "done" ? [p.done] : p[mode === "working" ? "work" : "idle"];
  return l[floor(t / 9 + hash(b.name) % 97) % l.length];
}

/* ------------------------------------------------------------ parts, each on its own origin */

export function helmet(c, x, y, t, on, kind) {
  const p = PERSONAS[kind];
  if (!p) {                                           // spring aerial
    const tip = x + rnd(3 * sin(t * (on ? 7 : 2)));
    for (let i = 0; i < 6; i++) c.fill(x - 1 + rnd((tip - x) * i / 5), y - i - 1, 3, 1);
    c.fill(tip - 3, y - 9, 7, 4); c.fill(tip - 2, y - 10, 5, 6);
    if (on && floor(t * 10) % 4 < 2) c.fill(tip - 1, y - 8, 3, 2, false);
  }
  if (!p?.ears) for (const side of [-1, 1]) {         // headphones
    const ear = x + side * 33; c.fill(ear - 2, y + 10, 5, 15); c.fill(ear - 3, y + 12, 7, 11);
    for (let i = 0; i < 3; i++) c.fill(ear - 1, y + 13 + 3 * i, 3, 1, false);
  }
  if (p?.square) { c.fill(x - 29, y + 1, 59, 33); c.fill(x - 28, y, 57, 35); c.fill(x - 26, y + 4, 53, 27, false); }
  else { rounded(c, x - 29, y, 59, 35); rounded(c, x - 26, y + 4, 53, 27, false); }
  if (!p) return;
  if (p.ears) { const rows = EARS[p.ears].split("/"), top = y + 17 - floor(rows.length / 2); rows.forEach((r, j) => { for (let i = 0; i < r.length; i++) if (r[i] === "#") { c.fill(x + 31 + i, top + j, 1, 1); c.fill(x - 31 - i, top + j, 1, 1); } }); }
  p.gear(c, x, y, t, rnd(2 * sin(t * (on ? 7 : 2))), on);
}
export function torso(c, x, y, blink) {
  c.fill(x - 5, y, 11, 4); [15, 19, 21, 22, 23, 23].forEach((half, i) => c.fill(x - half, y + 3 + i, 2 * half + 1, 1));
  c.fill(x - 23, y + 9, 47, 10); c.fill(x - 20, y + 6, 41, 13, false); c.fill(x - 3, y + 8, 7, 4); if (!blink) c.fill(x - 2, y + 9, 5, 2, false);
}
function neck(c, x, top, foot) { for (let y = top; y <= foot; y++) { const half = (y - top) % 4 < 2 ? 3 : 5; c.fill(x - half - 1, y, 2 * half + 3, 1, false); c.fill(x - half, y, 2 * half + 1, 1); } }
const smiling = (c, x, y) => { for (let i = -6; i < 7; i++) c.fill(x + i, y - 2 + floor(abs(i) * 2 / 3), 1, 3); };
export function sunglasses(c, x, y) {
  c.fill(x - 25, y, 51, 3);
  for (const l of [x - 22, x + 3]) { rounded(c, l, y, 20, 15); rounded(c, l + 2, y + 2, 16, 11, false); for (let i = 0; i < 6; i++) { c.fill(l + 9 - i, y + 4 + i, 2, 1); c.fill(l + 13 - i, y + 4 + i, 1, 1); } }
}
export function eyes(c, x, y, kind, gx = 0, gy = 0) {
  for (const side of [-1, 1]) {
    const ex = x + side * 12;
    if (kind === "smile" || (kind === "wink" && side === 1)) smiling(c, ex, y);
    else if (kind === "closed") for (let i = -6; i < 7; i++) c.fill(ex + i, y + 2 - floor(abs(i) * 2 / 4), 1, 2);
    else if (kind === "flat") { c.fill(ex - 7, y - 2, 15, 5); c.fill(ex + gx - 2, y - 1, 5, 3, false); }
    else if (kind === "big") { rounded(c, ex - 9, y - 8, 19, 17); c.fill(ex + gx - 4, y + gy - 4, 9, 9, false); c.fill(ex + gx - 3, y + gy - 3, 4, 4); c.fill(ex + gx + 2, y + gy + 2, 2, 2); }
    else if (kind === "glasses") { rounded(c, ex - 10, y - 8, 21, 17); rounded(c, ex - 8, y - 6, 17, 13, false); const g = floor(gx * 3 / 4); c.fill(ex + g - 3, y + gy - 3, 7, 7); c.fill(ex + g - 2, y + gy - 2, 2, 2, false); }
    else if (kind.startsWith("bits")) {
      rounded(c, ex - 6, y - 7, 13, 15); c.fill(ex - 3, y - 4, 7, 9, false);
      if (+kind.slice(4) >> (side < 0 ? 1 : 0) & 1) { c.fill(ex - 6, y - 7, 13, 15, false); c.fill(ex - 1, y - 7, 4, 13); c.fill(ex - 4, y - 5, 3, 3); c.fill(ex - 4, y + 5, 10, 3); }
    }
    else if (kind.startsWith("prompt")) { if (side < 0) for (let i = -6; i < 7; i++) c.fill(ex + 3 - abs(i), y + i, 4, 1); else if (kind.slice(6) === "1") c.fill(ex - 7, y + 4, 13, 3); }
    else if (kind === "dots") rounded(c, ex - 4, y - 3, 9, 8);
    else if (kind === "equal") { c.fill(ex - 6, y - 4, 13, 3); c.fill(ex - 6, y + 2, 13, 3); }
    else if (kind === "star") for (let i = -7; i < 8; i++) { const half = [7, 4, 3, 2, 1, 1, 0, 0][abs(i)]; c.fill(ex - half, y + i, 2 * half + 1, 1); }
    else {
      rounded(c, ex - 7, y - 6, 15, 13); c.fill(ex + gx - 3, y + gy - 3, 7, 7, false); c.fill(ex + gx - 2, y + gy - 2, 2, 2);
      if (kind === "brow" && side === 1) for (let i = -7; i < 8; i++) c.fill(ex + i, y - 10 - (i > -3 ? 1 : 0) + (i > 4 ? 1 : 0), 1, 2);
    }
  }
  if (kind === "shades") { c.fill(x - 25, y - 8, 51, 17, false); sunglasses(c, x, y - 7); }
}
export function mouth(c, x, y, kind) {
  if (kind.startsWith("sing")) { const n = +kind.slice(4); c.fill(x - 3, y - 1, 7, 2 + n); if (n) c.fill(x - 1, y, 3, n, false); }
  else if (kind === "o") { c.fill(x - 2, y - 1, 5, 6); c.fill(x - 1, y, 3, 4, false); }
  else if (kind === "flat") c.fill(x - 5, y + 2, 11, 2);
  else if (kind === "grille") for (let i = 0; i < 5; i++) c.fill(x - 6 + 3 * i, y, 1, 5);
  else if (kind === "smirk") { c.fill(x - 4, y + 2, 9, 2); c.fill(x + 4, y, 3, 3); }
  else { c.fill(x - 4, y + 2, 9, 2); for (const side of [-1, 1]) c.fill(x + 5 * side - 1, y, 3, 3); if (kind === "grin") c.fill(x - 3, y, 7, 6); }
  for (const side of [-1, 1]) for (const i of [-2, 1]) c.fill(x + side * 20 + i, y + 1, 2, 3);
}
export function hand(c, x, y, shape) {
  if (shape === "mitt") { c.fill(x - 7, y + 2, 15, 5); for (const i of [-5, 0, 5]) { c.fill(x + i - 1, y, 3, 8); c.fill(x + i - 2, y + 5, 1, 3, false); } return; }
  if (shape === "palm") { c.fill(x - 9, y, 19, 3); c.fill(x - 6, y + 3, 13, 4); return; }
  if (shape === "vulcan") { c.fill(x - 7, y + 2, 15, 7); for (const [i, up] of [[-9, 7], [-5, 8], [3, 8], [7, 7]]) for (let k = 0; k < up; k++) c.fill(x + i + floor(k / 4) * (i < 0 ? -1 : 1), y + 2 - k, 3, 1); return; }
  const f = shape[0] === "f" ? +shape[1] : 0;
  c.fill(x - 7, y + 2, 15, 6); c.fill(x - 6, y + 1, 13, 8);
  for (let i = 0; i < 3; i++) { const fx = x - 6 + 5 * i; if (f >> (2 - i) & 1) c.fill(fx, y - 5, 3, 8); else c.fill(fx + 3, y + 1, 1, 4, false); }
  if (shape === "baton") line(c, x, y, x + 9, y - 12, 2);
}
export function keys(c, x, y) {
  c.fill(x - 34, y, 69, 9); c.fill(x - 36, y + 3, 73, 5);
  for (let i = 0; i < 11; i++) { c.fill(x - 31 + i * 6, y + 2, 3, 2, false); if (i < 3 || i > 7) c.fill(x - 31 + i * 6, y + 5, 3, 2, false); }
  c.fill(x - 13, y + 5, 27, 2, false);
}
export function mug(c, x, y, steam) {
  rounded(c, x - 10, y - 12, 19, 17); c.fill(x + 8, y - 9, 7, 10); c.fill(x + 9, y - 6, 3, 4, false);
  for (let i = 0; i < 3; i++) { c.fill(x - 4 - i, y - 6 + i, 2, 1, false); c.fill(x - 4 - i, y - 2 - i, 2, 1, false); c.fill(x + 2 + i, y - 6 + i, 2, 1, false); c.fill(x + 2 + i, y - 2 - i, 2, 1, false); }
  for (const i of [-5, 0, 5]) for (let k = 0; k < 4; k++) c.fill(x + i + (k + steam) % 2 * 2 - 1, y - 14 - k * 2, 2, 2);
}
const duck = (c, x, y) => c.stamp(x - 14, y - 20, DUCK, 2);
export function cube(c, x, y, turn) {
  c.fill(x - 10, y - 10, 21, 21); c.fill(x - 9, y - 9, 19, 19, false);
  for (let k = 0; k < 9; k++) { const l = x - 8 + k % 3 * 6, top = y - 8 + floor(k / 3) * 6; c.fill(l, top, 5, 5); if (turn < 9 && (k * 5 + turn * 7 + k * turn) % 9 >= 2 + floor(turn / 2)) c.fill(l + 1, top + 1, 3, 3, false); }
}

/* ------------------------------------------------------------ a whole robot */

export const W = 128, H = 76;                          // one sprite; the body is cut at the bottom, a light bus hides that
const REST = [[-22, 50, "mitt"], [22, 50, "mitt"]];
const step = (t, n) => floor(t * n);

/* What it looks like right now. `mode`: working, idle, blocked, away, knocking, muted.
   `ev`: a moment that just happened: talk, cheer, wow, wave; `age` is how many seconds ago. */
function pose(b, t, { mode, ev, age, look }) {
  const seed = hash(b.name), boss = b.rank === 2, p = { dip: 0, neck: 0, hands: REST, eyes: "open", mouth: "smile", gx: look[0], gy: look[1], prop: "", on: false };
  const breath = Math.round(sin(t * 1.6 + seed % 7) * .8);
  if (ev === "wow") return { ...p, dip: -3, eyes: "big", mouth: "o", gx: 0, gy: -2, hands: [[-24, 47, "mitt"], [24, 47, "mitt"]] };
  if (ev === "cheer") { const up = abs(sin(age * 7)); return { ...p, dip: Math.round(5 - 9 * up), eyes: seed % 3 ? "smile" : "star", mouth: "grin", hands: [[-41, Math.round(8 + 5 * up), "palm"], [41, Math.round(8 + 5 * up), "palm"]], prop: "stars", on: true }; }
  if (mode === "away") return { ...p, dip: 5 + breath, eyes: "closed", mouth: "flat", gx: 0, gy: 0, prop: "zed" };
  if (ev === "wave" || mode === "knocking") { const w = Math.round(3 * sin(t * 9)); return { ...p, dip: breath, eyes: ev ? "smile" : "open", hands: [REST[0], [42 + w, 18, "f7"]] }; }
  if (ev === "talk") { const m = "sing" + [0, 2, 4, 1, 3][step(t, 9) % 5]; return { ...p, dip: breath, mouth: m, on: true, hands: boss ? [REST[0], [36 + Math.round(6 * sin(t * 7)), 30 + Math.round(7 * cos(t * 5)), "baton"]] : [REST[0], [33, 40 + Math.round(3 * sin(t * 6)), "f4"]] }; }
  if (mode === "blocked") return { ...p, dip: breath, eyes: "brow", mouth: "flat", hands: [[-13, 53, "mitt"], [11, 47, "f0"]], prop: "alert" };
  if (mode === "muted") return { ...p, dip: breath, eyes: "equal", mouth: "flat" };
  if (mode === "working") {
    const k = step(t, 7), hands = [0, 1].map((s) => { const down = (k + s) % 2 === 0 && k % 8 !== 6; return [(s * 2 - 1) * 21 + [3, -4, 0, 5][(floor(k / 2) + 3 * s) % 4], down ? 50 : 45, "mitt"]; });
    const mood = [["open", "o"], ["glasses", "smile"], ["open", "flat"], ["bits" + step(t, 2) % 4, "smile"]][(step(t, 1 / 11) + seed) % 4];
    return { ...p, dip: 1 + (k % 4 === 0 ? 1 : 0), eyes: mood[0], mouth: mood[1], gx: [-3, 3][step(t, .8) % 2], gy: 3, hands, prop: "keys", on: true };
  }
  /* nothing to do: mostly just there, now and then something to pass the time */
  const slot = step(t + seed % 60, 1 / 14), inn = (t + seed % 60) % 14, gag = (hash(b.name + slot) % 5 === 0 && inn < 11) ? hash(slot + b.name) % 5 : -1;
  if (gag === 0) return { ...p, dip: breath, hands: [REST[0], [30, inn % 5 < 2 ? 36 : 46, "f0"]], prop: "mug", eyes: inn % 5 < 2 ? "closed" : "open" };
  if (gag === 1) return { ...p, dip: breath, hands: [[-30, 47, "palm"], REST[1]], prop: "duck", gx: -4, gy: 2, mouth: "smirk" };
  if (gag === 2) return { ...p, dip: breath, gx: 0, gy: 3, hands: [[-15, 52, "f0"], [15, 52, "f0"]], prop: "cube", turn: min(9, floor(inn)), mouth: inn > 9 ? "grin" : "o", eyes: inn > 9 ? "smile" : "open" };
  if (gag === 3) { const up = inn % 4 < 1.2; return { ...p, dip: breath, eyes: "glasses", mouth: "smirk", hands: [REST[0], up ? [3, 36, "f4"] : REST[1]] }; }
  if (gag === 4 && inn < 4) return { ...p, dip: breath, eyes: "brow", mouth: "flat", hands: [REST[0], [40, 17, "vulcan"]] };
  return { ...p, dip: breath, neck: 0, eyes: (t + seed % 40 / 10) % 4.1 < .14 ? "closed" : "open", mouth: b.ears === false ? "flat" : "smile" };
}

export function draw(b, t, how) {
  const c = new Bits(W, H), p = pose(b, t, how), x = 64, o = 10, y = o + 12 + p.dip, foot = o + Math.round(47 + max(-2, p.dip * .6) + p.neck);
  neck(c, x, y + 34, foot); const part = (f) => { const k = new Bits(W, H); f(k); return k; };
  c.over(part((k) => { torso(k, x, foot, p.on && step(t, 3) % 2 === 0); k.solid(x - 20, foot + 3, 41, 20); }));
  c.over(part((k) => { helmet(k, x, y, t, p.on, kindOf(b)); k.solid(x - 27, y + 3, 55, 29); }));
  c.over(part((k) => { eyes(k, x, y + 14 + (p.dip > 3 ? 1 : 0), p.eyes, p.gx, p.gy); mouth(k, x, y + 22 + (p.dip > 3 ? 1 : 0), p.mouth); }), 0, 0, false);
  if (p.prop === "keys") c.over(part((k) => { keys(k, x, o + 55); k.solid(x - 36, o + 55, 73, 9); }));
  if (p.prop === "cube") c.over(part((k) => cube(k, x, o + 50, p.turn)));
  p.hands.forEach(([hx, hy, shape], i) => {
    if (i === 0 && p.prop === "duck") c.over(part((k) => duck(k, x + hx, o + hy - 1)));
    c.over(part((k) => { hand(k, x + hx, o + hy, shape); k.solid(x + hx - 7, o + hy, 15, 8); }));
    if (i === 1 && p.prop === "mug") c.over(part((k) => mug(k, x + hx, o + hy + 2, step(t, 4) % 2)));
  });
  if (p.prop === "stars") [[14, 24], [26, 8], [100, 10], [112, 26]].forEach(([sx, sy], i) => { if ((step(t, 5) + i) % 3) c.stamp(sx - 3, sy, STAR); });
  if (p.prop === "zed") for (let i = 0; i < 2; i++) { const d = (t * .35 + i * .5) % 1; c.stamp(x + 32 + Math.round(d * 12), o + 12 - Math.round(d * 16), ZED); }
  if (p.prop === "alert") { c.fill(x + 34, o + 1, 5, 11); c.fill(x + 34, o + 14, 5, 4); }
  return c;
}

/* ------------------------------------------------------------ on the page */

export const TINT = { robot: "#a9f0ff", boss: "#ffb04a", user: "#ffffff", dim: "#47707c", bad: "#ff7a68", ok: "#7df5c9" };
export const tint = (b) => b.away ? TINT.dim : b.rank === 2 ? TINT.boss : TINT.robot;
const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

export function paint(bits, color, canvas = h("canvas"), dark = "#04090d") {
  canvas.width = bits.w; canvas.height = bits.h;
  const g = canvas.getContext("2d"), im = g.createImageData(bits.w, bits.h), a = rgb(color), z = rgb(dark);
  bits.d.forEach((v, i) => { if (v) { const q = v === 1 ? a : z; im.data[i * 4] = q[0]; im.data[i * 4 + 1] = q[1]; im.data[i * 4 + 2] = q[2]; im.data[i * 4 + 3] = 255; } });
  g.putImageData(im, 0, 0); return canvas;
}
/* the head alone, one screen pixel per pixel, like on the pads */
const FACES = { "": ["open", "smile"], happy: ["smile", "grin"], away: ["closed", "flat"], blocked: ["brow", "flat"], cool: ["shades", "smirk"] };
export function head(b, mood = "", color = tint(b)) {
  const c = new Bits(86, 48), [e, m] = FACES[mood] || FACES[""];
  helmet(c, 43, 11, 2.05, false, kindOf(b)); eyes(c, 43, 25, e); mouth(c, 43, 33, m);
  const el = paint(c, color); el.className = "head"; el.setAttribute("aria-hidden", "true"); return el;
}
export function portrait(b, mode = "idle") { const el = paint(draw(b, 2.05, { mode, look: [0, 0] }), tint(b)); el.className = "bot"; el.setAttribute("aria-hidden", "true"); return el; }

/* the User is not a robot: an identity disc */
export function disc(size = 48, color = TINT.user, hollow = false) {
  const c = new Bits(size, size), m = (size - 1) / 2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const r = Math.hypot(x - m, y - m) / m, a = Math.atan2(y - m, x - m); if ((r < .98 && r > .84) || (r < .66 && r > .58 && abs(a) > .5) || (!hollow && r < .34 && r > .2) || (r < .84 && r > .66 && abs(abs(a) - PI / 2) < .09)) c.fill(x, y, 1, 1); }
  const el = paint(c, color); el.className = "head disc"; el.setAttribute("aria-hidden", "true"); return el;
}

/* a task is a disc that fills up */
const RING = "...#####.../..#.....#../.#.......#./#.........#/#.........#/#.........#/#.........#/#.........#/.#.......#./..#.....#../...#####...";
export function icon11(state) {
  const px = [], put = (x, y, w = 1, n = 1) => px.push(`M${x} ${y}h${w}v${n}h-${w}z`);
  if (state === "done") { [3, 2, 1, 0, 0, 0, 0, 0, 1, 2, 3].forEach((i, y) => { for (let x = i; x < 11 - i; x++) if (![[8, 3], [7, 4], [6, 5], [5, 6], [4, 7], [3, 6], [2, 5], [8, 4], [7, 5], [6, 6], [5, 7], [3, 5]].some(([a, b]) => a === x && b === y)) put(x, y); }); }
  else RING.split("/").forEach((r, y) => { for (let x = 0; x < 11; x++) if (r[x] === "#" && !(state === "idea" && (x + y) % 2)) put(x, y); });
  if (state === "doing") { put(2, 6, 7); put(2, 7, 7); put(3, 8, 5); }
  if (state === "review") put(4, 4, 3, 3);
  if (state === "blocked") { put(5, 2, 1, 4); put(5, 7, 1, 2); }
  if (state === "dropped") put(3, 5, 5);
  return s("svg", { viewBox: "0 0 11 11", class: "disc11 " + state, "aria-hidden": "true", "shape-rendering": "crispEdges" }, s("path", { d: px.join(""), fill: "currentColor" }));
}

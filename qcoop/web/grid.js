/* The Grid. One small pixel canvas, enlarged, so everything has the size of the
   robots' own pixels. What you see means something:
     a tower      a task: outline = waiting, filling = in the works, lit = done
     the beam     the I/O tower, through which the User talks to the programs
     light cycles messages, from who wrote to who reads. White: the User. Orange: the moderator
   Time stands still while the session is frozen. */
"use strict";
import { h, hash, rng } from "./dom.js";
import { W, H, draw, paint, tint, TINT } from "./robots.js";

const { sin, abs, min, max, floor, round, PI } = Math;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + .5) / 16);
const SKY = ["#03060a", "#050c12", "#07131b", "#0a1d28", "#0e2b39", "#15404f", "#2a6b7c"].map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
const LINE = "#12414f", EDGE = "#7fe9ff", CYCLE = ["..###....", ".######..", "#########", "##.###.##", ".#.....#."];
const still = matchMedia("(prefers-reduced-motion: reduce)");

export function grid(onSeats) {
  const canvas = h("canvas", { class: "scene" }), glow = h("canvas", { class: "scene glow", "aria-hidden": "true" }), g = canvas.getContext("2d"), gg = glow.getContext("2d");
  const G = { px: 2, w: 0, h: 0, hz: 0, bus: 0, cx: 0, rows: [] };
  let robots = [], towers = [], state = "open", back = null, t = 0, last = 0, raf = 0, mouse = null, shock = null;
  const seats = new Map(), runs = [], gone = [];

  /* ---------------------------------------------------------- layout */

  function size() {
    const box = canvas.parentElement?.getBoundingClientRect(); if (!box?.width) return;
    const n = robots.length, slot = 86;
    G.px = n * slot <= box.width / 2 - 16 ? 2 : 1;
    const w = Math.ceil(box.width / G.px), hh = Math.ceil(box.height / G.px), bus = hh - floor(44 / G.px);
    if (w !== G.w || hh !== G.h) { G.w = w; G.h = hh; for (const c of [canvas, glow]) { c.width = w; c.height = hh; } g.imageSmoothingEnabled = false; back = null; }
    G.bus = bus; G.hz = bus - round(46 / G.px * 1.15); G.cx = floor(w / 2);
    canvas.style.setProperty("--px", G.px); glow.style.setProperty("--px", G.px);
    /* one row if they fit, else terraces like an arena */
    const per = max(1, floor((w - 16) / slot)), rows = min(3, Math.ceil(n / per) || 1), each = Math.ceil(n / rows) || 1;
    /* a robot is 65 high and its name 15; stands are staggered, so names fall between the heads in front */
    const step = rows > 1 ? max(44, min(80, floor((bus - 54 / G.px - 65) / (rows - 1)))) : 0;
    G.rows = Array.from({ length: rows }, (_, r) => bus - r * step);
    robots.forEach((b, i) => {
      const r = floor(i / each), here = min(each, n - r * each), gap = min(118, (w - 16) / (here + (rows > 1 ? .5 : 0))), x = round(G.cx + (i % each - (here - 1) / 2 + (rows > 1 ? (r % 2 ? -.25 : .25) : 0)) * gap), old = seats.get(b.name);
      seats.set(b.name, { ...old, b, x, y: G.rows[r], row: r, gap, at: old?.at ?? x, born: old?.born ?? t });
    });
    onSeats(robots.map((b) => { const p = seats.get(b.name); return { name: b.name, x: p.x * G.px, y: p.y * G.px, w: min(p.gap, 118) * G.px, px: G.px }; }),
      towers.map((task, i) => { const p = plot(task, i); return { task, x: p.x * G.px, y: (p.y - 7) * G.px, w: p.w * G.px, h: (p.tall + 7) * G.px }; }));
  }

  /* ---------------------------------------------------------- what stands still */

  function backdrop() {
    back = h("canvas"); back.width = G.w; back.height = G.h;
    const b = back.getContext("2d"), im = b.createImageData(G.w, G.h), r = rng(8404), { w, h: hh, hz, cx } = G;
    for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
      const dx = abs(x - cx) / w, d = y < hz ? (hz - y) / hz : (y - hz) / (hh - hz);
      const v = y < hz ? max(0, 1 - d * 1.25) ** 2.2 * (4.4 - dx * 4.6) + max(0, .5 - dx * 3) * 1.6 * (1 - d * .5) : max(0, 1 - d * 1.5) ** 2 * (3.2 - dx * 4.4);
      const c = SKY[max(0, min(6, floor(max(0, v) + BAYER[(y & 3) * 4 + (x & 3)])))], i = (y * w + x) * 4;
      im.data[i] = c[0]; im.data[i + 1] = c[1]; im.data[i + 2] = c[2]; im.data[i + 3] = 255;
    }
    b.putImageData(im, 0, 0);
    /* the Outlands */
    let y = 8; b.fillStyle = "#050b11"; for (let x = 0; x < w; x++) { if (x % 3 === 0) y += floor(r() * 5) - 2; y = max(3, min(17, y)); const far = min(1, abs(x - cx) / (w * .22)); b.fillRect(x, hz - round(y * far), 1, round(y * far)); }
    for (let i = 0; i < w / 9; i++) { const x = floor(r() * w), k = 2 + floor(r() * 7); b.fillStyle = "#081620"; b.fillRect(x, hz - k, 2 + floor(r() * 6), k); if (r() < .3) { b.fillStyle = "#1d5a6b"; b.fillRect(x + 1, hz - k + 1, 1, 1); } }
    /* the floor */
    b.fillStyle = "#1c6072"; b.fillRect(0, hz, w, 1);
    for (let k = 1; k < 40; k++) { const yy = hz + round(k * k * .55 + k * .9); if (yy >= hh) break; b.fillStyle = k < 3 ? "#0c2a35" : LINE; b.globalAlpha = .75; b.fillRect(0, yy, w, 1); }
    const n = G.bus - hz, at = (k, j) => round(cx + k * 64 * (.16 + .84 * j / n));
    b.fillStyle = LINE;
    for (let k = -60; k <= 60; k++) for (let j = 1; j < n; j++) { const x0 = at(k, j), x1 = at(k, j + 1); if (max(x0, x1) < 0 || min(x0, x1) > w) break; const run = max(1, abs(x1 - x0)); b.globalAlpha = min(.85, 2.4 / run); b.fillRect(min(x0, x1), hz + j, run, 1); }
    b.globalAlpha = 1;
  }

  /* ---------------------------------------------------------- the city: one tower per task */

  function plot(task, i) {
    const { hz, cx } = G, side = floor(cx - 30), pitch = max(7, min(27, side / max(1, Math.ceil(towers.length / 2))));
    const r = rng(hash("tower" + task.id) + task.id * 77), w = max(5, round(pitch * (.62 + r() * .26))), tall = min(hz - 6, round((26 + r() * 40) * (G.px === 1 ? 1.5 : 1))), k = floor(i / 2);
    const x = round(i % 2 ? cx + 22 + k * pitch + r() * 3 : cx - 22 - k * pitch - w - r() * 3);
    return { r, w, tall, x, y: hz - tall, cut: r() < .5 };
  }
  function city() {
    const { hz } = G;
    towers.forEach((task, i) => {
      const { r, w, tall, x, y, cut } = plot(task, i);
      const col = { blocked: "#ff6a5a", done: "#7fe0f0", review: "#ffc56b", doing: "#57c7dc" }[task.state] || "#23586a";
      const box = (X, Y, a, b, c) => { g.fillStyle = c; g.fillRect(X, Y, a, b); };
      box(x, y, w, tall, "#050d14");
      if (task.state === "idea") { for (let j = 0; j < tall; j += 3) { box(x, y + j, 1, 1, col); box(x + w - 1, y + j, 1, 1, col); } for (let j = 0; j < w; j += 3) box(x + j, y, 1, 1, col); return; }
      box(x, y, 1, tall, col); box(x + w - 1, y, 1, tall, col); box(x, y, w, 1, col); if (cut) { box(x + 2, y - 3, w - 4, 1, col); box(x + 2, y - 3, 1, 3, col); box(x + w - 3, y - 3, 1, 3, col); }
      if (task.state === "doing") { const lvl = round(tall * (.25 + .5 * ((t * .12 + i * .3) % 1))); for (let j = 2; j < lvl; j += 3) box(x + 2, hz - j, w - 4, 1, "#1f7389"); box(x + 1, hz - lvl, w - 2, 1, "#d8fbff"); }
      if (task.state === "review") { for (let j = 3; j < tall - 1; j += 3) box(x + 2, y + j, w - 4, 1, "#7a5a26"); if (floor(t * 2) % 2) box(x + floor(w / 2), y - 5, 1, 4, col); }
      if (task.state === "blocked") { box(x + floor(w / 2), y + 4, 1, 6, col); box(x + floor(w / 2), y + 12, 1, 2, col); }
      if (task.state === "done") { for (let j = 3; j < tall - 2; j += 3) for (let q = 2; q < w - 2; q += 2) if (r() < .62) box(x + q, y + j, 1, 1, r() < .16 ? "#ffffff" : "#58c4d8"); box(x + floor(w / 2), y - 6, 1, 6, col); if (floor(t * 1.3 + i) % 3) box(x + floor(w / 2), y - 7, 1, 1, "#ffffff"); }
      /* glass floor */
      g.globalAlpha = .28; for (let j = 1; j < min(tall, 16); j += 2) { box(x, hz + j, 1, 1, col); box(x + w - 1, hz + j, 1, 1, col); } g.globalAlpha = 1;
    });
  }
  function beam() {
    const { hz, cx } = G, off = state === "closed", hot = shock ? max(0, 1 - (t - shock.t) / 2.4) : 0, w = off ? 0 : 1 + round(hot * 9);
    g.fillStyle = "#050d14"; g.fillRect(cx - 9, hz - 7, 19, 7); g.fillStyle = "#4fb4c8"; g.fillRect(cx - 9, hz - 7, 19, 1); g.fillRect(cx - 5, hz - 10, 11, 1); g.fillRect(cx - 9, hz - 7, 1, 7); g.fillRect(cx + 9, hz - 7, 1, 7);
    if (off) return;
    const lit = hot > 0 && shock.color || "#ffffff";
    for (let y = 0; y < hz - 10; y++) for (let k = -w - 4; k <= w + 4; k++) { const e = 1 - abs(k) / (w + 5), on = e * (.55 + .2 * sin(t * 2.2 + y * .09)) + hot * .4 > BAYER[(y & 3) * 4 + ((k + 40) & 3)]; if (abs(k) <= w / 2 || on) { g.fillStyle = abs(k) <= w / 2 ? "#ffffff" : hot ? lit : "#7fdcef"; g.fillRect(cx + k, y, 1, 1); } }
    for (let j = 1; j < G.bus - hz; j++) if ((j + floor(t * 6)) % 3) { g.fillStyle = j < 14 ? "#8fe6f6" : "#2f7f92"; g.fillRect(cx - (j % 2), hz + j, 1, 1); }
    if (hot > 0) { const rad = (1 - hot) * G.w * .75; g.fillStyle = lit; for (let a = 0; a < 260; a++) { const q = a / 260 * PI, x = round(cx + Math.cos(q) * rad), y = round(hz + sin(q) * rad * .22); if (y < G.bus) g.fillRect(x, y, 2, 1); } }
  }

  /* ---------------------------------------------------------- robots */

  function mode(b) { return b.state === "knocking" ? "knocking" : b.away ? "away" : b.muted ? "muted" : b.status === "working" ? "working" : b.status === "blocked" ? "blocked" : "idle"; }
  function sprite(p) {
    const how = { mode: mode(p.b), ev: t < p.till ? p.ev : "", age: t - (p.since || 0), look: !mouse ? [0, 0] : [max(-4, min(4, round((mouse[0] / G.px - p.x) / 40))), max(-3, min(3, round((mouse[1] / G.px - p.y + 40) / 26)))] };
    /* the LCD style: twelve poses a second are enough */
    const tick = floor(t * 12) / 12, key = [tick, how.mode, how.ev, how.look, p.b.rank, p.b.model].join();
    if (p.key !== key) { p.key = key; p.img = paint(draw(p.b, tick, how), how.mode === "knocking" ? "#e9fbff" : how.mode === "blocked" ? TINT.bad : how.mode === "muted" ? "#6fa3b0" : tint(p.b), p.img); }
    return p.img;
  }
  function voxels(img, x, y, p, seed) {             // 0 is dust, 1 is a robot
    const n = 4, col = "#dffaff";
    for (let j = 0; j < H; j += n) for (let i = 0; i < W; i += n) {
      const q = (hash(seed + i * 131 + j * 7) % 1000) / 1000, at = (1 - j / H) * .55 + q * .45, k = max(0, min(1, (p * 1.35 - at) / .3));
      if (k >= 1) g.drawImage(img, i, j, n, n, x + i, y + j, n, n);
      else if (k > 0) { g.drawImage(img, i, j, n, n, round(x + i + (q - .5) * 46 * (1 - k)), round(y + j - (1 - k) * (18 + q * 40)), n, n); if (q > .8) { g.fillStyle = col; g.fillRect(round(x + i + (q - .5) * 46 * (1 - k)), round(y + j - (1 - k) * (18 + q * 40)), 2, 2); } }
    }
  }
  function terrace(y, r) {
    g.fillStyle = "#03070bf2"; g.fillRect(0, y, G.w, r ? 58 : G.h - y);
    g.fillStyle = state === "closed" ? "#16414e" : state === "frozen" ? "#5f8fa0" : EDGE; g.fillRect(0, y, G.w, 1);
    g.fillStyle = "#0c2a35"; g.fillRect(0, y + 2, G.w, 1);
  }
  function crew() {
    for (let r = G.rows.length - 1; r >= 0; r--) {
      for (const p of seats.values()) if (p.row === r) {
        const img = sprite(p), x = round(p.at) - W / 2, y = p.y - H + 1, age = t - p.born;
        if (age < 1.3) { g.fillStyle = `rgba(190,245,255,${max(0, .5 - age * .42)})`; g.fillRect(round(p.at) - 22, 0, 45, p.y); voxels(img, x, y, age / 1.3, p.b.name.length); } else g.drawImage(img, x, y);
      }
      for (const p of gone) if (p.row === r) voxels(p.img, round(p.at) - W / 2, p.y - H + 1, 1 - (t - p.died) / 1.1, p.b.name.length);
      terrace(G.rows[r], r);
    }
    for (let i = gone.length; i--;) if (t - gone[i].died > 1.1) gone.splice(i, 1);
  }

  /* ---------------------------------------------------------- light cycles */

  function track(from, to, lane) {
    const a = seats.get(from), b = seats.get(to), L = G.bus + 5 + lane * 3, start = a ? [[a.x, a.y + 1], [a.x, L]] : [[G.cx, G.hz], [G.cx, L]], end = b ? [[b.x, L], [b.x, b.y + 1]] : [[G.cx, L], [G.cx, G.hz]];
    return [...start, ...end];
  }
  const long = (pts) => pts.slice(1).reduce((n, p, i) => n + abs(p[0] - pts[i][0]) + abs(p[1] - pts[i][1]), 0);
  function traffic() {
    for (let i = runs.length; i--;) {
      const q = runs[i], len = q.len ||= long(q.pts), pos = (t - q.t) * q.v; if (pos < 0) continue;
      if (pos > len + 150) { runs.splice(i, 1); continue; }
      let s0 = 0, tip = null;
      for (let k = 1; k < q.pts.length; k++) {
        const [x0, y0] = q.pts[k - 1], [x1, y1] = q.pts[k], n = abs(x1 - x0) + abs(y1 - y0), a = max(0, pos - 150 - s0), b = min(n, pos - s0);
        if (b > a) { const dx = Math.sign(x1 - x0), dy = Math.sign(y1 - y0); g.fillStyle = q.color; g.globalAlpha = pos > len ? max(0, 1 - (pos - len) / 150) : 1; g.fillRect(min(x0 + dx * a, x0 + dx * b), min(y0 + dy * a, y0 + dy * b), dx ? b - a : 1, dy ? b - a : 1); g.globalAlpha = 1; if (b < n && pos < len) tip = [x0 + dx * b, y0 + dy * b, dx]; }
        s0 += n;
      }
      if (tip) { const [x, y, dx] = tip; g.fillStyle = "#ffffff"; if (dx) CYCLE.forEach((r, j) => { for (let c = 0; c < 9; c++) if (r[dx > 0 ? c : 8 - c] === "#") g.fillRect(round(x) - 4 + c, y - 4 + j, 1, 1); }); else g.fillRect(x - 1, round(y) - 1, 3, 3); }
      if (pos >= len && !q.there) { q.there = true; q.done?.(); }
    }
  }

  /* ---------------------------------------------------------- the loop */

  function frame(ms) {
    raf = requestAnimationFrame(frame);
    if (ms - last < 45) return;                       // about 20 a second
    const dt = min(.1, (ms - last) / 1000); last = ms;
    if (state !== "frozen") t += dt;
    paintAll(dt);
  }
  function paintAll(dt = 0) {
    if (!G.w) size(); if (!G.w) return;
    if (!back) backdrop();
    for (const p of seats.values()) p.at += (p.x - p.at) * min(1, dt * 7);
    g.drawImage(back, 0, 0); beam(); city(); crew(); traffic();
    gg.clearRect(0, 0, G.w, G.h); gg.drawImage(canvas, 0, 0);
  }
  addEventListener("resize", () => { size(); paintAll(); });
  addEventListener("pointermove", (e) => { const r = canvas.getBoundingClientRect(); mouse = [e.clientX - r.left, e.clientY - r.top]; }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => { mouse = null; });

  const happen = (name, ev, secs) => { const p = seats.get(name); if (p) Object.assign(p, { ev, since: t, till: t + secs }); };
  return {
    els: [canvas, glow],
    set(list, tasks, st) {
      const names = new Set(list.map((b) => b.name));
      for (const [n, p] of seats) if (!names.has(n)) { seats.delete(n); if (p.img) gone.push({ ...p, died: t }); }
      robots = list; towers = tasks.filter((x) => x.state !== "dropped"); state = st; size(); if (still.matches || !raf) paintAll();
    },
    happen,
    send(from, to, color) {
      if (still.matches) return;
      const lane = runs.length % 3, all = to.length ? to : [...seats.keys()].filter((n) => n !== from);
      for (const n of all.slice(0, 14)) { const pts = track(from, n, lane), len = long(pts); runs.push({ pts, len, t, v: max(240, len / 1.1), color }); }
    },
    order(color) { shock = { t, color }; for (const n of seats.keys()) happen(n, "wow", 2.2); },
    forget() { seats.clear(); gone.length = 0; runs.length = 0; },
    start() { size(); if (!raf && !still.matches) raf = requestAnimationFrame(frame); else paintAll(); },
  };
}

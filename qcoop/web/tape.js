/* The tape: the whole session on one strip, read like a sequence diagram. A lane for everybody, a mark for
   everything that happened, a thin line from who wrote to who was meant. Click a mark to go there. In a
   replay it is the scrubber. Long silences are cut short, and the cut is visible. */
"use strict";
import { h, put } from "./dom.js";
import { plain } from "./md.js";
import { TINT } from "./robots.js";
import { showTip, hideTip } from "./tip.js";

const { min, max, round, abs } = Math;
const BACK = "#07121a";                              // --panel
const QUIET = 15 * 60, PAD = 10, STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 240, 720, 1440, 10080].map((m) => m * 60);
const MARKS = ["say", "order", "goal", "task", "freeze", "thaw"];
const hue = (rank) => rank === 3 ? TINT.user : rank === 2 ? TINT.boss : TINT.robot;
const clock = (ts) => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = (ts) => new Date(ts * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

export function tape({ pick, scrub }) {
  const canvas = h("canvas", { tabindex: "0", role: "slider", "aria-label": "Timeline of the session", "aria-valuemin": "0" }), names = h("div", { class: "names", "aria-hidden": "true" }), el = h("section", { id: "tape", class: "panel", "aria-label": "Timeline" }, h("h2", { class: "label" }, "Timeline"), names, canvas), g = canvas.getContext("2d");
  let ev = [], lanes = [], at = [], cuts = [], cut = null, seen = null, hot = -1, W = 0, H = 0, row = 12, focus = -1, drag = false;

  /* seconds → pixels, with every silence longer than QUIET drawn as QUIET */
  function scale() {
    const t = []; let sum = 0; cuts = [];
    ev.forEach((e, i) => { if (i) { const gap = max(0, e.ts - ev[i - 1].ts); if (gap > QUIET * 1.5) cuts.push(i); sum += gap > QUIET * 1.5 ? QUIET : gap; } t.push(sum); });
    at = t.map((x) => PAD + (sum ? x / sum : .5) * (W - 2 * PAD));
  }
  const where = (ts) => { let i = ev.findIndex((e) => e.ts >= ts); if (i < 0) return at.at(-1); if (!i) return at[0]; const a = ev[i - 1].ts, b = ev[i].ts; return at[i - 1] + (at[i] - at[i - 1]) * (b > a ? (ts - a) / (b - a) : 1); };
  const mid = (n) => { const i = lanes.findIndex((l) => l.name === n); return i < 0 ? null : round(4 + row * (i + .5)); };

  function size() {
    row = lanes.length > 7 ? max(4, Math.floor(84 / lanes.length)) : innerHeight > 860 ? 16 : 13;
    const w = canvas.clientWidth, n = lanes.length * row + 20, d = devicePixelRatio || 1; if (!w) return false;
    canvas.style.setProperty("--h", n + "px"); names.style.setProperty("--row", (lanes.length > 7 ? 12 : row) + "px");
    if (canvas.width !== round(w * d) || canvas.height !== round(n * d)) { canvas.width = round(w * d); canvas.height = round(n * d); }
    W = w; H = n; g.setTransform(d, 0, 0, d, 0, 0); return true;
  }
  function draw() {
    if (!ev.length || !size()) return;
    scale(); g.clearRect(0, 0, W, H);
    const rect = (x, y, w, n, c, a = 1) => { g.globalAlpha = a; g.fillStyle = c; g.fillRect(round(x), round(y), w, n); g.globalAlpha = 1; }, foot = 4 + lanes.length * row;
    if (seen && cut === null) { const a = where(seen[0]) - 5, b = where(seen[1]) + 5; rect(a, 1, round(b - a), foot + 1, "#4fd3ea", .11); for (const x of [a, b - 1]) rect(x, 1, 1, foot + 1, "#4fd3ea", .8); for (const [x, y] of [[a, 1], [b - 4, 1], [a, foot + 1], [b - 4, foot + 1]]) rect(x, y, 4, 1, "#a9f0ff"); }
    for (const l of lanes) { rect(PAD, mid(l.name), W - 2 * PAD, 1, "#0f2a35"); const x = where(l.from); rect(x, mid(l.name), at.at(-1) - x, 1, "#24596a"); }
    let cold = null; ev.forEach((e, i) => { if (e.kind === "freeze") cold = at[i]; if (cold !== null && (e.kind === "thaw" || i === ev.length - 1)) { rect(cold, 2, max(2, at[i] - cold), foot - 2, "#a9f0ff", .13); cold = null; } });
    for (const i of cuts) { const a = at[i - 1] + 5, b = at[i] - 5; if (b - a > 12) { rect(a, 2, round(b - a), foot - 2, BACK); for (const l of lanes) for (let x = a; x < b; x += 6) rect(x, mid(l.name), 2, 1, "#24596a"); } }
    /* hours */
    const span = ev.at(-1).ts - ev[0].ts, step = STEPS.find((s) => span / s <= W / 110) || STEPS.at(-1); let free = -99, last = "";
    g.font = "11px Departure, monospace"; g.textBaseline = "top";
    const label = (ts) => { const x = where(ts), d = day(ts), t = d !== last ? `${d}  ${clock(ts)}` : clock(ts), w = g.measureText(t).width, X = max(0, min(W - w, x - (free < 0 ? 0 : w / 2))); if (X < free + 14) return; rect(x, foot + 2, 1, 3, "#24596a"); g.fillStyle = "#84a2ac"; g.fillText(t, round(X), foot + 7); free = X + w; last = d; };
    label(ev[0].ts); const off = new Date(ev[0].ts * 1000).getTimezoneOffset() * 60; for (let t = Math.ceil((ev[0].ts - off) / step) * step + off; t < ev.at(-1).ts; t += step) label(t);
    /* who to whom, below the marks */
    ev.forEach((e, i) => {
      const y = mid(e.who), c = hue(e.rank); if (y === null) return;
      if (e.kind === "order") return rect(at[i] - 1, 2, 2, foot - 2, c, .95);
      if (e.kind !== "say") return;
      const to = e.to.length ? e.to.map(mid).filter((v) => v !== null) : lanes.map((l) => mid(l.name)), a = min(y, ...to), b = max(y, ...to);
      rect(at[i], a, 1, b - a, c, e.to.length ? .5 : .22); if (e.to.length) for (const v of to) rect(at[i] - 1, v - 1, 3, 3, c, .75);
    });
    ev.forEach((e, i) => {
      const y = mid(e.who), x = at[i], c = hue(e.rank), d = e.data; if (y === null || !MARKS.includes(e.kind)) return;
      if (e.kind === "say") rect(x - 1, y - 4, 3, 9, c);
      else if (e.kind === "order" || e.kind === "goal") { rect(x - 3, y - 3, 7, 7, c); rect(x - 1, y - 1, 3, 3, "#04080c"); }
      else if (e.kind === "task") { const v = d.state === "done" ? TINT.ok : d.do === "block" ? TINT.bad : d.do === "submit" ? TINT.boss : "#4fd3ea", yy = mid(d.owner) ?? y; rect(x - 3, yy - 3, 7, 7, "#04080c"); rect(x - 2, yy - 2, 5, 5, v); if (d.state !== "done" && d.do !== "block") rect(x - 1, yy - 1, 3, 3, "#04080c"); }
    });
    if (cut !== null) { const x = cut > 0 ? at[min(cut, at.length) - 1] : at[0]; rect(x + 1, 0, W - x, foot + 2, BACK, .8); rect(x, 0, 1, foot + 5, "#ffffff"); rect(x - 3, 0, 7, 3, "#ffffff"); }
    if (hot >= 0 && at[hot] !== undefined) rect(at[hot], 0, 1, foot + 4, "#ffffff");
  }

  const VERB = { add: "adds", claim: "takes", progress: "reports on", block: "is stuck on", submit: "hands in", accept: "accepts", return: "returns", assign: "assigns", drop: "drops", reopen: "reopens" };
  function tell(e) {
    const who = e.who === "human" ? "You" : e.who, d = e.data, to = e.to.map((n) => n === "human" ? "you" : n).join(", ") || "everyone";
    if (e.kind === "task") return `${who}: task ${e.task} ${d.state === "done" ? "done" : VERB[d.do] ? "· " + VERB[d.do] : ""}\n${d.title}\n${clock(e.ts)}`;
    if (e.kind === "freeze" || e.kind === "thaw") return `${e.kind === "freeze" ? "Frozen" : "Running again"}\n${clock(e.ts)}`;
    if (e.kind === "goal") return `The goal\n${plain(e.body, 180)}\n${clock(e.ts)}`;
    return `${e.kind === "order" ? "Order No. " + d.no + ", " : ""}${who} to ${to}\n${plain(e.body, 180)}\n${clock(e.ts)} · #${e.seq}`;
  }
  function near(x, y) {
    let best = -1, d0 = 11;
    ev.forEach((e, i) => { if (!MARKS.includes(e.kind)) return; const v = mid(e.kind === "task" ? e.data.owner || e.who : e.who), d = abs(at[i] - x) + (v === null ? 9 : min(6, abs(v - y) / 4)); if (d < d0) { d0 = d; best = i; } });
    return best;
  }
  const spot = (i) => { const r = canvas.getBoundingClientRect(), x = r.left + at[i]; return { left: x, right: x, top: r.top, bottom: r.bottom }; };
  const frame = (x) => { let n = 0; while (n < at.length && at[n] <= x + 1) n++; return n; };
  canvas.addEventListener("pointermove", (e) => {
    if (drag) return scrub(frame(e.offsetX));
    if (e.pointerType === "touch") return;
    const i = near(e.offsetX, e.offsetY); canvas.classList.toggle("hit", i >= 0 || cut !== null);
    if (i !== hot) { hot = i; draw(); if (i >= 0) showTip(spot(i), tell(ev[i])); else hideTip(); }
  });
  canvas.addEventListener("pointerleave", () => { if (hot >= 0) { hot = -1; hideTip(); draw(); } });
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    if (cut !== null) { drag = true; canvas.setPointerCapture(e.pointerId); return scrub(frame(e.offsetX)); }
    const i = near(e.offsetX, e.offsetY); let n = i;
    if (n < 0) { n = 0; at.forEach((x, k) => { if (abs(x - e.offsetX) < abs(at[n] - e.offsetX)) n = k; }); }
    focus = n; pick(ev[n].seq);
  });
  for (const k of ["pointerup", "pointercancel"]) canvas.addEventListener(k, () => { drag = false; });
  canvas.addEventListener("keydown", (e) => {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (!d && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    if (cut !== null) return scrub(e.key === "Home" ? 0 : e.key === "End" ? ev.length : max(0, min(ev.length, cut + d)));
    let i = e.key === "Home" ? 0 : e.key === "End" ? ev.length - 1 : focus < 0 ? ev.length - 1 : focus;
    do i += d || (e.key === "Home" ? 1 : -1); while (ev[i] && !["say", "order", "goal"].includes(ev[i].kind));
    if (!ev[i]) return;
    focus = hot = i; draw(); canvas.setAttribute("aria-valuenow", i); canvas.setAttribute("aria-valuetext", tell(ev[i]).replace(/\n/g, ", ")); showTip(spot(i), tell(ev[i])); pick(ev[i].seq);
  });
  canvas.addEventListener("blur", () => { hot = -1; hideTip(); draw(); });
  new ResizeObserver(draw).observe(canvas);
  document.fonts?.ready.then(draw);

  return {
    el,
    /* all: every event of the session. at: how many of them have happened yet in a replay, or null */
    set(all, crew, at_) {
      if (hot >= 0) hideTip(); ev = all; cut = at_; hot = -1; focus = min(focus, ev.length - 1);
      const from = new Map([["human", ev[0]?.ts || 0]]); for (const e of ev) if (e.kind === "join" && !from.has(e.who)) from.set(e.who, e.ts);
      const rank = new Map(crew.map((b) => [b.name, b.rank]));
      lanes = [...from].map(([name, t]) => ({ name, from: t, rank: name === "human" ? 3 : rank.get(name) || 1 })).sort((a, b) => b.rank - a.rank || a.from - b.from);
      put(names, lanes.length <= 7 ? lanes.map((l) => h("span", { class: l.rank === 3 ? "user" : l.rank === 2 ? "boss" : "" }, l.name === "human" ? "You" : l.name)) : h("span", {}, lanes.length - 1 + " agents"));
      canvas.setAttribute("aria-valuemax", ev.length); canvas.setAttribute("aria-valuenow", cut ?? ev.length);
      el.hidden = cut === null && ev.filter((e) => e.kind === "say" || e.kind === "order").length < 2;
      draw();
    },
    look(a, b) { if (seen?.[0] === a && seen[1] === b) return; seen = [a, b]; draw(); },
  };
}

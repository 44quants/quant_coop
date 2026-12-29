/* The yard behind the flock: sky by the real clock, a barn with your light on,
   and a string of lights with one bulb per task. Freeze the coop and it snows. */
"use strict";
import { s, rng } from "./dom.js";

const W = 1600, H = 250, FAR = -3200;      /* the land goes on to the left, for very wide screens */
const poly = (pts, fill, more = {}) => s("polygon", { points: pts, fill, ...more });
const path = (d, fill, more = {}) => s("path", { d, fill, ...more });

export function skyName(t = new Date()) {
  const x = t.getHours() + t.getMinutes() / 60;
  return x < 5.5 || x >= 20 ? "night" : x < 8.5 ? "dawn" : x < 15.5 ? "day" : "dusk";
}

function tree(x, y, k, col) {
  /* a bare winter tree, drawn like a feather */
  const b = []; for (let i = 0; i < 6; i++) { const yy = -18 - i * 13, l = 24 - i * 3; b.push(`M0 ${yy}L${l} ${yy - l * .9}M0 ${yy - 5}L${-l} ${yy - 5 - l * .9}`); }
  return s("path", { d: "M0 0V-104" + b.join(""), stroke: col, "stroke-width": 3.4, fill: "none", "stroke-linecap": "round", transform: `translate(${x} ${y}) scale(${k})` });
}
function pine(x, y, k, cls) {
  return s("g", { class: cls, transform: `translate(${x} ${y}) scale(${k})` }, poly("0,-92 20,-50 -20,-50", "currentColor"), poly("0,-70 27,-24 -27,-24", "currentColor"), poly("0,-46 33,2 -33,2", "currentColor"));
}
function barn(x, y) {
  const red = "#b8402f", dark = "#8f2e22", trim = "#f1e2c4";
  return s("g", { transform: `translate(${x} ${y}) scale(.84)` },
    /* silo */
    s("rect", { x: 128, y: -122, width: 40, height: 122, fill: "#8fa0a2" }), path("M128-122a20 20 0 0140 0z", "#c7d0cc"),
    s("path", { d: "M128-98h40M128-74h40M128-50h40M128-26h40", stroke: "#6f8285", "stroke-width": 2 }),
    /* house */
    poly("0,0 0,-68 18,-102 60,-124 102,-102 120,-68 120,0", red), s("path", { d: "M14 0V-86M30 0V-100M46 0V-110M74 0V-110M90 0V-100M106 0V-86", stroke: dark, "stroke-width": 1.6 }),
    s("path", { d: "M-7-64L14-105L60-129L106-105L127-64", stroke: trim, "stroke-width": 7, fill: "none", "stroke-linejoin": "round" }),
    s("rect", { x: 36, y: -50, width: 48, height: 50, fill: dark }), s("path", { d: "M36-50H84V0H36zM36-50L84 0M84-50L36 0", stroke: trim, "stroke-width": 3.4, fill: "none" }),
    /* your window */
    s("circle", { cx: 60, cy: -82, r: 30, class: "glow" }), s("rect", { x: 48, y: -96, width: 24, height: 26, class: "lit" }), s("path", { d: "M48-96h24v26h-24zM60-96v26M48-83h24", stroke: trim, "stroke-width": 2.6, fill: "none" }),
    /* weather vane */
    s("path", { d: "M60-128V-152M48-144H72", stroke: "#10191f", "stroke-width": 2.4 }), path("M51-152C48-160 54-164 58-160C61-168 68-165 67-159L73-156L67-154C65-150 56-149 51-152Z", "#10191f"));
}

export function yard() {
  const r = rng(8404), stars = [];
  for (let i = 0; i < 340; i++) { const big = r() > .9; stars.push(s("circle", { cx: (FAR + r() * (W - FAR)).toFixed(0), cy: (r() * 150).toFixed(0), r: big ? 1.7 : .5 + r() * .7, class: big ? "tw" : null })); }
  const flakes = []; for (let i = 0; i < 260; i++) flakes.push(s("circle", { cx: (FAR + r() * (W - FAR)).toFixed(0), cy: (r() * H - H).toFixed(0), r: (1 + r() * 2).toFixed(1) }));
  const lights = s("g", { class: "lights" });
  const el = s("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "xMaxYMax slice", class: "scene", "aria-hidden": "true" },
    s("g", { class: "stars", fill: "#f6ecd8" }, stars),
    s("circle", { cx: 1100, cy: 52, r: 44, class: "halo" }), s("circle", { cx: 1100, cy: 52, r: 25, class: "orb" }), path("M1092 34a25 25 0 1026 32a21 21 0 01-26-32z", "#d9c9a4", { class: "crater", opacity: .35 }),
    path("M-3200 160C-2900 120-2600 176-2300 158C-1950 134-1700 180-1400 160C-1100 138-800 178-500 152C-300 136-140 200 0 186C180 128 330 168 520 150C740 128 860 176 1060 152C1260 130 1420 158 1600 138V250H-3200Z", "currentColor", { class: "hill1" }),
    [-2700, -2210, -2170, -1500, -1060, -1015, -560, -240, 90, 330].map((x, i) => pine(x, 174, .45 + (i % 3) * .1, "pines1")), [-2450, -1300, -330].map((x) => tree(x, 206, .8, "#0f1d24")), [-1840, -1790, -760].map((x, i) => pine(x, 208, .6 + i * .12, "pines2")), pine(700, 176, .5, "pines1"), pine(738, 172, .62, "pines1"), pine(1010, 168, .55, "pines1"), pine(1560, 160, .7, "pines1"),
    path("M-3200 200C-2800 178-2500 210-2100 196C-1700 180-1400 212-1000 198C-640 184-300 236 0 214C240 176 420 206 640 194C900 180 1040 214 1240 196C1400 182 1500 190 1600 184V250H-3200Z", "currentColor", { class: "hill2" }),
    tree(1222, 206, .9, "#0f1d24"), tree(612, 206, .72, "#0f1d24"), pine(904, 206, .8, "pines2"), pine(948, 208, .6, "pines2"), barn(1330, 208), lights, s("g", { class: "flakes", fill: "#f4f8fa" }, flakes, s("g", { transform: `translate(0 ${H})` }, flakes.map((f) => f.cloneNode()))));
  /* always the full height, as much land as the window is wide, and the barn on the right */
  new ResizeObserver(([e]) => { const { width: w, height: h } = e.contentRect; if (!h) return; const u = w * H / h; el.setAttribute("viewBox", `${(W - Math.min(u, W - FAR)).toFixed(0)} 0 ${Math.min(u, W - FAR).toFixed(0)} ${H}`); }).observe(el);
  return { el, bulbs: (tasks) => bulbs(lights, tasks) };
}

/* one bulb per task: dark = waiting, warm = being worked on, bright = done */
function bulbs(g, tasks) {
  const live = tasks.filter((t) => t.state !== "dropped").slice(-28), n = Math.max(live.length, 7);
  const x0 = 640, x1 = 1326, y0 = 96, y1 = 122, sag = 34, at = (u) => [x0 + (x1 - x0) * u, y0 + (y1 - y0) * u + sag * 4 * u * (1 - u)];
  const wire = Array.from({ length: 25 }, (_, i) => at(i / 24).map((v) => v.toFixed(1)).join(" "));
  const out = [s("path", { d: `M${x0} 206V${y0 - 5}`, stroke: "#0f1d24", "stroke-width": 5, "stroke-linecap": "round" }), s("path", { d: "M" + wire.join("L"), stroke: "#0f1d24", "stroke-width": 2, fill: "none" })];
  for (let i = 0; i < n; i++) {
    const t = live[i], [x, y] = at((i + .5) / n);
    out.push(s("g", { class: "bulb " + (t ? t.state : "none"), transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` }, s("circle", { cy: 10, r: 13, class: "halo2" }), s("rect", { x: -2.5, y: 0, width: 5, height: 5, fill: "#0f1d24" }), s("path", { d: "M0 4C5 6 5.5 14 0 17C-5.5 14-5 6 0 4Z", class: "glass" })));
  }
  g.replaceChildren(...out);
}

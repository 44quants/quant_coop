/* Building the page. Everything goes through here, and here text is always text:
   there is no HTML parsing anywhere in this app, so nothing a robot writes can
   become markup. (tests/test_security.py keeps it that way.) */
"use strict";
const NS = "http://www.w3.org/2000/svg";

function fill(el, kids) {
  for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
}
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "title") { el.dataset.tip = v; if (tag === "button" || tag === "a") el.setAttribute("aria-description", v); }     // see tip.js
    else if (k === "data") Object.assign(el.dataset, v);
    else if (k === "vars") for (const [n, x] of Object.entries(v)) el.style.setProperty(n, x);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  return fill(el, kids);
}
export function s(tag, props = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props || {})) if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v);
  return fill(el, kids);
}
export const $ = (q, root = document) => root.querySelector(q);
export const put = (el, ...kids) => { el.replaceChildren(); return fill(el, kids); };
export const hash = (t) => { let x = 2166136261; for (const c of String(t).toLowerCase()) x = Math.imul(x ^ c.charCodeAt(0), 16777619); return x >>> 0; };
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* small line icons, drawn on a 20 grid */
const ICONS = {
  snow: "M10 2v16M3 6l14 8M17 6L3 14M10 5L8 3.4M10 5l2-1.6M10 15l-2 1.6M10 15l2 1.6",
  sun: "M10 6.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM10 1.5v2M10 16.5v2M1.5 10h2M16.5 10h2M4 4l1.4 1.4M14.6 14.6L16 16M4 16l1.4-1.4M14.6 5.4L16 4",
  plus: "M10 4v12M4 10h12", more: "M4 10h.01M10 10h.01M16 10h.01", send: "M10 16V4M5 9l5-5 5 5",
  book: "M3 4.5c2.5-1 5-.8 7 .8 2-1.6 4.5-1.800 7-.8v11c-2.500-1-5-.8-7 .8-2-1.600-4.500-1.800-7-.8zM10 5.300v11", check: "M4 10.500l4 4 8-9",
  back: "M12 4l-6 6 6 6", copy: "M7 7V3.500h9.500V13H13M3.500 7H13v9.500H3.500z", play: "M6 4l10 6-10 6z", pause: "M7 4v12M13 4v12",
  down: "M10 4v12M5 11l5 5 5-5", replay: "M4 10a6 6 0 106-6H5M8 1L5 4l3 3", power: "M10 3v7M6 5.500a6 6 0 108 0", link: "M8 4H4v12h12v-4M11 4h5v5M16 4l-7 7", sound: "M3 8v4h3l4 3V5L6 8zM13 7.500q2 2.500 0 5M15.500 5q4 5 0 10",
  moon: "M16 12.500A7 7 0 018 4a6.500 6.500 0 108 8.500z", bell: "M5 13V9a5 5 0 0110 0v4l1.500 2h-13zM8.500 17h3", x: "M5 5l10 10M15 5L5 15",
};
export const icon = (n) => s("svg", { viewBox: "0 0 20 20", class: "ico", "aria-hidden": "true" },
  s("path", { d: ICONS[n], fill: "none", stroke: "currentColor", "stroke-width": n === "more" ? 3 : 1.7, "stroke-linecap": "round", "stroke-linejoin": "round" }));

/* Tooltips in the Grid's own look. Any element with data-tip has one; h() turns "title" into it, so the
   browser's grey box never shows. The text is a small language of its own, always plain text:
     first line of several   a heading
     "key<TAB>value"         a row of two columns
     anything else           a paragraph */
"use strict";
import { h, put } from "./dom.js";

const GAP = 11, EDGE = 8;
const panel = h("div", { class: "tipbox" }), box = h("div", { id: "tip", popover: "manual", "aria-hidden": "true" }, h("i", { class: "stem" }), panel);
let on = null, timer = 0, watch = 0, closed = 0;

function write(text) {
  const [first, ...rest] = text.split("\n");
  put(panel, rest.length ? h("b", {}, first) : h("p", {}, first), rest.filter(Boolean).map((l) => { const [k, v] = l.split("\t"); return v === undefined ? h("p", {}, l) : h("div", {}, h("span", {}, k), h("em", {}, v)); }));
}
/* r: the place it belongs to, { left, top, right, bottom } on the screen */
export function showTip(r, text) {
  if (!box.isConnected) document.body.append(box);
  write(text);
  const fresh = !box.matches(":popover-open");
  if (fresh) box.showPopover();                       // the top layer: above an open dialog, too
  const w = panel.offsetWidth, n = panel.offsetHeight, x = Math.max(0, Math.min(innerWidth, (r.left + r.right) / 2)), below = r.top - n - GAP < EDGE && r.bottom + n + GAP < innerHeight;
  const left = Math.round(Math.max(EDGE, Math.min(innerWidth - w - EDGE, x - w / 2)));
  box.className = below ? "below" : "";
  for (const [k, v] of [["--x", left], ["--y", Math.round(Math.max(EDGE, below ? r.bottom + GAP : r.top - GAP - n))], ["--s", Math.round(Math.max(8, Math.min(w - 8, x - left)))]]) box.style.setProperty(k, v + "px");
  if (fresh) { panel.classList.remove("rez"); void panel.offsetWidth; panel.classList.add("rez"); }
}
export function hideTip() {
  clearTimeout(timer); clearInterval(watch); on = null;
  if (box.isConnected && box.matches(":popover-open")) { box.hidePopover(); closed = performance.now(); }
}
function open(el, wait) {
  if (el === on) return;
  hideTip(); on = el;
  timer = setTimeout(() => {
    if (!el.isConnected || !el.dataset.tip) return;
    showTip(el.getBoundingClientRect(), el.dataset.tip);
    watch = setInterval(() => { if (!el.isConnected) hideTip(); }, 300);
  }, performance.now() - closed < 250 ? 40 : wait);       // moving along a row of buttons doesn't wait again
}
const host = (e) => e.target.closest?.("[data-tip]");
export function tips() {
  document.addEventListener("pointerover", (e) => { if (e.pointerType === "touch") return; const el = host(e); if (el) open(el, 350); else if (on) hideTip(); });
  document.documentElement.addEventListener("pointerleave", hideTip);
  document.addEventListener("focusin", (e) => { const el = host(e); if (el?.matches(":focus-visible")) open(el, 500); });
  document.addEventListener("focusout", hideTip);
  document.addEventListener("pointerdown", hideTip, true);
  document.addEventListener("scroll", (e) => { if (on && e.target.contains(on)) hideTip(); }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideTip(); });
}

/* A small Markdown reader that builds nodes, never HTML. */
"use strict";
import { h, hash } from "./dom.js";

const INLINE = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\*\*([^*\n][\s\S]*?)\*\*|(?<![\w*])\*([^*\s][^*\n]*?)\*(?![\w*])|(?<!\w)_([^_\s][^_\n]*?)_(?!\w)|\[([^\]\n]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()\[\]"'`]+[^\s<>()\[\]"'`.,;:!?])|(?<![\w@/.])@([A-Za-z][\w.-]{0,23})/g;

function link(href, kids) {
  let u; try { u = new URL(href); } catch { return kids; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return kids;
  /* the title shows where it really goes, whatever the text claims */
  return h("a", { href: u.href, target: "_blank", rel: "noopener noreferrer", title: u.href }, kids);
}
export function inline(t, names = new Set(), deep = 0) {
  const out = []; let at = 0;
  if (deep > 4) return [t];
  for (const m of t.matchAll(INLINE)) {
    if (m.index > at) out.push(t.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[2] !== undefined) out.push(h("code", {}, m[2]));
    else if (m[3] !== undefined) out.push(h("strong", {}, inline(m[3], names, deep + 1)));
    else if (m[4] !== undefined || m[5] !== undefined) out.push(h("em", {}, inline(m[4] ?? m[5], names, deep + 1)));
    else if (m[6] !== undefined) out.push(link(m[7], [m[6]]));
    else if (m[8] !== undefined) out.push(link(m[8], [m[8]]));
    else out.push(names.has(m[9].toLowerCase()) ? h("span", { class: "at" }, "@" + m[9]) : m[0]);
  }
  if (at < t.length) out.push(t.slice(at));
  return out;
}

const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

export function md(text, names) {
  const L = text.split("\n"), out = []; let i = 0;
  const go = (t) => inline(t, names);
  while (i < L.length) {
    const l = L[i]; let m;
    if (!l.trim()) { i++; continue; }
    if ((m = l.match(/^\s*(```+|~~~+)\s*([\w+#.-]*)/))) {
      const code = []; i++;
      while (i < L.length && !L[i].trim().startsWith(m[1])) code.push(L[i++]);
      i++;
      const src = code.join("\n");
      out.push(h("div", { class: "codebox" }, h("button", { class: "copy", type: "button", data: { copy: src } }, "copy"), h("pre", {}, h("code", {}, src))));
    } else if ((m = l.match(/^(#{1,6})\s+(.*)/))) { out.push(h(m[1].length < 3 ? "h3" : "h4", {}, go(m[2]))); i++; }
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push(h("hr")); i++; }
    else if (/^\s*>/.test(l)) {
      const q = []; while (i < L.length && /^\s*>/.test(L[i])) q.push(L[i++].replace(/^\s*>\s?/, ""));
      out.push(h("blockquote", {}, md(q.join("\n"), names)));
    } else if (l.includes("|") && /^\s*\|?\s*:?-{2,}/.test(L[i + 1] || "") && (L[i + 1] || "").includes("|")) {
      const head = cells(l), rows = []; i += 2;
      while (i < L.length && L[i].includes("|") && L[i].trim()) rows.push(cells(L[i++]));
      out.push(h("div", { class: "tablebox" }, h("table", {}, h("thead", {}, h("tr", {}, head.map((c) => h("th", {}, go(c))))),
        h("tbody", {}, rows.map((r) => h("tr", {}, r.map((c) => h("td", {}, go(c)))))))));
    } else if (/^\s*([-*+]|\d{1,3}[.)])\s+/.test(l)) {
      const num = /^\s*\d/.test(l), start = num ? parseInt(l, 10) : null, items = [];
      while (i < L.length && (/^\s*([-*+]|\d{1,3}[.)])\s+/.test(L[i]) || (/^\s{2,}\S/.test(L[i]) && items.length))) {
        const it = L[i].match(/^(\s*)(?:[-*+]|\d{1,3}[.)])\s+(.*)/);
        if (it) items.push([it[1].length, it[2]]); else items[items.length - 1][1] += " " + L[i].trim();
        i++;
      }
      out.push(h(num ? "ol" : "ul", num && start > 1 ? { start: String(start) } : {}, items.map(([d, t]) => {
        const box = t.match(/^\[([ xX])\]\s+(.*)/);
        return h("li", { class: d > 1 ? "in" : null }, box ? [box[1] === " " ? "☐ " : "☑ ", go(box[2])] : go(t)); })));
    } else {
      const p = [];
      while (i < L.length && L[i].trim() && !/^\s*(```|~~~|#{1,6}\s|>|[-*+]\s|\d{1,3}[.)]\s)/.test(L[i])) p.push(L[i++]);
      if (!p.length) p.push(L[i++]);
      out.push(h("p", {}, p.flatMap((x, n) => n ? [h("br"), ...go(x)] : go(x))));
    }
  }
  return out;
}
/* Markdown signs go, but only where they are signs: log_analysis_unified and log_* are names. Cuts fall between words. */
export function plain(t, n = 80) {
  const x = t.replace(/^\s*(```|~~~).*$/gm, "").replace(/^\s*(#{1,6}|>|[-*+])\s+/gm, "").replace(/`/g, "").replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/(?<![\w*])\*([^*\s][^*\n]*?)\*(?![\w*])/g, "$1").replace(/(?<!\w)_([^_\s][^_\n]*?)_(?!\w)/g, "$1").replace(/\s+/g, " ").trim();
  if (x.length <= n) return x;
  const cut = x.slice(0, n - 1), gap = cut.lastIndexOf(" ");
  return (x[n - 1] !== " " && gap > n * .6 ? cut.slice(0, gap) : cut).replace(/[\s,;:.]+$/, "") + "…";
}
/* qcoop_session_2026-12-29_19-29_Unified_Log_Analysis.md: when the session began, then its title. Safe on every system */
export function filename(s, ext = "md") {
  const d = new Date(s.created * 1000), two = (n) => String(n).padStart(2, "0");
  const name = String(s.title || "").replace(/[^\p{L}\p{M}\p{N}.-]+/gu, "_").slice(0, 100).replace(/^[_.-]+|[_.-]+$/g, "");
  return ["qcoop_session", [d.getFullYear(), two(d.getMonth() + 1), two(d.getDate())].join("-"), two(d.getHours()) + "-" + two(d.getMinutes()), name].filter(Boolean).join("_") + "." + ext;
}
export { hash };

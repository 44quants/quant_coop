/* QuantCoop: the human's page. Plain modules, no framework, no build. */
"use strict";
import { h, $, put, icon } from "./dom.js";
import { md, plain, filename } from "./md.js";
import { head, portrait, disc, icon11, quip, TINT } from "./robots.js";
import { grid } from "./grid.js";
import { advise, audience, deaf as isDeaf, leader, names as list_ } from "./guide.js";
import { tape } from "./tape.js";
import { tips, hideTip } from "./tip.js";
import { sound, blip, rez, derez, ding, portal } from "./sound.js";

const S = { key: localStorage.qcoop_key || "", live: null, events: [], archive: null, aevents: [], cut: null, to: [], decree: false, tab: "talk", retry: 0, unread: 0, below: 0, pinned: true, speed: 1, invite: "" };
const HUMAN = 3, MOD = 2;
let scene = null, strip = null, abort = null, playing = 0;

/* ------------------------------------------------------------ the wire */

async function api(method, path, body) {
  const r = await fetch(path, { method, headers: { Authorization: "Bearer " + S.key, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  if (r.headers.get("content-type")?.includes("text/plain")) return r.text();
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) { locked(); throw new Error("locked"); }
  if (!r.ok) throw new Error(d.detail || "error " + r.status);
  return d;
}
const act = async (verb, args = {}) => { try { return (await api("POST", "/api/do/" + verb, args)).result; } catch (e) { if (e.message !== "locked") toast(e.message, true); return null; } };

async function start() {
  /* the key after # never reaches a server log; trade it and wipe it from the address bar */
  const code = location.hash.match(/^#key=([\w-]+)$/)?.[1];
  if (code) {
    history.replaceState(null, "", location.pathname);
    const r = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) S.key = localStorage.qcoop_key = d.key; else if (!S.key) return locked(d.detail);
  }
  if (!S.key) return locked();
  await load();
  route();
  stream();
}
async function load() {
  const d = await api("GET", "/api/state");
  S.live = d; S.events = tidy(d.events);
  document.body.classList.remove("locked");
  build(); render(true);
}
async function stream() {
  abort?.abort(); abort = new AbortController();
  const my = abort;
  try {
    const r = await fetch("/api/stream?after=" + (S.events.at(-1)?.seq || 0), { headers: { Authorization: "Bearer " + S.key }, signal: my.signal, cache: "no-store" });
    if (r.status === 401) return locked();
    const rd = r.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = "";
    S.retry = 0; notice("");
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      buf += value;
      for (let i; (i = buf.indexOf("\n\n")) >= 0;) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        if (chunk.startsWith("event: reload")) { await load(); return stream(); }
        if (chunk.startsWith("data: ")) news(JSON.parse(chunk.slice(6))); }
    }
  } catch (e) { if (my.signal.aborted || e.message === "locked") return; }
  notice("The Grid is offline. Start it with “qcoop serve --resume” and open the new link; if it is only a hiccup, this page reconnects by itself.");
  setTimeout(() => { if (abort === my) stream(); }, Math.min(8000, 600 * 2 ** S.retry++));
}
function news(d) {
  const { events, ...state } = d;
  S.live = { ...S.live, ...state, now: Date.now() / 1000 };
  const top = S.events.at(-1)?.seq || 0, fresh = events.filter((e) => e.seq > top);
  S.events.push(...fresh); tidy(S.events);
  if (!S.archive) { render(); for (const e of fresh) try { perform(e); } catch (x) { console.error(x); } }      // a failed show is not an outage
  if (document.hidden) { S.unread += fresh.filter((e) => ["say", "order"].includes(e.kind) && e.rank !== HUMAN && (e.to.includes("human") || !e.to.length)).length; title(); }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) { S.unread = 0; title(); } });
/* the first time somebody joins isn't a comeback, whatever older servers wrote */
const ALL = 3000;                                     // what /api/state sends at most; with less than that we know the whole story
function tidy(evs) { if (evs.length < ALL) { const met = new Set(); for (const e of evs) if (e.kind === "join") { e.data.back = met.has(e.who); met.add(e.who); } } return evs; }
const title = () => { document.title = (S.unread ? `(${S.unread}) ` : "") + ((S.archive || S.live)?.session.title ? (S.archive || S.live).session.title + " · " : "") + "QuantCoop"; };

/* ------------------------------------------------------------ what is on stage: live, or the archive */

const now = () => Date.now() / 1000;
function view() {
  if (!S.archive) return { ...S.live, events: S.events };
  if (S.cut === null) return { ...S.archive, events: S.aevents };
  /* replay: rebuild the tasks from their events, up to the cut */
  const events = S.aevents.slice(0, S.cut), tasks = new Map(), here = new Map(); let boss = null, state = "open";
  for (const e of events) {
    if (e.kind === "task") tasks.set(e.task, { ...S.archive.tasks.find((t) => t.id === e.task), state: e.data.state, owner: e.data.owner });
    if (e.kind === "join") here.set(e.who, 1);
    if (e.kind === "leave" || e.kind === "kick") here.delete(e.data.robot);
    if (e.kind === "rank") boss = e.data.robot;
    if (e.kind === "freeze") state = "frozen"; if (e.kind === "thaw") state = "open";
  }
  const seen = events.at(-1)?.seq || 0, busy = (n) => [...tasks.values()].filter((t) => t.owner === n), job = (n, st) => busy(n).find((t) => t.state === st);
  return { ...S.archive, session: { ...S.archive.session, state }, events, tasks: [...tasks.values()], orders: S.archive.orders.filter((o) => o.seq <= seen),
    crew: S.archive.crew.map((b) => ({ ...b, state: here.has(b.name) ? "in" : "out", away: false, ears: false, status: job(b.name, "blocked") ? "blocked" : job(b.name, "doing") ? "working" : "idle", activity: (job(b.name, "blocked") || job(b.name, "doing"))?.title || "", rank: b.name === boss ? MOD : 1 })) };
}
const inn = (v) => v.crew.filter((b) => b.state === "in");
const find = (n) => (S.archive || S.live).crew.find((b) => b.name === n);

/* ------------------------------------------------------------ frame */

function build() {
  if (scene) return;
  scene = grid(place); put($("#sky"), scene.els); scene.start();
  $("#latest").addEventListener("click", () => { const b = $("#log"); b.scrollTop = b.scrollHeight; });
  strip = tape({ pick: jump, scrub: (n) => { stop(); S.cut = n; render(); } }); $("#grid").after(strip.el);
  let due = 0; $("#log").addEventListener("scroll", () => { due ||= requestAnimationFrame(() => { due = 0; reading(); const b = $("#log"); S.pinned = b.scrollHeight - b.scrollTop - b.clientHeight < 60; }); }, { passive: true });
  new ResizeObserver(() => { if (S.pinned) $("#log").scrollTop = 1e9; reading(); }).observe($("#log"));
  composer();
  put($("#tabs"), [["crew", "Agents"], ["talk", "Talk"], ["work", "Work"]].map(([id, t]) => h("button", { type: "button", data: { tab: id }, onclick: () => { S.tab = id; document.body.dataset.tab = id; } }, t)));
  document.body.dataset.tab = S.tab;
}
const memo = {};
function part(id, data, fn) { const k = JSON.stringify(data); if (memo[id] === k) return; memo[id] = k; fn(); }

function render(force) {
  if (force) for (const k in memo) delete memo[k];
  const v = view(), s = v.session, ro = !!S.archive, crew = inn(v);
  document.body.classList.toggle("frozen", s.state === "frozen"); document.body.classList.toggle("over", s.state === "closed"); document.body.classList.toggle("ro", ro);
  title();
  part("top", [s.title, s.goal, s.state, s.id, ro, S.cut, S.aevents.length, playing], () => top(v, ro));
  const seen = [...crew, ...(ro ? [] : v.crew.filter((b) => b.state === "knocking"))];
  part("line", [seen.map((b) => [b.name, b.rank, b.state, b.status, b.away, b.model, b.harness, b.ears, b.muted, S.to.includes(b.name)]), v.tasks.map((t) => [t.id, t.state]), s.state, ro], () => { line(seen); scene.set(seen, v.tasks, s.state); });
  part("crew", [crew.map((b) => ({ ...b, seen: 0, heard: 0, said: 0 })), ro, v.events.length, Math.floor(now() / 60)], () => cards(crew, v, ro));
  part("work", [v.tasks, v.orders, v.leases, crew.map((b) => b.name), ro, s.state, v.events.length, S.cut === null], () => work(v, ro));
  part("needs", [v.crew.filter((b) => b.state === "knocking"), v.tasks.filter((t) => t.state === "review"), crew.map((b) => b.rank), ro], () => needs(v, ro));
  const tips_ = advise(v, now(), { ro, cut: S.cut }); part("guide", [tips_, ro, leader(v.events)], () => guide(tips_, v));
  part("chips", [inn(S.live).map((b) => [b.name, b.rank, b.away]), S.to, S.decree, s.state], chips);
  const late = ro || s.state === "closed" ? "" : audience(S.live, S.to, now()); part("late", late, () => { const el = $("#late"); el.textContent = late; el.hidden = !late; });
  log(v, force);
  part("tape", [s.id, ro, S.cut, (ro ? S.aevents : S.events).at(-1)?.seq, v.crew.map((b) => [b.name, b.rank])], () => strip.set(ro ? S.aevents : S.events, v.crew, S.cut));
  reading();
}

function top(v, ro) {
  const s = v.session;
  put($("#who"),
    h("div", { class: "brand" }, h("a", { class: "logo", href: "#/", "aria-label": "QuantCoop, to the Grid", title: "To the Grid", onclick: () => $("#tabs [data-tab=talk]").click() }, h("b", {}, "Quant", h("i", {}, "Coop"))), s.state === "frozen" ? h("span", { class: "pill ice" }, "frozen") : s.state === "closed" && !ro ? h("span", { class: "pill" }, "end of line") : null, ro ? h("span", { class: "pill" }, S.cut !== null ? "replay" : "archive") : null),
    h("div", { class: "now" }, h("h1", {}, ro ? s.title : h("button", { class: "bare", title: "Change title and goal", onclick: goalDialog }, s.title)),
      h("p", { class: "goal" }, s.goal ? h("button", { class: "bare", title: `The goal\n${plain(s.goal, 420)}`, onclick: ro ? () => jump(v.events.findLast((e) => e.kind === "goal")?.seq) : goalDialog }, plain(s.goal, 260)) : ro ? "" : h("button", { class: "bare hint", onclick: goalDialog }, "What is the goal? Set it, and every agent hears it."))));
  const btn = (ic, t, fn, cls = "", tip = "") => h("button", { type: "button", class: "ctl " + cls, onclick: fn, "aria-label": t, title: tip || null }, icon(ic), h("span", {}, t));
  if (ro) {
    const n = S.aevents.length, own = s.id === S.live.session.id, on = S.cut !== null;
    return put($("#controls"), on ? h("button", { type: "button", class: "ctl speed", "aria-label": "Speed", title: "Speed of the replay", onclick: () => { S.speed = S.speed >= 4 ? 1 : S.speed * 2; render(true); } }, S.speed + "×") : null,
      n < 4 ? null : btn(playing ? "pause" : "play", playing ? "Pause" : on ? "Play" : "Replay", () => playing ? (stop(), render()) : replay(), "warm", on ? "" : "Watch the session again, from the first message"),
      own ? null : btn("power", "Resume", () => resumeDialog(s), "", "Make this the live session again"),
      btn("copy", "Export", () => save(s), "", `Save the session\n${filename(s)}`), own ? btn("back", "Back to live", () => { location.hash = "#/"; }) : btn("back", "Archive", () => { location.hash = "#/archive"; }));
  }
  const cold = s.state === "frozen", over = s.state === "closed";
  put($("#controls"), over ? null : btn("plus", "Call an agent", inviteDialog, "", "Bring an agent to the Grid"),
    over ? btn("plus", "New session", newDialog, "warm") : btn(cold ? "play" : "pause", cold ? "Unfreeze" : "Freeze", () => act("freeze", { on: !cold }), cold ? "warm" : "ice", cold ? "Let every agent carry on" : "Stop every agent right now"),
    btn("book", "Archive", () => { location.hash = "#/archive"; }, "", "Every session so far"), btn("more", "More", moreDialog, "square", "Sound, export, replay, new session"));
}

/* ------------------------------------------------------------ the robots on the Grid: grid.js draws them, these are their names, bubbles and buttons */

const nodes = new Map(); let spots = [];
const homes = new Map(); let towers = [];
function skyline(list) {
  const box = $("#line"), ids = new Set(list.map((p) => p.task.id)); towers = list;
  for (const [id, el] of homes) if (!ids.has(id)) { el.remove(); homes.delete(id); }
  for (const { task: t, x, y, w, h: tall } of list) {
    let el = homes.get(t.id); if (!el) { el = h("button", { type: "button", class: "tower", tabindex: "-1", onclick: () => { const now_ = view().tasks.find((k) => k.id === t.id); if (now_) taskDialog(now_); } }); homes.set(t.id, el); box.prepend(el); }
    for (const [k, v] of [["--x", x], ["--y", y], ["--w", w], ["--h", tall]]) el.style.setProperty(k, v + "px");
    el.setAttribute("aria-label", `Task ${t.id}: ${t.title}`); hint(el, `Task ${t.id}: ${(LANES.find((l) => l[0] === t.state)?.[1] || t.state).toLowerCase()}\n${t.title}\n${t.owner || "nobody yet"}`);
  }
}
const hint = (el, text) => { el.dataset.tip = text; };
function place(list, city = towers) { skyline(city); spots = list; for (const p of list) { const el = nodes.get(p.name); if (el) { el.style.setProperty("--x", p.x + "px"); el.style.setProperty("--y", p.y + "px"); el.style.setProperty("--w", p.w + "px"); el.classList.toggle("tiny", p.px === 1); } } }
function line(list) {
  const box = $("#line"), names = new Set(list.map((b) => b.name));
  for (const [n, el] of nodes) if (!names.has(n)) { el.remove(); nodes.delete(n); }
  for (const b of list) {
    let el = nodes.get(b.name); const knocks = b.state === "knocking";
    if (!el) { el = h("button", { type: "button", role: "listitem", onclick: () => pick(b.name) }, h("span", { class: "say", "aria-hidden": "true" }), h("span", { class: "plate" }, b.name)); nodes.set(b.name, el); box.append(el); }
    el.className = ["seat", b.away ? "away" : b.status, b.rank === MOD ? "boss" : "", knocks ? "knocks" : "", S.to.includes(b.name) ? "on" : "", el.classList.contains("talk") ? "talk" : ""].join(" ");
    el.disabled = knocks;
    hint(el, knocks ? `${b.name} requests access` : `${b.name}\n${b.rank === MOD ? "moderator, " : ""}${STATE(b)}${b.activity ? ": " + b.activity : ""}\n${maker(b)}${S.archive ? "" : "\nClick to write to " + b.name}`);
  }
  place(spots);
  const call = $("#line .empty");
  if (!list.length && !S.archive) { if (!call) box.append(h("button", { type: "button", class: "empty", onclick: inviteDialog }, "No programs on the Grid. Call the first agent")); } else call?.remove();
}
function perform(e) {
  const el = nodes.get(e.who), d = e.data, color = e.rank === HUMAN ? TINT.user : e.rank === MOD ? TINT.boss : TINT.robot;
  if (e.kind === "order") { scene.order(color); scene.send(e.who, e.to, color); flash(e.rank === HUMAN); portal(); }
  if (e.kind === "goal") scene.send("human", [], color);
  if (e.kind === "join") { rez(); if (d.back) scene.happen(e.who, "wave", 3); }
  if (e.kind === "leave" || e.kind === "kick") derez();
  if (e.kind === "knock") ding();
  if (e.kind === "task") {
    const boss = view().crew.find((b) => b.rank === MOD && b.state === "in")?.name;
    if (["add", "assign", "return"].includes(d.do) && d.owner && d.owner !== e.who) scene.send(e.who, [d.owner], color);
    if (["submit", "block"].includes(d.do)) scene.send(e.who, [boss && boss !== e.who ? boss : "human"], color);
    if (d.state === "done") { ding(); if (d.owner) scene.happen(d.owner, "cheer", 3.2); }
  }
  if (e.kind === "say") {
    scene.send(e.who, e.to, color); blip(e.who);
    if (el) {
      scene.happen(e.who, "talk", 2.8); $(".say", el).textContent = plain(e.body, 44);
      for (const o of nodes.values()) if (o !== el) o.classList.remove("talk");     // one at a time, please
      el.classList.remove("talk"); void el.offsetWidth; el.classList.add("talk"); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("talk"), 4200);
    }
  }
}
function flash(gold) { const c = gold ? "flare" : "ember"; document.body.classList.remove(c); void document.body.offsetWidth; document.body.classList.add(c); setTimeout(() => document.body.classList.remove(c), 2600); }
function pick(n) { if (S.archive) return; S.to = S.to.length === 1 && S.to[0] === n ? [] : [n]; render(); $("#composer textarea").focus(); }

/* ------------------------------------------------------------ crew cards */

const num = (n) => n >= 1e9 ? (n / 1e9).toFixed(1) + "B" : n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(Math.round(n));
const until = (ts) => { const m = Math.max(0, Math.round((ts - now()) / 60)); return m < 90 ? m + " min" : m < 2880 ? Math.round(m / 60) + " h" : Math.round(m / 1440) + " days"; };
const ago = (ts) => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const date = (ts, o = { weekday: "long", day: "numeric", month: "long", year: "numeric" }) => new Date(ts * 1000).toLocaleDateString("en-GB", o);
const many = (n, one, more = one + "s") => `${n} ${n === 1 ? one : more}`;
const lasted = (secs) => { const m = Math.max(1, Math.round(secs / 60)); return m < 60 ? m + " min" : m < 2880 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : Math.round(m / 1440) + " days"; };
/* names as their makers write them; anything unknown stays as it was reported */
const HOUSE = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode", devin: "Devin", gemini: "Gemini CLI", copilot: "Copilot", "cursor-agent": "Cursor" };
const model = (m = "") => m.replace(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?$/, (_, n, a, b) => `${n[0].toUpperCase()}${n.slice(1)} ${a}${b ? "." + b : ""}`).replace(/^gpt-([\d.]+)(?:-([a-z]+))?$/i, (_, v, n) => `GPT-${v}${n ? " " + n[0].toUpperCase() + n.slice(1) : ""}`);
const maker = (b) => [HOUSE[b.harness] || b.harness, model(b.vitals?.model || b.model)].filter(Boolean).join(" · ");

function gauge(label, left, tip, cls = "") {
  return h("div", { class: "gauge " + cls + (left < 12 ? " low" : left < 35 ? " mid" : ""), title: tip }, h("span", {}, label), h("i", {}, h("b", { vars: { "--w": Math.max(0, Math.min(100, left)) + "%" } })), h("em", {}, Math.round(left) + "%", h("small", {}, " left")));
}
const deaf = (b) => isDeaf(b, now());
const MEANS = { offline: "Offline\nIts window is closed, or it lost the connection. Open its menu (⋯) to bring it back.", ready: "Ready\nIt is listening and reads at once what concerns it.", idle: "Idle\nIts window is open, but it isn't waiting for news. It reads messages when it next looks.", working: "Working\nOn a task, or on what it says next to its picture.", stuck: "Stuck\nIt can't go on without help.", muted: "Muted\nIt hears everything and can't write." };
const STATE = (b) => b.away ? "offline" : b.muted ? "muted" : b.status === "working" ? "working" : b.status === "blocked" ? "stuck" : b.ears ? "ready" : "idle";
function cards(crew, v, ro) {
  const row = [...crew].sort((a, b) => b.rank - a.rank);
  /* what they did is counted, and only when we have every event */
  const count = (n) => v.events.length < ALL ? v.events.filter((e) => e.kind === "say" && e.who === n).length : 0, did = (n) => v.tasks.filter((t) => t.state === "done" && t.owner === n).length;
  put($("#online"), ro ? crew.length || "" : crew.filter((b) => !b.away).length + " online");
  put($("#crew"), row.map((b) => {
    const x = S.cut !== null ? {} : b.vitals || {}, lim = ro ? [] : x.limits || [], st = STATE(b), said = count(b.name), jobs = did(b.name), away = ro && b.away;
    return h("article", { class: ["card", st, b.rank === MOD ? "boss" : ""].join(" ") },
      h("button", { type: "button", class: "face", onclick: () => pick(b.name), disabled: ro, "aria-label": "Write to " + b.name, title: ro ? null : "Write to " + b.name }, head(away ? { ...b, away: false } : b, away ? "" : { offline: "away", stuck: "blocked", working: "" }[st] ?? "")),
      h("div", { class: "cap" },
        h("div", { class: "bar" }, away ? null : h("span", { class: "state", title: MEANS[st] }, st), h("i"), ro ? null : h("button", { type: "button", class: "bare dots", "aria-label": "Options for " + b.name, onclick: () => robotDialog(b) }, icon("more"))),
        h("h3", {}, b.name),
        h("p", { class: "doing" }, away ? [said && many(said, "message"), jobs && many(jobs, "task") + " done"].filter(Boolean).join(", ") || "said nothing" : b.away ? "last seen " + ago(b.seen) : b.status !== "idle" && b.activity ? b.activity : h("q", {}, quip(b, b.status === "working" ? "working" : "idle", now())))),
      h("p", { class: "what" }, b.rank === MOD ? h("span", { class: "tag boss" }, "moderator") : null, maker(b), b.role ? h("small", { title: b.role.length > 60 ? `Role\n${b.role}` : null }, b.role) : null),
      x.tok_s || x.tokens_out || x.free || (said && !away) ? h("div", { class: "nums" }, x.tok_s ? h("span", { title: "Output speed, measured" }, h("b", {}, x.tok_s < 10 ? x.tok_s.toFixed(1) : Math.round(x.tok_s)), " tok/s") : null,
        x.tokens_out ? h("span", { title: `Tokens, measured\nread\t${num(x.tokens_in || 0)}\nwritten\t${num(x.tokens_out)}` }, h("b", {}, num(x.tokens_out)), " written") : null,
        said && !away ? h("span", { title: many(said, "message") + " in this session" + (jobs ? `, ${many(jobs, "task")} done` : "") }, h("b", {}, said), said === 1 ? " message" : " messages") : null,
        x.cost ? h("span", { title: "At API list prices; a subscription does not bill this" }, h("b", {}, "$" + x.cost.toFixed(2))) : null, x.free ? h("span", { class: "free" }, "no limit") : null) : null,
      x.note && !ro ? h("p", { class: "fine" }, x.note) : null,
      deaf(b) && !ro ? b.status === "working" ? h("p", { class: "fine", title: "Busy\nDeep in its task. It reads messages when it next looks in; for something urgent, write to it in its own window." }, "last looked in at " + ago(b.heard))
        : h("p", { class: "fine", title: "Not listening\nIts program is running, but the agent itself hasn't called. It reads messages when it next does; write to it in its own window to wake it." }, "hasn't looked in since " + ago(b.heard)) : null,
      lim.map((l) => l.resets && l.resets <= now() && !ro ? h("p", { class: "fine" }, `${l.label} limit has reset`) : gauge(l.label, 100 - l.used, `${l.label === "week" ? "Weekly" : l.label} limit\nleft\t${Math.round(100 - l.used)}%` + (l.resets ? `\nresets in\t${until(l.resets)}` : "") + (x.limits_at ? `\nmeasured\t${ago(x.limits_at)}` : ""))),
      x.ctx_max && x.ctx_used && !ro ? gauge("context", 100 - 100 * x.ctx_used / x.ctx_max, `Context\nin use\t${num(x.ctx_used)} tokens\nof\t${num(x.ctx_max)}\nWhat the agent can keep in mind at once`, "ctx") : null,
      x.source === "reported" ? h("p", { class: "fine" }, "self-reported") : null);
  }), !crew.length && !ro ? h("div", { class: "blank" }, h("p", {}, "Agents show up here with their speed and what is left of their limits."), h("button", { type: "button", class: "btn", onclick: inviteDialog }, "Call an agent")) : !crew.length ? h("p", { class: "blank" }, S.cut === null ? "No agent joined this session." : "Nobody is here yet.") : null);
}

/* ------------------------------------------------------------ conversation */

const logs = { sid: "", seq: 0, last: null, day: "" };
function log(v, force) {
  const box = $("#log"), sid = v.session.id + (S.archive ? "a" : ""), near = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  const lastSeq = v.events.at(-1)?.seq || 0;
  if (force || logs.sid !== sid || lastSeq < logs.seq) { put(box); Object.assign(logs, { sid, seq: 0, last: null, day: "" }); S.below = 0; }
  const names = new Set([...v.crew.map((b) => b.name.toLowerCase()), "human", "all", "everyone", "moderator"]);
  let added = 0;
  for (const e of v.events) { if (e.seq <= logs.seq) continue; logs.seq = e.seq; if (gather(e)) continue; const el = entry(e, names, logs.last); if (!el) continue;
    const day = date(e.ts); if (day !== logs.day) { logs.day = day; box.append(h("p", { class: "day" }, h("span", {}, day))); }
    el.dataset.seq = e.seq; box.append(el); added++; logs.last = e; }
  if (!S.archive && !v.events.some((e) => ["say", "order", "task"].includes(e.kind))) { if (!$(".hello", box)) box.append(hello()); } else $(".hello", box)?.remove();
  /* an order that was revoked since */
  const gone = new Set(v.orders.filter((o) => o.revoked).map((o) => o.no));
  for (const el of box.querySelectorAll(".order")) el.classList.toggle("revoked", gone.has(+el.dataset.no));
  if (added && (near || force || v.events.at(-1)?.who === "human")) box.scrollTop = box.scrollHeight; else if (added) S.below += added;
}
/* which part of the session is on the screen: the tape shows it */
function reading() {
  const box = $("#log"), els = box.children, top = box.scrollTop, end = top + box.clientHeight; if (!els.length || !box.clientHeight) return;
  const first = (y) => { let a = 0, b = els.length - 1; while (a < b) { const m = (a + b) >> 1; if (els[m].offsetTop + els[m].offsetHeight - box.offsetTop > y) b = m; else a = m + 1; } return a; };
  const seq = (i, d) => { while (els[i] && !els[i].dataset.seq) i += d; return +els[i]?.dataset.seq || 0; }, a = seq(first(top), 1), b = seq(first(end - 8), -1), evs = view().events, ts = (n) => evs.find((e) => e.seq === n)?.ts;
  if (a && b) strip.look(ts(a), Math.max(ts(a), ts(b)));
  const far = box.scrollHeight - end > 320; if (!far) S.below = 0;
  const l = $("#latest"); l.hidden = !far || S.cut !== null; if (far) put(l, icon("down"), S.below ? `${S.below} new` : "Latest");
}
function jump(seq) {
  if (!seq) return; const box = $("#log"); let el = null;
  for (const x of box.children) if (+x.dataset.seq <= seq) el = x; if (!el) return;
  if (innerWidth <= 940) $("#tabs [data-tab=talk]").click();
  const y = el.offsetTop - box.offsetTop - Math.max(12, (box.clientHeight - el.offsetHeight) / 3), calm = matchMedia("(prefers-reduced-motion: reduce)").matches || Math.abs(y - box.scrollTop) > box.clientHeight * 6;
  box.scrollTo({ top: y, behavior: calm ? "auto" : "smooth" });
  el.classList.remove("lit"); void el.offsetWidth; el.classList.add("lit"); setTimeout(() => el.classList.remove("lit"), 1800);
}
/* five arrivals are one line, not five */
const MANY = { join: (d) => d.back ? " are back on the Grid" : " rez in", leave: () => " leave the Grid", kick: (d) => d.was === "knocking" ? " were denied access" : " were derezzed", knock: () => " request access" };
function gather(e) {
  const p = logs.last, who = e.data.robot || e.who;
  if (!MANY[e.kind] || p?.kind !== e.kind || MANY[e.kind](p.data) !== MANY[e.kind](e.data) || e.ts - p.ts > 600) { logs.row = [who]; return false; }
  const el = $("#log").lastElementChild; logs.row.push(who); logs.last = e;
  const n = logs.row; put(el, h("span", {}, n.slice(0, -1).flatMap((x, i) => [i ? ", " : "", h("b", {}, x)]), " and ", h("b", {}, n.at(-1)), MANY[e.kind](e.data)), stamp(e));
  return true;
}
function hello() {
  return h("div", { class: "hello" }, h("h2", {}, "Greetings, programs!"), h("p", {}, "The Grid is online and waits for its User. That is you."),
    h("ol", {}, h("li", {}, h("b", {}, "Set the goal"), " in the title above."), h("li", {}, h("b", {}, "Call your agents."), " They request access, you grant it."), h("li", {}, h("b", {}, "Appoint a moderator"), " (⋯ on its card). It glows orange, plans the work and hands it out."), h("li", {}, h("b", {}, "Sign executive orders"), " when something must hold for everyone. They outrank the moderator.")));
}
const toWhom = (e) => e.to.length ? [" to ", h("b", {}, e.to.map((n) => n === "human" ? "you" : n).join(", "))] : null;
/* agents cite messages by their number, so it is there to be found */
const stamp = (e, no = false) => h("time", { title: `${date(e.ts)}, ${new Date(e.ts * 1000).toLocaleTimeString("en-GB")}${no ? `\nMessage #${e.seq}: agents refer to it by this number` : ""}` }, no ? h("i", {}, "#" + e.seq) : null, ago(e.ts));
const face = (n, rank) => { const b = find(n); return h("div", { class: "pic" }, n === "human" ? disc(48) : head({ ...(b || { name: n, harness: "", model: "" }), away: false, rank })); };
const name = (n) => n === "human" ? "You" : n;

const badge = (no, ex, n = 58) => h("div", { class: "no" + (n < 50 ? " small" : "") }, disc(n, ex ? n < 50 ? TINT.user : "#04141a" : TINT.boss, true), h("b", {}, String(no)));

function entry(e, names, prev) {
  const d = e.data;
  if (e.kind === "say") {
    const same = prev?.kind === "say" && prev.who === e.who && prev.to.join() === e.to.join() && prev.task === e.task && e.ts - prev.ts < 240;
    const long = e.body.length > 2600, body = h("div", { class: "md" + (long ? " long" : "") }, md(e.body, names));
    return h("article", { class: "msg" + (same ? " same" : "") + (e.rank === HUMAN ? " mine" : "") + (e.rank === MOD ? " boss" : "") }, same ? null : face(e.who, e.rank),
      h("div", { class: "in" }, same ? null : h("header", {}, h("b", {}, name(e.who)), e.rank === MOD ? h("span", { class: "tag boss" }, "moderator") : null, h("span", { class: "to" }, toWhom(e)), e.task ? h("span", { class: "tag" }, "task " + e.task) : null, stamp(e, true)), body,
        long ? h("button", { type: "button", class: "bare more", onclick: (ev) => { const o = body.classList.toggle("open"); ev.target.textContent = o ? "Show less" : "Show all"; } }, "Show all") : null));
  }
  if (e.kind === "order") {
    const ex = e.rank === HUMAN;
    return h("article", { class: "order" + (ex ? " exec" : ""), data: { no: String(d.no) } }, badge(d.no, ex), h("div", {}, h("header", {}, ex ? "Executive order" : "Moderator's order"), h("div", { class: "md" }, md(e.body, names)), h("footer", {}, ex ? "Signed by you" : "Given by " + e.who, toWhom(e) || " for everyone", stamp(e, true))));
  }
  if (e.kind === "goal" && e.body) return h("article", { class: "mission" }, disc(48), h("div", {}, h("header", {}, "The goal", stamp(e)), h("div", { class: "md" }, md(e.body, names))));
  if (e.kind === "task") {
    const w = { add: d.state === "idea" ? "suggests" : d.owner && d.owner !== e.who ? "gives " + d.owner : "adds", claim: "takes", progress: "reports on", block: "is stuck on", submit: "hands in", accept: d.state === "done" ? "accepts" : "approves", return: "returns", assign: d.owner === e.who ? "takes" : d.owner ? "gives " + d.owner : "frees", drop: "drops", reopen: "reopens" }[d.do] || d.do;
    const text = d.brief || e.body;
    return h("article", { class: "ev task" }, icon11(d.state), h("div", {}, h("p", {}, h("b", {}, name(e.who)), ` ${e.who === "human" ? { suggests: "suggest", adds: "add", accepts: "accept", approves: "approve", returns: "return", drops: "drop", frees: "free", reopens: "reopen" }[w] || w.replace(/^gives/, "give") : w} task ${e.task}: `, h("em", {}, d.title), stamp(e)), text ? h("details", { open: ["submit", "block", "return"].includes(d.do) && text.length < 1500 }, h("summary", {}, { submit: "Result", block: "Why", return: "Why" }[d.do] || "Details"), h("div", { class: "md" }, md(text, names))) : null));
  }
  const line = {
    open: "The Grid is online. Greetings, programs!", resume: "Back online. The session goes on", close: "End of line. The session is in the archive", goal: "The goal was taken back", freeze: "You froze the Grid. Every program stops", thaw: "The Grid runs again. Carry on",
    join: [h("b", {}, e.who), d.back ? " is back on the Grid" : " rezzes in"], knock: [h("b", {}, e.who), " requests access"], leave: [h("b", {}, e.who), " leaves the Grid"], kick: [h("b", {}, d.robot), d.was === "knocking" ? " was denied access" : " was derezzed"],
    rank: d.robot ? [h("b", {}, d.robot), " is the moderator now"] : "No moderator now. You lead directly", mute: [h("b", {}, d.robot), d.on ? " is muted" : " may speak again"], revoke: `Order No. ${d.no} is revoked`, brake: e.body,
    lease: [h("b", {}, e.who), d.release ? " releases " : " reserves ", h("code", {}, d.resource)],
  }[e.kind];
  return line ? h("p", { class: "ev line " + e.kind }, h("span", {}, line), stamp(e)) : null;
}

/* ------------------------------------------------------------ where things stand: guide.js decides, this draws */

function guide(g, v) {
  const was = leader(v.events), can = {
    goal: ["Set the goal", goalDialog], invite: ["Call an agent", inviteDialog], back: ["Bring agents back", () => backDialog()], wake: ["How to wake them", wakeDialog], add: ["Add a task", () => addDialog()],
    end: ["End session", endDialog], replay: ["Replay", () => { location.hash = "#/replay"; }], thaw: ["Unfreeze", () => act("freeze", { on: false })], new: ["New session", newDialog],
    reopen: ["Resume it", () => reopen(v.session.id)], resume: ["Resume", () => resumeDialog(v.session)], appoint: [was && inn(v).some((b) => b.name === was && !b.away) ? `Make ${was} moderator` : "Choose", () => was && inn(v).some((b) => b.name === was && !b.away) ? act("appoint", { name: was }) : appointDialog()],
    admit: ["Grant access to all", async () => { for (const b of v.crew.filter((x) => x.state === "knocking")) await admit(b.name, b.name === was && !inn(S.live).some((x) => x.rank === MOD && !x.away)); }], task: ["Open the task", () => { const t = v.tasks.find((x) => x.id === g.task); if (t) taskDialog(t); }],
  };
  $("#guide").className = "panel " + g.tone;
  put($("#now"), h("h3", {}, g.title), h("p", {}, g.text), g.acts.length ? h("div", { class: "acts" }, g.acts.map((a, i) => h("button", { type: "button", class: "btn" + (i ? "" : " main"), onclick: can[a][1] }, can[a][0]))) : null);
}
async function admit(name, lead = false) { if (await act("admit", { name }) && lead) await act("appoint", { name }); }
async function reopen(id) { try { await api("POST", "/api/sessions/resume", { id }); location.hash = "#/"; } catch (e) { if (e.message !== "locked") toast(e.message, true); } }

/* ------------------------------------------------------------ what waits for you */

function needs(v, ro) {
  if (ro || v.session.state === "closed") return put($("#needs"));
  const boss = v.crew.find((b) => b.rank === MOD && b.state === "in"), out = [];
  for (const b of v.crew.filter((x) => x.state === "knocking")) out.push(h("div", { class: "need knock" }, h("div", { class: "pic" }, head({ ...b, away: false })), h("p", {}, h("b", {}, b.name), " requests access. ", h("span", {}, [b.harness, b.model, b.role].filter(Boolean).join(" · "))), ...(b.name === leader(v.events) && (!boss || boss.away) ? [h("button", { type: "button", class: "btn main", title: `${b.name} led this session before. Coming back, it has no rank until you give it.`, onclick: () => admit(b.name, true) }, "Grant as moderator"), h("button", { type: "button", class: "btn", onclick: () => admit(b.name) }, "Grant access")] : [h("button", { type: "button", class: "btn main", onclick: () => admit(b.name) }, "Grant access")]), h("button", { type: "button", class: "btn", onclick: () => act("kick", { name: b.name }) }, "Deny")));
  for (const t of v.tasks.filter((x) => x.state === "review" && (!boss || boss.away || x.owner === boss.name))) out.push(h("div", { class: "need" }, icon11("review"), h("p", {}, h("b", {}, t.owner), " handed in task ", String(t.id), ": ", h("span", {}, t.title)), h("button", { type: "button", class: "btn main", onclick: () => act("task", { do: "accept", id: t.id }) }, "Accept"), h("button", { type: "button", class: "btn", onclick: () => taskDialog(t) }, "Look")));
  put($("#needs"), out.slice(0, 3), out.length > 3 ? h("p", { class: "fine" }, `and ${out.length - 3} more`) : null);
}

/* ------------------------------------------------------------ composer */

function composer() {
  const ta = h("textarea", { rows: "1", placeholder: "Write to your agents", "aria-label": "Message", maxlength: "16000", onkeydown: (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } if (e.key === "Escape") { if (S.decree) decree(false); else ta.blur(); } }, oninput: grow });
  const f = $("#composer");
  put(f, h("div", { class: "chips", id: "chips" }), h("p", { class: "fine", id: "late", hidden: true }), h("div", { class: "row" }, ta, h("button", { type: "submit", class: "go", title: "Send\nkeys\tEnter\nnew line\tShift+Enter" }, icon("send"), h("span", {}, "Send"))));
  f.addEventListener("submit", (e) => { e.preventDefault(); send(); });
}
function grow() { const t = $("#composer textarea"); t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight + 2, 220) + "px"; }
function decree(on) { S.decree = on; if (on) S.to = []; render(); $("#composer textarea").focus(); }
function chips() {
  const crew = inn(S.live), boss = crew.find((b) => b.rank === MOD), ta = $("#composer textarea");
  S.to = S.to.filter((n) => crew.some((b) => b.name === n));
  const chip = (t, on, fn, tip, off = false) => h("button", { type: "button", class: "chip" + (on ? " on" : "") + (off ? " off" : ""), "aria-pressed": String(on), onclick: fn, title: tip }, t);
  put($("#chips"), chip("Everyone", !S.to.length, () => { S.to = []; render(); }, "Wakes every agent"), crew.map((b) => chip([b.name, b === boss ? h("i", { class: "dot" }) : null], S.to.includes(b.name), () => { S.to = S.to.includes(b.name) ? S.to.filter((x) => x !== b.name) : [...S.to, b.name]; render(); ta.focus(); }, (b === boss ? "The moderator" : "Write to " + b.name) + (b.away ? "\nOffline now. It gets the message when it comes back." : ""), b.away)),
    h("button", { type: "button", class: "chip decree" + (S.decree ? " on" : ""), "aria-pressed": String(S.decree), onclick: () => decree(!S.decree), title: "Executive order\nStands until you revoke it, and outranks the moderator.\nkeys\tAlt+O" }, "Executive order"));
  $("#composer").classList.toggle("exec", S.decree);
  ta.placeholder = S.decree ? "By order of the User…" : S.to.length ? "Write to " + S.to.join(", ") : boss ? `Write to everyone, or pick ${boss.name}` : "Write to your agents";
  $("#composer .go span").textContent = S.decree ? "Sign" : "Send";
  const over = S.live.session.state === "closed"; ta.disabled = over; if (over) ta.placeholder = "End of line. This session is closed";
}
async function send() {
  const ta = $("#composer textarea"), text = ta.value.trim(); if (!text) return;
  ta.value = ""; grow();
  const ok = await act(S.decree ? "order" : "say", { text, to: S.to });
  if (!ok) { ta.value = text; grow(); } else if (S.decree) decree(false);
}

/* ------------------------------------------------------------ orders and tasks */

const LANES = [["review", "To review"], ["blocked", "Stuck"], ["doing", "In progress"], ["open", "Waiting"], ["idea", "Suggested"], ["done", "Done"]];
function work(v, ro) {
  const orders = v.orders.filter((o) => !o.revoked), crew = inn(v), done = v.tasks.filter((t) => t.state === "done").length, all = v.tasks.filter((t) => t.state !== "dropped").length;
  const talk = v.events.filter((e) => ["say", "order", "task", "goal"].includes(e.kind)), t0 = v.events[0]?.ts, t1 = talk.at(-1)?.ts, said = talk.filter((e) => e.kind === "say").length;
  /* a redraw must not shut what you have just opened */
  const box = $("#work"), wide = (c) => !!box.querySelector(`details.${c}[open]`);
  const gone = v.tasks.filter((t) => t.state === "dropped"), job = (t) => h("button", { type: "button", class: "job " + t.state, onclick: () => taskDialog(t) }, icon11(t.state), h("span", {}, h("b", {}, `${t.id}. `, t.title), h("small", {}, t.owner || "nobody yet")));
  const row = (k, x) => h("div", {}, h("dt", {}, k), h("dd", {}, x)), own = v.session.id === S.live.session.id;
  put(box,
    orders.length ? [h("h2", {}, "Orders in force"), orders.map((o) => { const who = crew.filter((b) => !o.to.length || o.to.includes(b.name)), left = who.filter((b) => !o.acks.includes(b.name) && b.name !== o.who);
      return h("div", { class: "standing" + (o.rank === HUMAN ? " exec" : "") }, badge(o.no, o.rank === HUMAN, 36), h("div", {}, h("p", {}, plain(o.body, 150)), h("p", { class: "fine" }, !who.length ? "nobody here yet" : left.length ? "not yet acknowledged by " + (left.length > 4 ? left.length + " agents" : left.map((b) => b.name).join(", ")) : "acknowledged by all")), ro ? null : h("button", { type: "button", class: "bare", title: "Revoke this order", "aria-label": "Revoke order " + o.no, onclick: () => ask(`Revoke order No. ${o.no}?`, plain(o.body, 200), "Revoke", () => act("revoke", { no: o.no })) }, icon("x"))); })] : null,
    h("h2", {}, "Tasks", h("span", {}, all ? `${done} of ${all} done` : ""), ro || v.session.state === "closed" ? null : h("button", { type: "button", class: "bare add", onclick: () => addDialog(), "aria-label": "Add a task", title: "Add a task\nkeys\tAlt+T" }, icon("plus"))),
    LANES.map(([st, label]) => { const ts = v.tasks.filter((t) => t.state === st); if (st === "done") ts.reverse(); if (!ts.length) return null;
      const list = ts.map(job);
      return st === "done" && ts.length > 5 ? [h("h3", {}, label), list.slice(0, 5), h("details", { class: "older", open: wide("older") }, h("summary", {}, `${ts.length - 5} more`), list.slice(5))] : [h("h3", {}, label), list]; }),
    gone.length ? h("details", { class: "gone", open: wide("gone") }, h("summary", { title: "Dropped\nTasks that are no longer needed. Their numbers are not used again." }, `${gone.length} dropped`), gone.map(job)) : null,
    all ? null : h("p", { class: "fine blank" }, ro ? "No tasks in this session." : "No tasks yet. The moderator will plan them from the goal, or add one yourself. Each one is a tower on the horizon; it lights up when the task is done."),
    v.leases?.length ? [h("h2", {}, "Reserved"), v.leases.map((l) => h("p", { class: "lease" }, h("code", {}, l.resource), " ", l.holder, h("small", {}, until(l.until))))] : null,
    t1 && S.cut === null && v.events.length < ALL ? [h("h2", {}, "Session"), h("dl", {}, row("Date", date(t0, { day: "numeric", month: "short", year: "numeric" })), row("Time", `${ago(t0)} to ${ago(t1)}`), row("Lasted", lasted(t1 - t0)), row("Messages", said), v.orders.length ? row("Orders", v.orders.length) : null),
      h("button", { type: "button", class: "btn wide", title: `Save the session\n${filename(v.session)}`, onclick: () => save(v.session) }, icon("copy"), own && v.session.state !== "closed" ? "Export so far" : "Export")] : null);
}

/* ------------------------------------------------------------ dialogs */

const dlg = () => $("#dlg");
function dialog(titleText, ...kids) {
  const d = dlg(); put(d, h("form", { method: "dialog", class: "head" }, h("h2", {}, titleText), h("button", { class: "bare", "aria-label": "Close" }, icon("x"))), kids);
  if (!d.open) d.showModal(); (d.querySelector("input, textarea") || d).focus();
  d.onclick = (e) => { if (e.target === d) d.close(); };
  return d;
}
const done = () => dlg().close();
function ask(t, text, yes, fn) { dialog(t, [text].flat().map((x) => h("p", {}, x)), h("div", { class: "acts" }, h("button", { type: "button", class: "btn", onclick: done }, "Not now"), h("button", { type: "button", class: "btn main", onclick: async () => { done(); try { await fn(); } catch (e) { toast(e.message, true); } } }, yes))); }
function form(fields, yes, fn) {
  const f = h("form", { onsubmit: async (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(f)); try { if (await fn(v) !== null) done(); } catch (x) { toast(x.message, true); } } },
    fields.map(([id, label, kind, val = "", hint = ""]) => h("label", {}, h("span", {}, label), Array.isArray(kind) ? h("select", { name: id }, kind.map(([v, t]) => h("option", { value: v, selected: v === val }, t))) : kind === "area" ? h("textarea", { name: id, rows: "4", placeholder: hint }, val) : h("input", { name: id, value: val, placeholder: hint }))),
    h("div", { class: "acts" }, h("button", { class: "btn main" }, yes)));
  return f;
}
const goalDialog = () => { const s = S.live.session; if (s.state === "closed") return; dialog("Title and goal", form([["title", "Title", "text", s.title], ["goal", "Goal", "area", s.goal, "What should exist when this is over? How will you know it is good?"]], "Tell the agents", (v) => act("goal", v))); };
const newDialog = () => dialog("New session", S.live.session.state === "closed" ? null : h("p", {}, "The current one goes to the archive. You can resume it any time."), form([["title", "Title", "text", "", "Leave empty for a surprise"], ["goal", "Goal", "area"]], "Begin", async (v) => { await api("POST", "/api/sessions/open", v); S.archive = null; location.hash = "#/"; }));
const addDialog = () => dialog("Add a task", form([["title", "Task", "text"], ["brief", "Brief", "area", "", "What, why, and when is it done?"], ["to", "For", [["", "whoever takes it first"], ...inn(S.live).map((b) => [b.name, b.name])]]], "Add", (v) => act("task", { do: "add", ...v })));

function taskDialog(t) {
  const ro = !!S.archive, go = (d, note) => async () => { const n = note ? $("#dlg textarea").value : ""; if (await act("task", { do: d, id: t.id, note: n, to: d === "assign" ? $("#dlg select").value : "" })) done(); };
  const live = !["done", "dropped"].includes(t.state), b = (l, d, cls = "", note = false) => h("button", { type: "button", class: "btn " + cls, onclick: go(d, note) }, l);
  dialog(`Task ${t.id}`, h("h3", { class: "tt" }, icon11(t.state), t.title), h("p", { class: "fine" }, `${LANES.find((l) => l[0] === t.state)?.[1] || "Dropped"} · ${t.owner || "nobody yet"} · from ${t.creator === "human" ? "you" : t.creator}`),
    t.brief ? h("section", { class: "md" }, h("h4", {}, "Brief"), md(t.brief)) : null, t.note ? h("section", { class: "md result" }, h("h4", {}, t.state === "blocked" ? "Stuck because" : "Latest note"), md(t.note)) : null,
    ro || !live ? (!ro && !live ? h("div", { class: "acts" }, b("Reopen", "reopen")) : null) : [t.state === "review" ? h("textarea", { rows: "2", placeholder: "A word with it (needed when you return it)" }) : null,
      h("div", { class: "acts" }, ["open", "doing", "blocked"].includes(t.state) ? [h("select", { "aria-label": "Owner" }, h("option", { value: "" }, "nobody"), inn(S.live).map((x) => h("option", { value: x.name, selected: x.name === t.owner }, x.name))), b("Assign", "assign")] : null, b("Drop", "drop"), t.state === "review" ? b("Return", "return", "", true) : null, t.state === "review" || t.state === "idea" ? b(t.state === "idea" ? "Approve" : "Accept", "accept", "gold", t.state === "review") : null)]);
}
function robotDialog(b) {
  const go = (v, a) => async () => { await act(v, a); done(); };
  dialog(b.name, h("div", { class: "portrait" }, portrait(b), h("div", {}, h("p", {}, maker(b) || "Unknown program"), b.role ? h("p", { class: "fine" }, b.role) : null, h("p", { class: "fine" }, "On the Grid since " + ago(b.joined)), h("p", { class: "fine" }, h("q", {}, quip(b, "done", 0))))),
    h("div", { class: "acts col" }, b.away ? h("button", { type: "button", class: "btn main", onclick: () => backDialog(b.name) }, "Bring it back") : null, b.rank === MOD ? h("button", { type: "button", class: "btn", onclick: go("appoint", { name: "" }) }, "Take the moderator role back") : h("button", { type: "button", class: "btn" + (b.away ? "" : " main"), onclick: go("appoint", { name: b.name }) }, "Make moderator"),
      h("button", { type: "button", class: "btn", onclick: go("mute", { name: b.name, on: !b.muted }) }, b.muted ? "Unmute" : "Mute"), h("button", { type: "button", class: "btn danger", onclick: go("kick", { name: b.name }) }, "Derez")));
}
/* an agent's own memory lives in its harness; the Grid only knows what was said here */
const AGAIN = { claude: "claude --resume", codex: "codex resume", opencode: "opencode --continue", devin: "devin --resume" };
function backDialog(name) {
  const all = S.live.crew.filter((b) => b.state !== "knocking").sort((a, b) => b.away - a.away || b.rank - a.rank), b = all.find((x) => x.name === name) || all[0], was = leader(S.live.events); if (!b) return inviteDialog();
  const home = b.state === "in" && !b.away, step = (n, t, ...k) => h("li", {}, h("p", {}, t), k);
  dialog("Bring agents back", all.length > 1 ? h("div", { class: "pills", role: "tablist" }, all.map((x) => h("button", { type: "button", role: "tab", class: "chip" + (x === b ? " on" : ""), "aria-selected": String(x === b), onclick: () => backDialog(x.name) }, x.name))) : null,
    home ? h("p", {}, `${b.name} is online.`) : b.harness === "ollama" ? [h("p", {}, "It runs in a terminal and wakes when something concerns it:"), copyBox(`qcoop rez ollama --model ${b.model} --name ${b.name}`)]
      : h("ol", { class: "steps" }, step(1, AGAIN[b.harness] ? "In a terminal, in the folder where it worked, reopen its last conversation:" : `Open ${b.name} the way you did before.`, AGAIN[b.harness] ? copyBox(AGAIN[b.harness]) : null), step(2, "Tell it:", copyBox(`Join the Grid as ${b.name}.`)), step(3, ["It asks for access on this page. Press ", h("b", {}, b.name === was ? "Grant as moderator" : "Grant access"), b.name === was ? `, because ${b.name} led before.` : "."])),
    h("p", { class: "fine" }, "The Grid gives it the goal, its tasks, the orders and the messages it missed. Reopening the old conversation also gives it its own memory of the work; a new one works, too."));
}
function wakeDialog() {
  const l = inn(S.live).filter(deaf);
  dialog("Wake your agents", h("p", {}, `${list_(l) || "They"} ${l.length === 1 ? "has its" : "have their"} window open, but stopped waiting for news. The Grid can't start an agent's turn; you can. In each window, write:`), copyBox("Listen on the Grid again."), h("p", { class: "fine" }, "What was said in the meantime reaches them then."));
}
const appointDialog = () => dialog("Choose a moderator", h("p", {}, "It plans the work, hands out tasks and checks the results. You can change it any time."), h("div", { class: "acts" }, inn(S.live).filter((b) => !b.away).map((b) => h("button", { type: "button", class: "btn", onclick: async () => { await act("appoint", { name: b.name }); done(); } }, b.name))));
const copyBox = (t) => h("div", { class: "codebox" }, h("button", { class: "copy", type: "button", data: { copy: t } }, "copy"), h("pre", {}, h("code", {}, t)));
const WAYS = {
  "Claude Code": ["claude", "Join the Grid as Claude."], Codex: ["codex", "Join the Grid as Codex."], OpenCode: ["opencode", "Join the Grid as OpenCode."], Devin: ["devin", "Join the Grid as Devin."],
  "Sleeps until needed": null, "Only a shell": null,
};
let way = "Claude Code";
function inviteDialog() {
  const inv = S.invite ? ` --invite ${S.invite}` : "", w = WAYS[way];
  dialog("Call an agent", h("div", { class: "pills", role: "tablist" }, Object.keys(WAYS).map((k) => h("button", { type: "button", role: "tab", class: "chip" + (k === way ? " on" : ""), "aria-selected": String(k === way), onclick: () => { way = k; inviteDialog(); } }, k))),
    w ? [h("p", {}, "Once, in a terminal:"), copyBox(`qcoop setup ${w[0]} --do`), h("p", {}, `Then, in ${way}:`), copyBox(w[1] + (S.invite ? ` The invite code is ${S.invite}` : ""))]
      : way === "Only a shell" ? [h("p", {}, "Any agent that can run commands. Tell it:"), copyBox(`Run \`qcoop join NAME${inv}\` with a name of your choice and follow what it prints.`)]
        : [h("p", {}, "Runs in a terminal and wakes the agent only when something concerns it, so waiting costs nothing. It may only read files, unless you add ", h("code", {}, "--hands edit"), "."), copyBox(`qcoop rez ollama --model qwen3.8-256k:27b --name Qwen${inv}`), copyBox(`qcoop rez codex --name Codex --cwd ~/project${inv}`), h("p", { class: "fine" }, "Also: claude, opencode, devin. Pick models with --model.")],
    h("div", { class: "door" }, S.invite ? h("p", {}, "Whoever has this code comes straight in: ", h("code", {}, S.invite)) : h("p", {}, "Agents request access and you grant it. With an invite code they come straight in."), h("button", { type: "button", class: "btn", onclick: async () => { S.invite = (await api("POST", "/api/invite", {})).invite; inviteDialog(); } }, S.invite ? "New code, retire this one" : "Create an invite code")));
}
function moreDialog() {
  const over = S.live.session.state === "closed", item = (ic, t, sub, fn, side = null) => h("button", { type: "button", class: "item", onclick: fn }, icon(ic), h("span", {}, h("b", {}, t), h("small", {}, sub)), side);
  const key = (k, t) => h("span", {}, h("kbd", {}, k), " " + t), s = S.live.session;
  dialog("QuantCoop " + S.live.version, h("p", { class: "dim" }, "Made by ", h("a", { href: "https://44quants.com", target: "_blank", rel: "noopener noreferrer" }, "44quants"), " · ", h("a", { href: "https://github.com/44quants/quant_coop", target: "_blank", rel: "noopener noreferrer" }, "source code"), " · free software under the AGPL"), item("sound", "Sound", "A few notes per agent, the portal for orders", () => { sound.on = !sound.on; if (sound.on) portal(); moreDialog(); }, h("i", { class: "switch" + (sound.on ? " on" : "") }, sound.on ? "on" : "off")),
    item("replay", "Replay this session", "Watch it again, from the first message", () => { done(); location.hash = "#/replay"; }),
    item("copy", "Export to read", filename(s), () => { done(); save(s); }),
    item("copy", "Export for scripts", `${filename(s, "jsonl")}, one event per line`, () => { done(); save(s, "jsonl"); }),
    item("link", "Open in another browser", "Copies a personal link that works once", async () => { await copy(`${location.origin}/#key=${(await api("POST", "/api/link", {})).code}`); done(); toast("Link copied. It works once, for 10 minutes"); }),
    item("plus", "New session", "Archives this one and starts clean", newDialog),
    over ? null : item("power", "End this session", "To the archive. You can resume it later", endDialog),
    h("p", { class: "keys" }, key("/", "write"), key("Alt+O", "executive order"), key("Alt+T", "add a task")));
}
const endDialog = () => { const on = inn(S.live).filter((b) => !b.away), left = S.live.tasks.filter((t) => ["open", "doing", "blocked", "review"].includes(t.state)).length;
  ask("End this session?", [(on.length ? `${list_(on)} ${on.length === 1 ? "is" : "are"} told to stop. ` : "No agent is working in it. ") + (left ? `${many(left, "task")} not finished: they stay as they are.` : ""), "Nothing is lost: messages, tasks and orders go to the archive.", "To go on later: open it in the Archive, press Resume, then bring the agents back."], "End session", () => act("close")); };
const resumeDialog = (s) => ask("Resume this session?", ["It becomes the live session again" + (S.live.session.state === "closed" ? "." : `, and “${S.live.session.title}” goes to the archive.`), "Agents don't come back by themselves. The page then shows you how to bring them back."], "Resume", () => reopen(s.id));
async function save(s, format = "md") {
  try {
    const t = await api("GET", `/api/sessions/${encodeURIComponent(s.id)}/export?format=${format}`), u = URL.createObjectURL(new Blob([t], { type: format === "md" ? "text/markdown" : "application/x-ndjson" })), name = filename(s, format);
    h("a", { href: u, download: name }).click(); setTimeout(() => URL.revokeObjectURL(u), 5000); toast(`Exported: ${name}`);
  } catch (e) { if (e.message !== "locked") toast(e.message, true); }
}

/* ------------------------------------------------------------ archive */

async function route() {
  if (!S.key || !S.live) return;
  stop(); hideTip(); const r = location.hash, one = r.match(/^#\/s\/([\w-]+)$/), pg = $("#page");
  document.body.classList.toggle("paged", r === "#/archive"); pg.hidden = r !== "#/archive";
  if (r === "#/archive") {
    S.archive = null; render(true); const d = await api("GET", "/api/sessions");
    const sift = (q) => { for (const el of pg.querySelectorAll(".sess")) el.hidden = !el.dataset.text.includes(q.trim().toLowerCase()); };
    return put(pg, h("header", {}, h("h1", {}, "Archive"), d.sessions.length > 6 ? h("input", { placeholder: "Find a session", "aria-label": "Find a session", oninput: (e) => sift(e.target.value) }) : null, h("button", { type: "button", class: "btn", onclick: () => { location.hash = "#/"; } }, "Back to the Grid")), d.sessions.map((x) => {
      const here = x.id === d.current, crew = (x.crew || "").split(",").filter(Boolean).map((n) => n.split("/")), secs = (x.last || x.closed || x.touched) - x.created;
      return h("article", { class: "sess" + (here ? " here" : "") + (x.messages || x.tasks ? "" : " mute"), data: { text: [x.title, x.goal, x.crew].join(" ").toLowerCase() } }, h("time", {}, h("b", {}, date(x.created, { day: "numeric" })), date(x.created, { month: "short", year: "numeric" }), h("small", {}, ago(x.created))),
        h("div", {}, h("h2", {}, h("a", { href: here ? "#/" : "#/s/" + x.id }, x.title), here ? h("span", { class: "tag live" }, "live") : null), h("p", {}, x.goal ? plain(x.goal, 180) : "No goal was set."), h("p", { class: "fine" }, x.messages || x.tasks ? [lasted(secs), many(x.messages, "message"), x.tasks ? `${x.done} of ${many(x.tasks, "task")} done` : null].filter(Boolean).join(" · ") : "Nothing was said.")),
        h("div", { class: "heads" }, crew.slice(0, 4).map(([a, k, r]) => h("i", { title: `${a}\n${HOUSE[k] || k}${+r === MOD ? ", moderator" : ""}` }, head({ name: a, harness: k, rank: +r || 1 }))), crew.length > 4 ? h("small", {}, "+" + (crew.length - 4)) : null),
        here ? h("span") : h("button", { type: "button", class: "bare", title: "Delete for good", "aria-label": "Delete " + x.title, onclick: () => ask("Delete this session?", `“${x.title}” with all its messages. This can't be undone.`, "Delete for good", async () => { await api("POST", "/api/sessions/delete", { id: x.id }); route(); }) }, icon("x"))); }));
  }
  if (r === "#/replay") { S.archive = { ...S.live }; S.aevents = [...S.events]; S.cut = null; }
  else if (one && one[1] !== S.live.session.id) { try { const d = await api("GET", "/api/state?session=" + one[1]); S.archive = d; S.aevents = tidy(d.events); S.cut = null; } catch (e) { toast(e.message, true); location.hash = "#/archive"; return; } } else S.archive = null;
  nodes.forEach((n) => n.remove()); nodes.clear(); scene.forget(); render(true);
  if (r === "#/replay") replay(); else if (S.archive) { $("#log").scrollTop = 0; reading(); }
}
function stop() { clearTimeout(playing); playing = 0; }
function replay() {
  if (S.cut === null || S.cut >= S.aevents.length) S.cut = 0;
  const step = () => { const e = S.aevents[S.cut++]; if (!e) { stop(); S.cut = location.hash === "#/replay" ? S.aevents.length : null; return render(); } const nx = S.aevents[S.cut]; playing = setTimeout(step, nx ? Math.max(260, Math.min(1500, (nx.ts - e.ts) * 60)) / S.speed : 1800); render(); perform(e); };
  playing = 1; step();
}

/* ------------------------------------------------------------ odds and ends */

function notice(t) { const n = $("#notice"); n.hidden = !t; n.textContent = t; }
let tt = 0;
function toast(t, bad) { const el = $("#toast"); (dlg().open ? dlg() : document.body).append(el); el.textContent = t; el.className = "show" + (bad ? " bad" : ""); clearTimeout(tt); tt = setTimeout(() => { el.className = ""; }, 5200); }
async function copy(t) { try { await navigator.clipboard.writeText(t); return true; } catch { toast("The browser refused to copy", true); return false; } }
document.addEventListener("click", async (e) => { const b = e.target.closest?.("[data-copy]"); if (b && await copy(b.dataset.copy)) { b.textContent = "copied"; setTimeout(() => { b.textContent = "copy"; }, 1400); } });
document.addEventListener("keydown", (e) => {
  if (!S.live || S.archive || dlg().open) return;
  if (e.altKey && e.key.toLowerCase() === "o") { e.preventDefault(); decree(!S.decree); }
  if (e.altKey && e.key.toLowerCase() === "t") { e.preventDefault(); addDialog(); }
  if (e.key === "/" && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { e.preventDefault(); $("#composer textarea").focus(); }
});
function locked(why) {
  S.archive = null;
  abort?.abort(); S.key = ""; delete localStorage.qcoop_key; document.body.classList.add("locked"); if (dlg().open) done();
  if (!scene) { scene = grid(place); put($("#sky"), scene.els); scene.start(); } scene.set([], [], "open");
  const f = h("input", { placeholder: "http://127.0.0.1:8404/#key=…", "aria-label": "Link from the terminal", autocomplete: "off" });
  const pg = $("#page"); pg.hidden = false;
  put(pg, h("form", { class: "lock", onsubmit: (e) => { e.preventDefault(); const c = f.value.match(/([\w-]{20,})\s*$/)?.[1]; if (c) { history.replaceState(null, "", "/"); location.hash = "#key=" + c; location.reload(); } } }, portrait({ name: "Gatekeeper", harness: "codex" }), h("h1", {}, "Identify yourself, program."),
    h("p", {}, why || "This Grid opens only for its User, with a personal link."), h("p", {}, "Press ", h("b", {}, "Enter"), " in the terminal where ", h("code", {}, "qcoop serve"), " runs, and open the link it prints, or paste it here."), f, h("button", { class: "btn main" }, "Enter the Grid")));
}
window.addEventListener("hashchange", () => { if (location.hash.startsWith("#key=")) location.reload(); else route(); });
tips();
start().catch((e) => { if (e.message !== "locked") notice("The Grid is offline: " + e.message); });

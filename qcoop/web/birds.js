/* The flock. Birds made of circles, wedges and stripes, in the spirit of
   mid-century nature prints. One species per kind of agent, a scarf for each
   individual, and a red comb for whoever leads.
   Drawn on a 120 × 120 grid, feet at y = 114, looking right. */
"use strict";
import { s, hash } from "./dom.js";

const INK = "#142027", CREAM = "#f6ecd8";
const SPECIES = {
  cardinal: { say: "cardinal", back: "#c9573a", body: "#e27a50", belly: "#f3b48a", wing: "#a8432d", beak: "#f2bd4b", mask: 1, crest: "sweep" },
  owl: { say: "owl", back: "#4f8f87", body: "#6fb0a4", belly: "#d9ead8", wing: "#38706b", beak: "#f2bd4b", owl: 1 },
  magpie: { say: "magpie", back: "#4d7f9e", body: "#46606e", belly: "#fbf3e2", wing: "#5aaee0", beak: "#c3cdd0", tail: "long", cheek: "#fbf3e2", tailc: "#5aaee0" },
  kingfisher: { say: "kingfisher", back: "#2f7fc1", body: "#3f97d8", belly: "#ef8f3f", wing: "#1f5f9a", beak: "#2b3a42", crest: "spiky", bill: "long", cheek: "#f6ecd8" },
  parrot: { say: "parrot", back: "#7a5cc4", body: "#9377dc", belly: "#d9cdf5", wing: "#5b3fa3", beak: "#f3d9a0", bill: "hook", crest: "fan", crestc: "#f2bd4b", tail: "long" },
  hummingbird: { say: "hummingbird", back: "#2f9b78", body: "#46bd93", belly: "#e8f3dc", wing: "#1f7a64", beak: "#33444c", bill: "needle", throat: "#e2557f", small: 1 },
  eagle: { say: "white-tailed eagle", back: "#6b4a33", body: "#80583c", belly: "#96694a", wing: "#523624", beak: "#f2bd4b", bill: "hook", head: "#f1e4cc", tailc: "#f6ecd8", brow: 1 },
  heron: { say: "heron", back: "#4a6b94", body: "#6a8db8", belly: "#e4ecf2", wing: "#36527a", beak: "#efb045", bill: "long", crest: "plume", tail: "short" },
  hen: { say: "hen", back: "#d8c6a2", body: "#efe2c6", belly: "#fbf5e6", wing: "#c7b186", beak: "#eea23c", tail: "fan" },
  swallow: { say: "swallow", back: "#2f4a7c", body: "#3f62a3", belly: "#f3e3cd", wing: "#223760", beak: "#33444c", throat: "#cf5a3a", tail: "fork" },
  sparrow: { say: "sparrow", back: "#8b6a4a", body: "#ab8560", belly: "#ecdcc0", wing: "#6d5037", beak: "#4a4038", mask: 1 },
};
const RULES = [[/bielik|eagle/, "eagle"], [/qwen/, "parrot"], [/gemma|gemini/, "hummingbird"], [/deepseek|whale/, "heron"],
  [/mistral|mixtral|devstral|swallow/, "swallow"], [/claude|opus|sonnet|haiku|fable/, "cardinal"], [/codex|gpt/, "owl"], [/devin|swe-/, "kingfisher"],
  [/opencode/, "magpie"], [/ollama|llama|phi|smol/, "hen"]];
const SCARF = ["#e8b84a", "#7cc3d8", "#e58aa0", "#9ccf7a", "#c9a2ec", "#f09a5c", "#7fd4b8", "#f4e4c1"];

export function species(b) {
  const own = { claude: "cardinal", codex: "owl", devin: "kingfisher", opencode: "magpie" }[b.harness];
  if (own) return own;
  const t = `${b.model || ""} ${b.harness || ""} ${b.name || ""}`.toLowerCase();
  for (const [re, sp] of RULES) if (re.test(t)) return sp;
  return "sparrow";
}
export const latin = (b) => SPECIES[species(b)].say;
export const scarf = (name) => SCARF[hash(name) % SCARF.length];

const p = (d, fill, more = {}) => s("path", { d, fill, ...more });
const c = (cx, cy, r, fill, more = {}) => s("circle", { cx, cy, r, fill, ...more });
const stripes = (list, col, w = 2) => s("g", { stroke: col, "stroke-width": w, "stroke-linecap": "round", fill: "none" }, list.map((d) => s("path", { d })));

const eye = (x, y, r, ring) => s("g", { class: "b-eye" }, ring && c(x, y, r + 2.6, ring), c(x, y, r, INK), c(x + r * .32, y - r * .36, r * .32, "#fff"));
const lid = (x, y, r) => s("path", { class: "b-lid", d: `M${x - r - 1} ${y}q${r + 1} ${r + 2} ${2 * r + 2} 0`, stroke: INK, "stroke-width": 2.6, fill: "none", "stroke-linecap": "round" });

/* the moderator's comb: the same for every species, so rank reads at a glance */
const comb = (x, y, k = 1) => s("g", { class: "b-comb", transform: `translate(${x} ${y}) scale(${k})` },
  p("M-15 6C-19-3-12-9-7-5C-7-14 3-15 4-6C9-13 18-8 14 1C13 5 11 7 9 8L-12 9Z", "#dc4637"), stripes(["M-9 2v3", "M1 0v4", "M9 1v3"], "#a82a22", 1.8));

function side(k, boss, who) {
  const head = k.head || k.body, g = [];
  /* tail */
  const tc = k.tailc || k.back;
  if (k.tail === "long") g.push(p("M40 74L-2 106L5 113L50 94Z", tc), stripes(["M40 82L6 107"], k.wing));
  else if (k.tail === "fan") g.push(p("M42 84C20 86 8 68 11 47C22 50 27 54 31 62C31 54 34 49 39 45C46 56 48 70 48 80Z", tc), stripes(["M18 56Q22 72 38 80", "M35 56Q36 68 43 78"], k.wing));
  else if (k.tail === "fork") g.push(p("M42 78L0 92L20 93L6 110L50 96Z", tc));
  else if (k.tail === "short") g.push(p("M38 78L16 96L46 96Z", tc));
  else g.push(p("M40 72L8 96L16 105L50 95Z", tc), stripes(["M38 82L14 99"], k.wing));
  /* legs */
  g.push(stripes(["M56 96V113M50 114h12", "M70 96V113M64 114h12"], k.beak === "#2b3a42" || k.beak === "#33444c" ? "#d98a4b" : k.beak, 3));
  /* body, belly, wing */
  g.push(p("M27 80C25 52 46 36 68 37C92 38 99 58 93 77C87 97 62 104 46 100C34 97 28 91 27 80Z", k.body));
  g.push(p("M93 56C99 76 86 99 56 101C60 84 70 65 93 56Z", k.belly));
  if (k.throat) g.push(p("M74 54C84 60 94 58 96 50C98 66 90 72 82 71C76 69 73 62 74 54Z", k.throat));
  g.push(s("g", { class: "b-wing" }, p("M67 59C48 52 28 66 19 95C42 98 68 88 67 59Z", k.wing),
    stripes(["M60 65Q42 66 30 88", "M62 71Q48 74 38 90", "M62 78Q54 82 47 91"], k.body, 2.2)));
  /* head */
  const H = [];
  if (!boss) {
    if (k.crest === "sweep") H.push(p("M66 26C58 20 52 12 44 8C58 4 78 6 88 21Z", k.back));
    if (k.crest === "spiky") H.push(p("M64 32L44 22L60 22L48 9L68 17L66 4L86 20Z", k.back));
    if (k.crest === "fan") H.push(p("M72 22C62 14 60 4 63-1C70 2 75 8 77 13C78 6 82 1 87 0C90 8 89 16 86 21Z", k.crestc));
    if (k.crest === "plume") H.push(s("path", { d: "M70 26C56 20 44 22 34 30M70 30C58 27 50 30 43 37", stroke: k.wing, "stroke-width": 3.4, fill: "none", "stroke-linecap": "round" }));
  } else H.push(comb(78, 14, 1.12));
  H.push(c(79, 38, 21, head));
  if (k.cheek) H.push(p("M64 44C72 40 80 46 78 56C70 58 63 52 64 44Z", k.cheek));
  if (k.mask) H.push(p("M84 30C92 26 101 32 101 41C98 50 90 52 85 48C81 43 80 35 84 30Z", INK, { opacity: .82 }));
  const bill = k.bill === "long" ? ["M97 33L128 41L97 41Z", "M97 41L124 42L96 47Z"] : k.bill === "needle" ? ["M98 36L134 33L98 40Z", "M98 40L130 35L97 43Z"]
    : k.bill === "hook" ? ["M95 28C110 26 117 36 113 50C108 44 102 42 96 42Z", "M96 42C102 42 106 45 108 49C103 51 98 49 95 47Z"] : ["M97 32L115 40L97 40Z", "M97 40L112 41L96 47Z"];
  H.push(p(bill[1], k.beak, { class: "b-jaw", opacity: .8 }), p(bill[0], k.beak));
  if (boss) H.push(p("M96 49C101 52 101 61 96 63C91 61 91 53 96 49Z", "#dc4637", { class: "b-comb" }));
  H.push(eye(87, 35, 4.6, k.mask ? CREAM : k.brow ? "#f2bd4b" : null), lid(87, 35, 4.6));
  if (k.brow) H.push(stripes(["M79 27L95 30"], "#523624", 3));
  /* scarf */
  const sc = scarf(who);
  g.push(s("g", { class: "b-head" }, H));
  g.push(p("M61 52C70 62 88 64 99 54L98 62C88 71 70 69 58 60Z", sc), p("M66 60L60 80L69 82L74 64Z", sc), stripes(["M62 75L70 77"], INK, 1.6));
  return g;
}

function owl(k, boss, who) {
  const sc = scarf(who);
  return [
    stripes(["M50 102V113M43 114h13", "M70 102V113M64 114h13"], k.beak, 3),
    p("M60 16C92 16 97 44 95 70C93 97 78 107 60 107C42 107 27 97 25 70C23 44 28 16 60 16Z", k.body),
    p("M60 60C80 60 84 76 81 88C77 101 69 104 60 104C51 104 43 101 39 88C36 76 40 60 60 60Z", k.belly),
    stripes(["M50 76l4 4 4-4", "M62 76l4 4 4-4", "M56 85l4 4 4-4", "M46 86l3 4 4-4", "M67 86l3 4 4-4", "M51 95l4 4 4-4", "M62 95l4 4 4-4"], k.back, 2.2),
    s("g", { class: "b-wing" }, p("M27 58C16 72 18 92 34 102C40 88 38 70 27 58Z", k.wing)), p("M93 58C104 72 102 92 86 102C80 88 82 70 93 58Z", k.wing),
    s("g", { class: "b-head" },
      boss ? comb(60, 11, 1.2) : [p("M30 34L24 6L50 20Z", k.back), p("M90 34L96 6L70 20Z", k.back)],
      c(45, 42, 18.5, k.back), c(75, 42, 18.5, k.back), c(45, 42, 14.5, CREAM), c(75, 42, 14.5, CREAM),
      eye(46.5, 42, 7.2, "#f2bd4b"), eye(73.5, 42, 7.2, "#f2bd4b"), lid(46.5, 42, 7.2), lid(73.5, 42, 7.2),
      p("M60 47L67 55L60 63L53 55Z", k.beak), p("M53 55L60 63L67 55Z", "#c98f2c", { class: "b-jaw" }), boss && p("M60 62C65 65 65 73 60 75C55 73 55 65 60 62Z", "#dc4637")),
    p("M33 62C46 74 74 74 87 62L88 70C74 81 46 81 32 70Z", sc), p("M72 71L78 90L87 86L82 67Z", sc), stripes(["M76 84L84 81"], INK, 1.6),
  ];
}

/* whole bird · `face` crops it to a round portrait */
export function bird(b, face = false) {
  const k = SPECIES[species(b)], boss = b.rank === 2;
  const box = face ? (k.owl ? "19 -3 82 82" : "44 -4 78 78") : "-8 -8 144 124";
  return s("svg", { viewBox: box, class: "bird" + (k.small ? " small" : ""), "aria-hidden": "true" }, k.owl ? owl(k, boss, b.name) : side(k, boss, b.name));
}

/* you */
export function farmer() {
  return s("svg", { viewBox: "0 0 80 80", class: "bird", "aria-hidden": "true" },
    p("M14 80C14 62 26 56 40 56C54 56 66 62 66 80Z", "#3d6d8a"), p("M28 58L30 80M52 58L50 80", "none", { stroke: "#28506a", "stroke-width": 5 }),
    c(40, 42, 15, "#eec39a"), p("M27 46C28 60 52 60 53 46C48 50 44 48 40 48C36 48 32 50 27 46Z", "#8a5a38"),
    c(34.5, 40, 1.9, INK), c(45.5, 40, 1.9, INK), p("M8 33C24 26 56 26 72 33C62 38 18 38 8 33Z", "#e3b04a"), p("M25 31C25 14 34 13 40 16C46 13 55 14 55 31C46 34 34 34 25 31Z", "#f2c765"),
    p("M25 27C34 31 46 31 55 27L55 31C46 34 34 34 25 31Z", "#c9503a"));
}

/* a task is an egg */
export function egg(state) {
  const id = { idea: ["none", "#8fa3a6"], open: ["#22343d", "#8fa3a6"], doing: ["#f2bd4b", "#f2bd4b"], blocked: ["#dc4637", "#dc4637"], review: ["#f6ecd8", "#f6ecd8"], done: ["#8cc07a", "#8cc07a"], dropped: ["none", "#4c5f67"] }[state] || ["none", "#8fa3a6"];
  return s("svg", { viewBox: "0 0 24 28", class: "egg " + state, "aria-hidden": "true" },
    p("M12 2C17 2 21.5 10 21.5 16.5C21.5 22 17.5 26 12 26C6.5 26 2.5 22 2.5 16.5C2.5 10 7 2 12 2Z", id[0], { stroke: id[1], "stroke-width": 1.8, "stroke-dasharray": state === "idea" ? "3 3" : null }),
    state === "done" && s("path", { d: "M7 15l3.5 3.5L17 11.5", stroke: INK, "stroke-width": 2.4, fill: "none", "stroke-linecap": "round" }),
    state === "review" && [c(9, 12, 1.3, "#b98d5a"), c(14.5, 15, 1.6, "#b98d5a"), c(9.5, 19, 1.5, "#b98d5a"), c(13, 9, 1, "#b98d5a")],
    state === "blocked" && s("path", { d: "M4 14l4 3 3-4 3 4 3-3 4 2", stroke: INK, "stroke-width": 1.8, fill: "none" }),
    state === "doing" && s("path", { d: "M8 16.5a4 4 0 004 4", stroke: "#a87a1e", "stroke-width": 1.8, fill: "none", "stroke-linecap": "round" }));
}
/* the seal under an executive order: 24 rays and a number */
export function seal(no, gold = true) {
  const rays = Array.from({ length: 48 }, (_, i) => { const r = i % 2 ? 29 : 33, a = i * Math.PI / 24; return `${(36 + r * Math.cos(a)).toFixed(1)} ${(36 + r * Math.sin(a)).toFixed(1)}`; });
  const [a, b, t] = gold ? ["#d79a26", "#f0c257", "#5c3c07"] : ["#a82a22", "#dc4637", "#ffe9dc"];
  return s("svg", { viewBox: "0 0 72 72", class: "seal", "aria-hidden": "true" }, s("polygon", { points: rays.join(" "), fill: a }), c(36, 36, 25, b), c(36, 36, 21.5, "none", { stroke: a, "stroke-width": 1.4 }),
    s("text", { x: 36, y: 27, "text-anchor": "middle", class: "seal-n", fill: t }, "No"), s("text", { x: 36, y: 48, "text-anchor": "middle", class: "seal-b", fill: t }, String(no)));
}

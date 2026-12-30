# Copyright (C) 2026 Krzysztof Suchcicki
# SPDX-License-Identifier: AGPL-3.0-or-later
"""The page's own code, run in Node where there is one."""
import re
import shutil
import subprocess
from pathlib import Path

import pytest

WEB = Path(__file__).parent.parent / "qcoop" / "web"

NOTES = """
globalThis.localStorage = { qcoop_sound: "1" };
let heard = 0;
const num = (...a) => { for (const v of a) if (!Number.isFinite(v)) throw new TypeError("non-finite"); };
const param = () => ({ setValueAtTime(v, t) { num(v, t); heard++; }, linearRampToValueAtTime: num, exponentialRampToValueAtTime: num });
const node = () => ({ frequency: param(), gain: param(), connect: (x) => x, start() {}, stop() {} });
globalThis.AudioContext = class { currentTime = 0; createOscillator = node; createGain = node; createBiquadFilter = node; };
const { blip } = await import(process.argv[1]);
for (const n of ["Claude", "Codex", "Devin", "human", "OpenCode", "Gemini"]) blip(n);
if (!heard) throw new Error("no sound was made");
"""


TEXT = """
import assert from "node:assert";
const { plain, filename } = await import(process.argv[1]);
assert.equal(plain("log_* files by SWE-2, one version in log_analysis_unified"), "log_* files by SWE-2, one version in log_analysis_unified");
assert.equal(plain("## Goal\\n- **bold**, *soft*, _it_ and `code_name`"), "Goal bold, soft, it and code_name");
assert.equal(plain("one unified and agreed version", 20), "one unified and…");
assert.equal(plain("x".repeat(30), 10).length, 10);
const at = new Date(2026, 11, 29, 19, 29, 28) / 1000, file = (title, ext) => filename({ title, created: at }, ext);
assert.equal(file("Unified Log Analysis"), "qcoop_session_2026-12-29_19-29_Unified_Log_Analysis.md");
assert.equal(file("Łódź: a/b\\\\c?", "jsonl"), "qcoop_session_2026-12-29_19-29_Łódź_a_b_c.jsonl");
assert.equal(file("../../.bashrc"), "qcoop_session_2026-12-29_19-29_bashrc.md");
assert.equal(file("  "), "qcoop_session_2026-12-29_19-29.md");
"""

GUIDE = """
import assert from "node:assert";
const { advise, audience, leader } = await import(process.argv[1]);
const now = 1e6, bot = (name, o = {}) => ({ name, state: "in", rank: 1, away: false, ears: true, heard: now, seen: now, status: "idle", activity: "", ...o });
const v = (crew, tasks = [], state = "open", goal = "Build it") => ({ session: { state, goal }, crew, tasks: tasks.map((s, i) => ({ id: i + 1, state: s, owner: "Codex" })) });
const is = (view, title, acts, o) => { const g = advise(view, now, o); assert.match(g.title, title); assert.deepEqual(g.acts, acts, g.title); assert.ok(g.text); return g; };
const boss = bot("Claude", { rank: 2 }), codex = bot("Codex"), off = { away: true, ears: false, seen: now - 4000 }, mute = { ears: false, heard: now - 4000 };
is(v([], [], "open", ""), /Set the goal/, ["goal"]);
is(v([]), /Call your agents/, ["invite"]);
is(v([bot("Codex", { state: "knocking" })]), /Codex wants to come in/, []);
is(v([boss, bot("A", { state: "knocking" }), bot("B", { state: "knocking" })]), /A and B want/, ["admit"]);
is(v([codex, bot("Devin")]), /Choose a moderator/, ["appoint"]);
is(v([boss, codex]), /Ready/, ["add"]);
is(v([boss, codex], ["open"]), /Waiting/, []);
is(v([boss, bot("Codex", { status: "working" })], ["doing"]), /Codex is working/, []);
is(v([boss, bot("Codex", { status: "working", ...mute })], ["doing"]), /still working/, []);
is(v([codex], ["review"]), /review/, ["task"]);
is(v([codex], ["blocked"]), /stuck/, ["task"]);
is(v([boss, codex], ["done", "done"]), /All 2 tasks are done/, ["end", "replay"]);
is(v([bot("Claude", { rank: 2, ...mute }), bot("Codex", mute)], ["done"]), /The task is done/, ["end", "wake"]);
is(v([bot("Claude", { rank: 2, ...mute })], ["doing"]), /Nobody is listening/, ["wake", "end"]);
assert.match(is(v([bot("Claude", off), bot("Codex", off)], ["done", "done"]), /All agents are offline/, ["end", "back"]).text, /All 2 tasks are done/);
assert.match(is(v([bot("Claude", off)], ["done", "doing"]), /Claude is offline/, ["back", "end"]).text, /1 of 2 tasks is not finished/);
is(v([bot("Claude", { state: "out" })]), /left/, ["back", "end"]);
is(v([boss], [], "frozen"), /Frozen/, ["thaw"]);
is(v([boss], ["done"], "closed"), /ended/, ["new", "reopen"]);
is(v([boss], ["done"], "closed"), /archive/, ["resume"], { ro: true });
is(v([boss], ["done"], "closed"), /Replay/, [], { ro: true, cut: 3 });
assert.equal(audience(v([boss, codex]), [], now), "");
assert.match(audience(v([boss, bot("Codex", off)]), [], now), /^Codex is offline and gets this later/);
assert.match(audience(v([boss, bot("Codex", off)]), ["Codex"], now), /It gets this when it comes back/);
assert.match(audience(v([bot("Codex", mute)]), [], now), /isn't listening/);
const deep = { ...mute, status: "working" };
assert.equal(audience(v([boss, bot("Devin", deep)]), [], now), "Devin is working and will read this when it next checks in.");
assert.equal(audience(v([bot("Codex", deep), bot("Devin", deep)]), [], now), "Codex and Devin are working and will read this when they next check in.");
assert.equal(audience(v([bot("Codex", mute), bot("Devin", deep)]), [], now), "Devin is working and will read this when it next checks in. Codex isn't listening now and may read this late.");
assert.equal(audience(v([bot("Devin", { ...deep, heard: now - 60 })]), [], now), "");
assert.equal(leader([{ kind: "rank", data: { robot: "Claude" } }, { kind: "say", data: {} }]), "Claude");
"""

node = pytest.mark.skipif(not shutil.which("node"), reason="needs Node")


def run(script, module):
    r = subprocess.run(["node", "--input-type=module", "-e", script, (WEB / module).as_uri()],
                       capture_output=True, text=True, timeout=20, check=False)
    assert r.returncode == 0, r.stderr


@node
def test_names_survive_and_files_are_named_after_the_session():
    # a goal once lost the underscores of its file names and was cut in the middle of one
    run(TEXT, "md.js")


@node
def test_every_state_says_what_to_do():
    run(GUIDE, "guide.js")


def test_no_grey_browser_tooltips():
    # h() turns "title" into our own tooltip; these would go around it
    for f in WEB.glob("*.js"):
        assert not re.search(r"(?<!document)\.title = |setAttribute\(\"title\"", f.read_text()), f.name
    assert " title=" not in (WEB / "index.html").read_text()


@node
def test_every_name_has_notes_that_can_be_played():
    # hashes above 2^31 used to turn negative, and the error looked like "The Grid is offline"
    run(NOTES, "sound.js")

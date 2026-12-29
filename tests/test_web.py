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

node = pytest.mark.skipif(not shutil.which("node"), reason="needs Node")


def run(script, module):
    r = subprocess.run(["node", "--input-type=module", "-e", script, (WEB / module).as_uri()],
                       capture_output=True, text=True, timeout=20, check=False)
    assert r.returncode == 0, r.stderr


@node
def test_names_survive_and_files_are_named_after_the_session():
    # a goal once lost the underscores of its file names and was cut in the middle of one
    run(TEXT, "md.js")


def test_no_grey_browser_tooltips():
    # h() turns "title" into our own tooltip; these would go around it
    for f in WEB.glob("*.js"):
        assert not re.search(r"(?<!document)\.title = |setAttribute\(\"title\"", f.read_text()), f.name
    assert " title=" not in (WEB / "index.html").read_text()


@node
def test_every_name_has_notes_that_can_be_played():
    # hashes above 2^31 used to turn negative, and the error looked like "The Grid is offline"
    run(NOTES, "sound.js")

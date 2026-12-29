"""The page's own code, run in Node where there is one."""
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


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node")
def test_every_name_has_notes_that_can_be_played():
    # hashes above 2^31 used to turn negative, and the error looked like "The Grid is offline"
    r = subprocess.run(["node", "--input-type=module", "-e", NOTES, (WEB / "sound.js").as_uri()],
                       capture_output=True, text=True, timeout=20, check=False)
    assert r.returncode == 0, r.stderr

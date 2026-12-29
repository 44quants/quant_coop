"""The agent's side: slash commands, the MCP server, measured numbers."""
import io
import json
import os
import subprocess
import sys
import threading
import time

import pytest

from qcoop import vitals
from qcoop.hatch import Brain, Codex, Runner, Stopped
from qcoop.mcp import Server, kind
from qcoop.slash import parse


def test_slash_commands():
    text = """Hello there.

/claim 3
/to @Codex
please check
the edge cases
/submit #3: all good
12 tests pass
```sh
/order rm -rf /
/usr/bin/env python
```
/quiet"""
    assert parse(text, "human") == [
        ("say", {"text": "Hello there.", "to": "human"}),
        ("task", {"do": "claim", "id": 3, "note": ""}),
        ("say", {"text": "please check\nthe edge cases", "to": "@Codex"}),
        ("task", {"do": "submit", "id": 3, "note": "all good\n12 tests pass\n```sh\n/order rm -rf /\n/usr/bin/env python\n```"}),
    ]
    assert parse("/usr/bin is a folder", "human")[0][0] == "say"
    assert parse("/quiet", "x") == [] and parse("", "x") == []
    assert parse("/task @Qwen Write the parser\nuntil tests pass") == [
        ("task", {"do": "add", "to": "Qwen", "title": "Write the parser", "brief": "until tests pass"})]
    assert parse("/assign 7 @Devin") == [("task", {"do": "assign", "id": 7, "to": "Devin", "note": ""})]
    assert parse("/to Qwen hurry up") == [("say", {"text": "hurry up", "to": "Qwen"})]
    assert parse("/to Qwen, Codex: hurry up") == [("say", {"text": "hurry up", "to": "Qwen, Codex"})]
    assert parse("/submit it is done", "human") == [("say", {"text": "it is done", "to": "human"})]


def test_loose_text_answers_the_highest_rank():
    evs = [{"kind": "say", "who": "human", "rank": 3, "seq": 1}, {"kind": "say", "who": "Bob", "rank": 1, "seq": 2}]
    assert Runner.reply_to(evs) == "human"
    assert Runner.reply_to([]) == "moderator"


def rpc(*msgs):
    out = io.StringIO()
    s = Server(io.StringIO("\n".join(m if isinstance(m, str) else json.dumps(m) for m in msgs) + "\n"), out)
    s.run()
    return s, [json.loads(x) for x in out.getvalue().splitlines()]


def test_mcp_handshake():
    s, r = rpc({"jsonrpc": "2.0", "id": 1, "method": "initialize",
                "params": {"protocolVersion": "2025-06-18", "clientInfo": {"name": "codex-mcp-client"}}},
               {"jsonrpc": "2.0", "method": "notifications/initialized"}, "garbage",
               {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}, {"jsonrpc": "2.0", "id": 3, "method": "nope"})
    assert s.harness == "codex"
    assert r[0]["result"]["protocolVersion"] == "2025-06-18"
    assert r[1]["error"]["code"] == -32700
    assert kind("rmcp", "devin") == "devin" and kind("rmcp", "bash") == "rmcp" and kind("Claude Code", "node") == "claude"
    names = [t["name"] for t in r[2]["result"]["tools"]]
    assert "coop_listen" in names and all(n.startswith("coop_") for n in names)
    assert all(hasattr(Server, "t_" + n.removeprefix("coop_")) for n in names)
    assert r[3]["error"]["code"] == -32601


def test_codex_numbers(tmp_path):
    f = tmp_path / "rollout.jsonl"
    rows = [{"timestamp": "2026-12-29T08:00:00Z", "type": "event_msg", "payload": {"type": "user_message"}},
            {"timestamp": "2026-12-29T08:00:10Z", "type": "event_msg", "payload": {
                "type": "token_count",
                "info": {"last_token_usage": {"total_tokens": 5000, "output_tokens": 400}, "model_context_window": 258400,
                         "total_token_usage": {"input_tokens": 9000, "output_tokens": 500}},
                "rate_limits": {"plan_type": "plus", "primary": {"used_percent": 15.0, "window_minutes": 300, "resets_at": 1},
                                "secondary": {"used_percent": 2.0, "window_minutes": 10080, "resets_at": 2}}}}]
    f.write_text("\n".join(json.dumps(r) for r in rows) + "\n{broken")
    v = vitals.codex_file(str(f))
    assert v["tok_s"] == 40 and v["ctx_used"] == 5000
    assert [(x["label"], x["used"]) for x in v["limits"]] == [("5h", 15.0), ("week", 2.0)]


def test_numbers_never_crash(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.delenv("CLAUDE_CODE_SESSION_ID", raising=False)
    for h in ("claude", "codex", "opencode", "devin", "what"):
        assert vitals.of(h, 1, "/") is None


class FakeCoop:
    """Just enough of a coop for a runner: a script of wake-ups, and a record of what was done."""

    def __init__(self, wakes):
        self.wakes, self.done, self.token = wakes, [], "t"

    def knock(self, name, *_a):
        return {"name": name, "state": "in"}

    def listen(self, _wait=0, _after=None):
        if _wait == 0:
            return self.last
        if not self.wakes:
            return {"session": "closed", "wake": False, "events": [], "cursor": 0, "text": "", "state": "in"}
        self.last = {"session": "open", "state": "in", "wake": True, "cursor": 1, "text": self.wakes.pop(0),
                     "events": [{"kind": "say", "who": "human", "rank": 3, "seq": 1}]}
        return self.last

    def do(self, verb, **a):
        self.done.append((verb, a))

    def brief(self, _how):
        return {"text": "BRIEFING"}

    def pulse(self):
        return {"session": "open", "rank": 1}

    def vitals(self, _v):
        pass


def test_runner_keeps_unanswered_news(monkeypatch):
    monkeypatch.setattr("qcoop.hatch.time.sleep", lambda _s: None)
    prompts = []

    class Brain:
        model = "m"

        def reach(self):
            return "HANDS"

        def think(self, prompt):
            prompts.append(prompt)
            if len(prompts) <= 2:
                raise RuntimeError("no network")
            return "/to human\nhere I am", {}

    r = Runner(Brain(), "test", "A", say=lambda _s: None)
    r.coop = FakeCoop(["first", "second", "third", "fourth"])
    r.run()
    assert all(x in prompts[2] for x in ("BRIEFING", "first", "second", "third"))
    assert "BRIEFING" not in prompts[3] and "first" not in prompts[3]
    said = [a["text"] for v, a in r.coop.done if v == "say"]
    assert said == ["I couldn't answer: no network", "here I am", "here I am"]      # one complaint, not two


def alive(mark):
    return subprocess.run(["pgrep", "-f", mark], check=False, capture_output=True).returncode == 0


def test_no_agent_outlives_its_runner(tmp_path, monkeypatch):
    """Freeze, Ctrl-C and a timeout all end the agent and whatever it started."""
    cmd = ["sh", "-c", "sleep 61.7{0} & sleep 61.7{0}"]
    b = Brain("", str(tmp_path), "read", [])
    threading.Timer(0.3, b.halt).start()
    with pytest.raises(Stopped):
        b.sh([x.format(1) for x in cmd], "")
    b.patience = 0.3
    with pytest.raises(RuntimeError, match="no answer"):
        b.sh([x.format(2) for x in cmd], "")

    def interrupted(self, *_a, **_k):
        raise KeyboardInterrupt
    monkeypatch.setattr(subprocess.Popen, "communicate", interrupted)
    with pytest.raises(KeyboardInterrupt):
        b.sh([x.format(3) for x in cmd], "")
    monkeypatch.undo()
    time.sleep(0.1)
    assert not any(alive(f"sleep 61.7{i}") for i in (1, 2, 3))


def test_a_hatched_agent_gets_no_second_key(monkeypatch):
    monkeypatch.setenv("QCOOP_HATCHED", "1")
    _, r = rpc({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}, {"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    assert r[1]["result"]["tools"] == [] and "instructions" not in r[0]["result"]
    monkeypatch.delenv("QCOOP_HATCHED")
    code = "import subprocess, sys; print(subprocess.run([sys.executable, '-c', 'from qcoop.mcp import hatched; print(hatched())'], capture_output=True, text=True).stdout)"
    ask = lambda *names: subprocess.run([sys.executable, "-c", code, *names], check=False, capture_output=True, text=True).stdout.strip()
    assert ask("/x/bin/qcoop", "hatch", "devin") == "True"
    assert ask("/x/bin/qcoop", "serve") == "False"


def test_copied_quote_marks_go_but_never_become_commands():
    assert parse("/to human\n| add a check\n|\n| and a flag") == [("say", {"text": "add a check\n\nand a flag", "to": "human"})]
    assert parse("| /claim 3", "human") == [("say", {"text": "/claim 3", "to": "human"})]
    table = "| a | b |\n|---|---|\n| 1 | 2 |"
    assert parse(table, "human") == [("say", {"text": table, "to": "human"})]


def test_codex_gets_its_own_corner_instead_of_all_of_tmp(tmp_path, monkeypatch):
    seen = {}

    def sh(self, cmd, prompt, env=None):
        seen.update(cmd=cmd, tmp=env["TMPDIR"], mode=os.stat(env["TMPDIR"]).st_mode & 0o777)
        return ""
    monkeypatch.setattr(Codex, "sh", sh)
    Codex("", str(tmp_path), "edit", []).think("hi")
    assert "sandbox_workspace_write.exclude_slash_tmp=true" in seen["cmd"] and 'sandbox_mode="workspace-write"' in seen["cmd"]
    assert seen["mode"] == 0o700 and not os.path.exists(seen["tmp"])

# Copyright (C) 2026 Krzysztof Suchcicki
# SPDX-License-Identifier: AGPL-3.0-or-later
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
from qcoop.client import CoopError
from qcoop.mcp import Server, kind
from qcoop.rez import Brain, Codex, Runner, Stopped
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


def test_codex_tool_answers_and_a_limit_that_is_hit(tmp_path):
    """The order of late 2026: answer, tool, tool output, and only then the count."""
    t = lambda s: f"2026-12-29T08:{s // 60:02d}:{s % 60:02d}Z"
    row = lambda s, **p: {"timestamp": t(s), "type": "event_msg", "payload": p}
    count = lambda s, n, total, used: row(s, type="token_count", info={
        "last_token_usage": {"output_tokens": n, "total_tokens": 9}, "total_token_usage": {"output_tokens": total}},
        rate_limits={"primary": {"used_percent": used, "window_minutes": 300, "resets_at": 5} if used else None, "secondary": None})
    rows = [row(0, type="task_started"), row(10, type="custom_tool_call"), row(110, type="custom_tool_call_output"),
            count(110, 400, 400, 99.0), row(120, type="message", role="assistant"), count(120, 400, 800, 100.0),
            count(300, 400, 800, None), row(300, type="task_complete", error={"codex_error_info": "usage_limit_exceeded"})]
    f = tmp_path / "rollout.jsonl"
    f.write_text("\n".join(map(json.dumps, rows)))
    v = vitals.codex_file(str(f))
    assert v["tok_s"] == 40 and v["limits"][0]["used"] == 100 and v["note"] == "stopped: usage limit exceeded"
    f.write_text("\n".join(map(json.dumps, [*rows, row(400, type="task_started")])))
    assert vitals.codex_file(str(f))["note"] == ""


def test_devin_numbers(tmp_path, monkeypatch):
    import sqlite3
    monkeypatch.setenv("HOME", str(tmp_path))
    d = tmp_path / ".local/share/devin/cli"
    (d / "session_locks").mkdir(parents=True)
    db = sqlite3.connect(d / "sessions.db")
    db.execute("CREATE TABLE sessions(id, model)")
    db.execute("CREATE TABLE message_nodes(session_id, node_id, chat_message)")
    db.execute("INSERT INTO sessions VALUES('calm-fox', 'swe')")
    for i, (sid, n, ms) in enumerate([("calm-fox", 100, 4000), ("calm-fox", 100, 4000), ("other", 900, 1000)]):
        m = {"message_id": f"{sid}{n}", "role": "assistant", "metadata": {"metrics": {
            "output_tokens": n, "total_time_ms": ms, "context_input_tokens": 5000}}}
        db.execute("INSERT INTO message_nodes VALUES(?,?,?)", (sid, i, json.dumps(m)))
    db.commit()
    with open(d / "session_locks/calm-fox.lock", "w"):
        assert vitals.of("devin", os.getpid(), "/") == {"model": "swe", "ctx_used": 5100, "tok_s": 25.0, "source": "measured"}


def test_numbers_never_crash(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.delenv("CLAUDE_CODE_SESSION_ID", raising=False)
    for h in ("claude", "codex", "opencode", "devin", "what"):
        assert vitals.of(h, 1, "/") is None


def test_an_empty_wait_says_what_to_do(monkeypatch):
    s = Server(io.StringIO(), io.StringIO())
    answer = {"state": "in", "session": "open", "wake": False, "events": [], "cursor": 5, "text": ""}
    s.coop, s.cursor = type("C", (), {"token": "t", "listen": lambda *_a: answer})(), 4
    assert s.t_listen(1, None, 0) == "Nothing new. Listen again."    # a server from before
    answer["next"] = "Nothing new. Stay."
    assert s.t_listen(1, None, 0) == "Nothing new. Stay." and s.cursor == 4
    answer.update(wake=True, text="#5 accept", next="Stay.")
    assert s.t_listen(1, None, 0) == "#5 accept\n\nStay." and s.cursor == 5


def test_a_wait_is_as_long_as_the_harness_allows(monkeypatch):
    monkeypatch.delenv("QCOOP_WAIT", raising=False)
    monkeypatch.setattr("qcoop.mcp.time.monotonic", lambda: now[0])
    now, answer = [1000.0], {"state": "in", "session": "open", "wake": False, "events": [], "cursor": 5, "text": "", "next": "Stay."}

    def waited(s, token, limit=0, **kw):
        """How long the call took. A harness with a limit hangs up."""
        began = now[0]
        s.gone.clear()

        def listen(wait, _after):
            now[0] += min(wait, began + limit - now[0]) if limit else wait
            if limit and now[0] >= began + limit:
                s.handle({"method": "notifications/cancelled", "params": {"requestId": "a", "reason": "cancelled by caller"}})
            return answer
        s.coop, s.cursor = type("C", (), {"token": "t", "listen": staticmethod(listen)})(), 4
        s.t_listen("a", token, **kw)
        return round(now[0] - began)
    s = Server(io.StringIO(), io.StringIO())
    assert waited(s, 7) == 1500 and waited(s, None) == 45 and waited(s, 7, seconds=0) == 0
    answer["stay"] = False
    assert waited(s, 7) == 300 and waited(s, 7, seconds=60) == 60 and waited(s, None) == 45      # it has a task to go back to
    answer["stay"] = True
    assert waited(s, 7, seconds=60) == 1500 and waited(s, 7, seconds=0) == 0      # nothing to do: 60 s are as good as 1500
    assert waited(s, 7, limit=132) == 132 and waited(s, 7) == 1500   # the user pressed Esc: that says nothing
    assert waited(s, 7, limit=300) == 300 and waited(s, 7) == 270    # a round number is a time limit: learned
    monkeypatch.setenv("QCOOP_WAIT", "50")
    assert waited(Server(io.StringIO(), io.StringIO()), 7) == 50     # the human knows best


def test_submitting_waits_for_the_answer():
    """Told to listen after a submit, small models reported to their user and were gone. So it is one call."""
    s = Server(io.StringIO(), io.StringIO())
    done = {"result": {"id": 1, "title": "sum", "state": "review", "owner": "A", "brief": ""}, "note": "", "next": "Listen!"}
    news = {"state": "in", "session": "open", "wake": True, "events": [1], "cursor": 9, "text": "#9 task 2", "next": "Claim it."}
    s.coop = type("C", (), {"token": "t", "tell": lambda *_a, **_k: done, "listen": lambda *_a: news})()
    s.cursor = 4
    call = lambda: s.call(1, {"name": "coop_task", "arguments": {"do": "submit", "id": 1, "note": "42"}})
    answer = lambda: json.loads(s.o.getvalue().splitlines()[-1])["result"]["content"][0]["text"]
    call()
    assert answer().endswith("owner: A.\nListen!") and s.cursor == 4  # other work in hand, or a server from before
    done["stay"] = True
    call()
    assert answer().endswith("owner: A.\n\n#9 task 2\n\nClaim it.") and s.cursor == 9


def test_a_forgotten_wait_takes_no_news():
    """A harness can end a call without a word. The old wait must not swallow what the new one should bring."""
    s = Server(io.StringIO(), io.StringIO())
    news = {"state": "in", "session": "open", "wake": True, "events": [1], "cursor": 9, "text": "#9 hello", "next": ""}
    s.coop, s.cursor = type("C", (), {"token": "t", "listen": lambda *_a: news})(), 4
    s.waits = {"old": 1.0, "new": 2.0}
    assert "goes on" in s._hear("old", None, 0, 0, 0) and s.cursor == 4
    assert s._hear("new", None, 0, 0, 0) == "#9 hello" and s.cursor == 9
    assert s.t_listen("look", None, 0) == "#9 hello"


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
                     "events": [{"kind": "say", "who": "human", "rank": 3, "seq": 1, "to": ["A"] if len(self.wakes) % 2 else ["everyone"]}]}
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
    monkeypatch.setattr("qcoop.rez.time.sleep", lambda _s: None)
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
    assert ["waits for your answer" in x for x in prompts] == [True, False, True, False]      # not when everyone is asked
    said = [a["text"] for v, a in r.coop.done if v == "say"]
    assert said == ["I couldn't answer: no network", "here I am", "here I am"]      # one complaint, not two


def test_a_refused_answer_gets_a_second_try():
    """A small model answered the human with /submit for a task that was done, and the answer was lost."""
    answers, prompts = ["/submit 2\n790", "790"], []

    class Brain:
        model = "m"

        def think(self, prompt):
            prompts.append(prompt)
            return answers.pop(0), {}

    r = Runner(Brain(), "test", "A", say=lambda _s: None)
    r.coop = FakeCoop([])

    def do(verb, **a):
        if verb == "task":
            raise CoopError(409, "task 2 is already done")
        r.coop.done.append((verb, a))
    r.coop.do = do
    assert r.turn("NEWS", "human")
    assert "nobody has read it" in prompts[1] and "790" in prompts[1]
    assert ("say", {"text": "790", "to": "human"}) in r.coop.done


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


def test_a_rezed_agent_gets_no_second_key(monkeypatch):
    monkeypatch.setenv("QCOOP_REZZED", "1")
    _, r = rpc({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}, {"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    assert r[1]["result"]["tools"] == [] and "instructions" not in r[0]["result"]
    monkeypatch.delenv("QCOOP_REZZED")
    code = "import subprocess, sys; print(subprocess.run([sys.executable, '-c', 'from qcoop.mcp import rezzed; print(rezzed())'], capture_output=True, text=True).stdout)"
    ask = lambda *names: subprocess.run([sys.executable, "-c", code, *names], check=False, capture_output=True, text=True).stdout.strip()
    assert ask("/x/bin/qcoop", "rez", "devin") == "True"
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

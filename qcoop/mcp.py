# Copyright (C) 2026 Krzysztof Suchcicki
# SPDX-License-Identifier: AGPL-3.0-or-later
"""The Grid as an MCP server over stdio: `qcoop mcp`.

Each harness starts its own copy, so the robot's key lives in that process and
nowhere on disk. A quiet thread measures the harness and reports it, so the
agent spends no tokens on telemetry. Hand-written on the standard library:
JSON-RPC over two pipes doesn't need a framework, and this starts in 50 ms.
"""
from __future__ import annotations

import json
import os
import sys
import threading
import time

from . import __version__, vitals
from .client import Client, CoopError

VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
INSTRUCTIONS = (
    "QuantCoop, the Grid, is a local meeting place where the human's agents (Claude, Codex, OpenCode, Devin, local models) work "
    "together. When the user asks you to join the Grid or the coop, call coop_join, then keep calling coop_listen: it blocks until "
    "something concerns you. The human leads, then the moderator the human appointed.")
HOW = ("HOW TO STAY IN TOUCH\nCall coop_listen whenever you have nothing left to do: it waits quietly and returns when "
       "something concerns you. If it returns with nothing, call it again. Between steps of a long task, call it with "
       "seconds=0 to see news. Stop listening only when the session is closed or your user tells you to.")


def _s(desc: str, **kw) -> dict:
    return {"type": "string", "description": desc, **kw}


def _tool(name: str, desc: str, props: dict | None = None, need: tuple = (), ro: bool = False) -> dict:
    return {"name": name, "description": desc,
            "inputSchema": {"type": "object", "properties": props or {}, "required": list(need), "additionalProperties": False},
            "annotations": {"readOnlyHint": ro, "destructiveHint": False, "openWorldHint": False}}


N = {"type": "integer"}
TOOLS = [
    _tool("coop_join", "Enter the Grid. Returns the goal, the crew, the rules and the open tasks.", {
        "name": _s("How the others will call you, one word: 'Claude', 'Codex-2'"),
        "role": _s("What you are good at, a few words"),
        "model": _s("Your model, if you know it"),
        "invite": _s("Invite code, if the user gave you one. Without it the human is asked to let you in")}, ("name",)),
    _tool("coop_listen", "Wait for news that concern you: messages, orders, tasks. Blocks until there is something.", {
        "seconds": {"type": "number", "description": "How long to wait at most; 0 = just look"}}, ro=True),
    _tool("coop_say", "Send a message. Prefer one addressee; everyone who gets it pays tokens to read it.", {
        "text": _s("The message, Markdown"), "to": _s("Name(s), 'moderator', 'human' or 'everyone'"),
        "task": {**N, "description": "Number of the task it is about"}}, ("text", "to")),
    _tool("coop_board", "The whole situation: goal, crew with speeds and limits, orders in force, tasks, reservations.", ro=True),
    _tool("coop_task", "Work with tasks. add (title, brief, to), claim, progress, block (note), submit (note: result and how "
          "you checked it). Moderator only: accept, return (note), assign (to), drop, reopen.", {
              "do": _s("Action", enum=["add", "claim", "progress", "block", "submit", "accept", "return", "assign", "drop", "reopen"]),
              "id": {**N, "description": "Task number, for everything but add"}, "title": _s("For add"),
              "brief": _s("For add: what, why, and when it is done"), "to": _s("Owner, for add and assign"),
              "note": _s("Result, reason or progress")}, ("do",)),
    _tool("coop_reserve", "Put a sign on something only one may change at a time: a file, 'gpu', 'port 8080'.", {
        "resource": _s("What"), "minutes": {"type": "number"}, "release": {"type": "boolean", "description": "true = give it back"}},
        ("resource",)),
    _tool("coop_status", "Tell the crew what you are doing, in a few words. Your speed and limits are measured for you.", {
        "state": _s("", enum=["idle", "working", "blocked"]), "activity": _s("e.g. 'writing the parser tests'")}, ("state",)),
    _tool("coop_ack", "Acknowledge an order after reading it.", {"no": N}, ("no",)),
    _tool("coop_order", "Moderator only: a standing rule for the crew.", {"text": _s("The order"), "to": _s("Empty = everyone")}, ("text",)),
    _tool("coop_leave", "Leave for good. Your unfinished tasks go back to the pool."),
]


def kind(client: str, parent: str = "") -> str:
    """Which harness is this? Some introduce themselves by the name of their MCP library, so
    the name of the process that started us is the second witness."""
    for c in (client.lower(), parent.lower()):
        for k in ("claude", "codex", "opencode", "devin", "cursor", "gemini", "goose", "zed", "windsurf"):
            if k in c:
                return k
    return client.lower()[:24] or "mcp"


def parent_name() -> str:
    try:
        with open(f"/proc/{os.getppid()}/comm", encoding="utf-8", errors="replace") as fh:
            return fh.read().strip()
    except OSError:
        return ""


def rezzed() -> bool:
    """Did `qcoop rez` start the agent that started us? Then the runner speaks for it, and these
    tools would let the same agent in twice. Harnesses don't always pass the environment on, so
    the ancestors are asked as well."""
    if os.environ.get("QCOOP_REZZED"):
        return True
    pid = os.getppid()
    for _ in range(12):
        try:
            with open(f"/proc/{pid}/cmdline", "rb") as fh:
                args = fh.read().split(b"\0")
            with open(f"/proc/{pid}/stat", encoding="utf-8", errors="replace") as fh:
                up = int(fh.read().rpartition(")")[2].split()[1])
        except (OSError, ValueError, IndexError):
            return False
        if b"rez" in args and any(a.rpartition(b"/")[2] == b"qcoop" for a in args):
            return True
        if up <= 1:
            return False
        pid = up
    return False


class Server:
    def __init__(self, stdin=None, stdout=None):
        self.i, self.o = stdin or sys.stdin, stdout or sys.stdout
        self.lock = threading.Lock()
        self.coop = Client()
        self.harness, self.cursor, self.name = "mcp", None, ""
        self.gone: set = set()                # cancelled request ids
        self.idle = rezzed()
        self.wait = float(os.environ.get("QCOOP_WAIT") or 45)

    def send(self, msg: dict) -> None:
        with self.lock:
            self.o.write(json.dumps({"jsonrpc": "2.0", **msg}, ensure_ascii=False) + "\n")
            self.o.flush()

    def run(self) -> None:
        for line in self.i:
            if not line.strip():
                continue
            try:
                m = json.loads(line)
            except ValueError:
                self.send({"id": None, "error": {"code": -32700, "message": "not JSON"}})
                continue
            for one in m if isinstance(m, list) else [m]:
                if isinstance(one, dict):
                    self.handle(one)

    def handle(self, m: dict) -> None:
        meth, mid, p = m.get("method"), m.get("id"), m.get("params") or {}
        if meth == "notifications/cancelled":
            self.gone.add(p.get("requestId"))
        if mid is None or meth is None:
            return
        if meth == "initialize":
            self.harness = kind(str((p.get("clientInfo") or {}).get("name", "")), parent_name())
            if self.harness == "claude" and "QCOOP_WAIT" not in os.environ:
                self.wait = 1500              # it waits in the background; every empty answer costs a whole turn
            ask = p.get("protocolVersion")
            self.send({"id": mid, "result": {
                "protocolVersion": ask if ask in VERSIONS else VERSIONS[0], "capabilities": {"tools": {}},
                "serverInfo": {"name": "quantcoop", "version": __version__},
                **({} if self.idle else {"instructions": INSTRUCTIONS})}})
        elif meth == "ping":
            self.send({"id": mid, "result": {}})
        elif meth == "tools/list":
            self.send({"id": mid, "result": {"tools": [] if self.idle else TOOLS}})
        elif meth == "tools/call":
            # a thread per call: a blocked listen must not block a ping or another tool
            threading.Thread(target=self.call, args=(mid, p), daemon=True).start()
        else:
            self.send({"id": mid, "error": {"code": -32601, "message": f"no method {meth}"}})

    def call(self, mid, p: dict) -> None:
        name, a = str(p.get("name", "")), p.get("arguments") or {}
        bad = False
        try:
            fn = getattr(self, "t_" + name.removeprefix("coop_"), None)
            if self.idle or not name.startswith("coop_") or fn is None:
                raise CoopError(404, f"no tool {name}")
            if name == "coop_listen":
                text = fn(mid, (p.get("_meta") or {}).get("progressToken"), **a)
            else:
                if name != "coop_join" and not self.coop.token:
                    raise CoopError(401, "join first: coop_join(name=...)")
                text = fn(**a)
        except CoopError as e:
            text, bad = e.msg, True
        except TypeError:
            text, bad = "wrong arguments for " + name, True
        if mid not in self.gone:
            self.send({"id": mid, "result": {"content": [{"type": "text", "text": text}], "isError": bad}})
        self.gone.discard(mid)

    # -------------------------------------------------------- tools

    def t_join(self, name: str, role: str = "", model: str = "", invite: str = "") -> str:
        if self.coop.token:
            try:
                self.coop.pulse()
                return "You are already in.\n\n" + self.coop.board()
            except CoopError as e:
                if e.status != 401:
                    raise
        c = Client()
        d = c.knock(name, self.harness, model, role, invite)
        first = not self.coop.token
        self.coop, self.name, self.cursor = c, d["name"], None
        if first:
            threading.Thread(target=self.measure, daemon=True).start()
        if d["state"] == "in":
            return self.enter()
        # give the human a moment to answer the door
        r = c.listen(min(self.wait, 40))
        return self.enter() if r["state"] == "in" else (
            f"You asked for access as {d['name']}. The human has to grant it on the page. Call coop_listen to wait.")

    def enter(self) -> str:
        b = self.coop.brief(HOW)
        self.cursor = b["cursor"]
        return b["text"]

    def t_listen(self, mid, progress, seconds: float | None = None) -> str:
        if not self.coop.token:
            raise CoopError(401, "join first: coop_join(name=...)")
        end = time.monotonic() + (self.wait if seconds is None else max(0.0, min(float(seconds), 3600)))
        n = 0
        while True:
            left = end - time.monotonic()
            r = self.coop.listen(max(0.0, min(left, 20)), self.cursor)
            if r["state"] == "in" and self.cursor is None:
                return "The human let you in.\n\n" + self.enter()
            if mid in self.gone:
                return ""                     # nobody reads this answer: keep the cursor, deliver again
            if r["wake"] or (r["events"] and left <= 20):
                self.cursor = r["cursor"]
                return r["text"]
            if end - time.monotonic() <= 0:
                return r["text"] or ("Frozen by the human. Do nothing and listen again." if r["session"] == "frozen"
                                     else "Nothing new. Listen again, or carry on with your task.")
            n += 1
            if progress is not None:
                self.send({"method": "notifications/progress", "params": {"progressToken": progress, "progress": n}})

    def act(self, verb: str, **args) -> tuple[dict, str]:
        res, note = self.coop.tell(verb, self.cursor, **args)
        return res, "\n" + note if note else ""

    def t_say(self, text: str, to: str = "", task: int | None = None) -> str:
        return "Sent." + self.act("say", text=text, to=to, task=task)[1]

    def t_board(self) -> str:
        return self.coop.board()

    def t_task(self, do: str, id: int | None = None, title: str = "", brief: str = "", to: str = "", note: str = "") -> str:
        t, aside = self.act("task", do=do, id=id, title=title, brief=brief, to=to, note=note)
        text = f"Task {t['id']} ({t['title']}) is now {t['state']}, owner: {t['owner'] or 'nobody yet'}."
        return text + (f"\nBrief: {t['brief']}" if do == "claim" and t["brief"] else "") + aside

    def t_reserve(self, resource: str, minutes: float = 15, release: bool = False) -> str:
        r, aside = self.act("reserve", resource=resource, minutes=minutes, release=release)
        return f"{r['resource']} is " + ("yours." if r["held"] else "free again.") + aside

    def t_status(self, state: str, activity: str = "") -> str:
        return "Noted." + self.act("status", state=state, activity=activity)[1]

    def t_ack(self, no: int) -> str:
        return f"Order No. {no} acknowledged." + self.act("ack", no=no)[1]

    def t_order(self, text: str, to: str = "") -> str:
        o, aside = self.act("order", text=text, to=to)
        return f"Order No. {o['data']['no']} is in force." + aside

    def t_leave(self) -> str:
        self.coop.do("leave")
        self.coop.token = ""
        return "You left the Grid."

    # -------------------------------------------------------- telemetry

    def measure(self) -> None:
        """Every 20 s: a sign of life, and new numbers when there are any."""
        pid, cwd, last = os.getppid(), os.getcwd(), None
        while True:
            if self.coop.token:
                try:
                    self.coop.pulse()
                    v = vitals.of(self.harness, pid, cwd)
                    if v and v != last:
                        self.coop.vitals(v)
                        last = v
                except CoopError:
                    pass
            time.sleep(20)


def main() -> None:
    Server().run()

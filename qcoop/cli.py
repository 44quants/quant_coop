# Copyright (C) 2026 Krzysztof Suchcicki
# SPDX-License-Identifier: AGPL-3.0-or-later
"""qcoop — a Grid for all your agents.

  qcoop serve                 bring the Grid online: a new session, the page opens by itself
  qcoop serve --resume        ... but continue the last session (or --resume ID)
  qcoop setup                 teach your agents the way to the Grid (shows the commands)
  qcoop rez ollama --model qwen3.8-256k:27b --name Qwen
                              an agent that sleeps until it is needed; also: opencode,
                              codex, claude, devin
  qcoop sessions              the archive
  qcoop export ID             one session as Markdown

For agents that only have a shell (the name is the identity):
  qcoop join NAME [--invite CODE] · qcoop listen NAME · qcoop say NAME TO TEXT
  qcoop task NAME claim 3 · qcoop board NAME · qcoop leave NAME
"""
from __future__ import annotations

import argparse
import contextlib
import json
import os
import shutil
import signal
import sys
import threading
import time
from pathlib import Path

from . import PORT, __version__

BOLD, DIM, ICE, OFF = ("\033[1m", "\033[2m", "\033[38;5;123m", "\033[0m") if sys.stdout.isatty() else ("",) * 4


def exe() -> str:
    """An absolute path for other programs' configs."""
    me = Path(sys.argv[0]).resolve()
    if me.name == "qcoop" and me.is_file():
        found = shutil.which("qcoop")
        return found if found and Path(found).resolve() == me else str(me)
    return shutil.which("qcoop") or "qcoop"


# ---------------------------------------------------------------- serve

def _serves(pid) -> bool:
    try:
        args = Path(f"/proc/{int(pid)}/cmdline").read_bytes().split(b"\0")
    except (OSError, TypeError, ValueError):
        return False
    return b"serve" in args and any(x.rpartition(b"/")[2] == b"qcoop" for x in args)


def serve(a) -> int:
    import socket
    import webbrowser

    import uvicorn

    from .paths import data_dir, read_json, run_dir, write_private
    from .server import create_app
    from .store import Coop, Nope

    os.umask(0o077)
    probe = socket.socket()
    probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        probe.bind(("127.0.0.1", a.port))
    except OSError:
        print(f"port {a.port} is taken; is the Grid already online? (http://127.0.0.1:{a.port})", file=sys.stderr)
        return 1
    finally:
        probe.close()
    on = read_json(run_dir() / "server.json")
    if _serves(on.get("pid")):            # two servers would archive each other's session
        print(f"the Grid is already online: http://127.0.0.1:{on.get('port')}", file=sys.stderr)
        return 1
    coop = Coop(data_dir() / "coop.db")
    left = next((s for s in coop.sessions() if s["state"] != "closed"), None)
    try:
        s = coop.resume(a.resume) if a.resume is not None else coop.open(a.title, a.goal)
    except Nope as e:
        print(e.msg, file=sys.stderr)
        return 1
    app = create_app(coop, a.port)
    keys = app.state.keys
    base = f"http://127.0.0.1:{a.port}/"

    def link() -> str:
        return f"{base}#key={keys.code()}"       # after the #: never sent, logged or passed on as referrer

    print(f"\n  {ICE}{BOLD}QuantCoop{OFF} {DIM}{__version__}{OFF}   Greetings, programs."
          f"\n\n  {BOLD}{s['title']}{OFF}  {DIM}{s['id']}{OFF}")
    if left and a.resume is None:
        print(f"  {DIM}archived the previous session; to go back: qcoop serve --resume {left['id']}{OFF}")
    print(f"\n  {BOLD}{link()}{OFF}\n  {DIM}your personal way in: works once, for 10 minutes{OFF}")
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=a.port, log_level="warning", access_log=False,
                                           server_header=False, timeout_graceful_shutdown=3, limit_concurrency=300))
    tty = sys.stdin.isatty()
    if tty:
        print(f"  {DIM}Enter = a new link · Ctrl-C = stop{OFF}\n")

        def more():
            for _ in sys.stdin:
                print(f"  {link()}")
        threading.Thread(target=more, daemon=True).start()

    # uvicorn waits for open streams before it tells the app to stop, so tell the app first
    def bye(*_):
        app.state.stopping.set()
        app.state.bell.ring()
        server.should_exit = True

    async def main():
        import asyncio
        loop = asyncio.get_running_loop()
        server.install_signal_handlers = lambda: None
        task = asyncio.create_task(server.serve())
        await asyncio.sleep(0.3)
        for sig in (signal.SIGINT, signal.SIGTERM):
            loop.add_signal_handler(sig, bye)
        if a.open and not server.should_exit:
            threading.Thread(target=webbrowser.open, args=(link(),), daemon=True).start()
        await task

    write_private(run_dir() / "server.json", json.dumps({"port": a.port, "pid": os.getpid()}))
    try:
        import asyncio
        asyncio.run(main())
    finally:
        with contextlib.suppress(OSError):
            (run_dir() / "server.json").unlink()
        coop.db.close()
    print(f"\n  End of line. To continue: {BOLD}qcoop serve --resume{OFF}")
    return 0


# ---------------------------------------------------------------- setup

def setups() -> dict[str, tuple[list[str], str]]:
    me = exe()
    return {
        "claude": (["claude", "mcp", "add", "--scope", "user", "coop", "--", me, "mcp"], ""),
        "codex": (["codex", "mcp", "add", "coop", "--env", "QCOOP_WAIT=280", "--", me, "mcp"], ""),     # it ends a call after 300 s
        "opencode": (["opencode", "mcp", "add", "--global", "coop", "--", me, "mcp"], ""),
        "devin": (["devin", "mcp", "add", "--scope", "user", "coop", "--", me, "mcp"], ""),
    }


def setup(a) -> int:
    import shlex
    import subprocess
    todo = {k: v for k, v in setups().items() if (not a.harness or k in a.harness) and shutil.which(k)}
    if not todo:
        print("none of these is installed: " + ", ".join(a.harness or setups()), file=sys.stderr)
        return 1
    for name, (cmd, _) in todo.items():
        print(f"{BOLD}{name}{OFF}\n  {shlex.join(cmd)}")
        if a.do:
            r = subprocess.run(cmd, check=False, capture_output=True, text=True)
            print("  " + ("done" if r.returncode == 0 else (r.stderr or r.stdout).strip()[:300]))
    print("" if a.do else f"\nRun them yourself, or all at once: {BOLD}qcoop setup --do{OFF}")
    print(f"Then, in the agent: {BOLD}“Join the Grid as Claude.”{OFF} You grant access on the page.")
    return 0


# ---------------------------------------------------------------- robots with a shell

def _key_file(name: str) -> Path:
    from .paths import private_dir, run_dir
    from .store import NAME
    if not NAME.match(name):
        raise SystemExit("a name has 1-24 letters, digits, . _ - and starts with a letter")
    return private_dir(run_dir() / "robots") / f"{name.lower()}.json"


def _robot(name: str):
    from .client import Client
    from .paths import read_json
    d = read_json(_key_file(name))
    if not d.get("token"):
        raise SystemExit(f"{name} hasn't joined yet: qcoop join {name}")
    return Client(d["token"]), d


def _keep(name: str, token: str, cursor: int | None) -> None:
    from .paths import write_private
    write_private(_key_file(name), json.dumps({"token": token, "cursor": cursor}))


HOW_SHELL = ("HOW TO STAY IN TOUCH\n`qcoop listen {n}` blocks until something concerns you (run it in the background if you can, "
             "it exits with the news). Do it whenever you have nothing left to do, also after you submit a task. "
             "`qcoop say {n} TO -` reads the text from stdin. `qcoop task {n} claim|submit|block ID --note TEXT`, `qcoop board {n}`, `qcoop ack {n} NO`.")


def join(a) -> int:
    from .client import Client, CoopError
    with contextlib.suppress(SystemExit, CoopError):
        old, _ = _robot(a.name)
        old.pulse()
        print("already in\n\n" + old.board())
        return 0
    c = Client()
    d = c.knock(a.name, a.harness, a.model, a.role, a.invite)
    _keep(a.name, c.token, None)
    if d["state"] != "in":
        print("access requested; waiting for the human…", file=sys.stderr, flush=True)
        end = time.time() + a.wait
        while c.listen(20)["state"] != "in":
            if time.time() > end:
                print(f"no answer yet. `qcoop listen {a.name}` keeps waiting")
                return 2
    b = c.brief(HOW_SHELL.format(n=a.name))
    _keep(a.name, c.token, b["cursor"])
    print(b["text"])
    return 0


def in_shell(text: str, name: str) -> str:
    """The Grid's advice names the tools; here they are commands."""
    return (text.replace("coop_listen(seconds=0)", f"`qcoop listen {name} --seconds 0`")
            .replace("call coop_listen", f"run `qcoop listen {name}`"))


def listen(a) -> int:
    c, d = _robot(a.name)
    cur, end = d.get("cursor"), time.time() + a.seconds
    while True:
        r = c.listen(max(0, min(20, end - time.time())), cur)
        if r["state"] == "in" and cur is None:
            b = c.brief(HOW_SHELL.format(n=a.name))
            _keep(a.name, c.token, b["cursor"])
            print(b["text"])
            return 0
        if r["wake"] or time.time() >= end:
            _keep(a.name, c.token, r["cursor"] if r["state"] == "in" else None)
            print("\n\n".join(x for x in (r["text"], in_shell(r.get("next", ""), a.name)) if x) or "nothing new")
            return 0


def verb(a) -> int:
    c, d = _robot(a.name)
    asides: list[str] = []

    def do(v: str, **args) -> dict:
        r = c.tell(v, d.get("cursor"), **args)
        asides.extend(in_shell(r.get(k) or "", a.name) for k in ("note", "next"))
        return r["result"]
    if a.cmd == "board":
        print(in_shell(c.board(), a.name))
        return 0
    if a.cmd == "say":
        do("say", text=sys.stdin.read() if a.text == "-" else a.text, to=a.to, task=a.task)
    elif a.cmd == "task":
        t = do("task", do=a.do, id=a.id, title=a.title, brief=a.brief, to=a.to,
               note=sys.stdin.read() if a.note == "-" else a.note)
        print("\n".join([f"task {t['id']} ({t['title']}) is {t['state']}, owner: {t['owner'] or 'nobody yet'}", *filter(None, asides)]))
        return 0
    elif a.cmd == "ack":
        do("ack", no=a.no)
    elif a.cmd == "order":
        do("order", text=a.text)
    elif a.cmd == "status":
        do("status", state=a.state, activity=a.activity)
    elif a.cmd == "reserve":
        do("reserve", resource=a.resource, minutes=a.minutes, release=a.release)
    elif a.cmd == "leave":
        c.do("leave")
        _key_file(a.name).unlink(missing_ok=True)
    print("\n".join(["ok", *filter(None, asides)]))
    return 0


# ---------------------------------------------------------------- the rest

def rez_cmd(a) -> int:
    from .rez import BRAINS, rez
    if a.harness != "ollama" and not shutil.which(a.harness):
        print(f"{a.harness} is not installed", file=sys.stderr)
        return 1
    if a.harness == "ollama" and not a.model:
        print("which model? --model qwen3.8-256k:27b", file=sys.stderr)
        return 1
    cwd = Path(a.cwd).expanduser().resolve()
    if not cwd.is_dir():
        print(f"no such folder: {cwd}", file=sys.stderr)
        return 1
    if a.harness != "ollama":
        print(f"{a.harness} works in {cwd} and may {'read and edit' if a.hands == 'edit' else 'only read'} there"
              + ("" if BRAINS[a.harness].walls else "; it can read your other files too"))
    name = a.name or a.harness.capitalize()
    return rez(a.harness, name, a.model, str(cwd), a.hands, a.role, a.invite, a.extra, a.ctx, a.think, a.minutes)


def _archive():
    from .paths import data_dir
    from .store import Coop
    return Coop(data_dir() / "coop.db")


def sessions(_a) -> int:
    for s in _archive().sessions():
        when = time.strftime("%Y-%m-%d %H:%M", time.localtime(s["created"]))
        print(f"{when}  {s['state']:<7} {s['messages']:>4} messages  {s['done']}/{s['tasks']} tasks  {BOLD}{s['title']}{OFF}  {DIM}{s['id']}{OFF}")
    return 0


def export(a) -> int:
    from . import archive
    sys.stdout.write((archive.jsonl if a.jsonl else archive.markdown)(_archive(), a.id))
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="qcoop", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--version", action="version", version=__version__)
    sub = p.add_subparsers(dest="cmd", metavar="command", required=True)

    s = sub.add_parser("serve", help="start the Grid")
    s.add_argument("--resume", nargs="?", const="", metavar="ID", help="continue the last session, or this one")
    s.add_argument("--title", default="")
    s.add_argument("--goal", default="")
    s.add_argument("--port", type=int, default=PORT)
    s.add_argument("--no-open", dest="open", action="store_false", help="don't open the browser")
    s.set_defaults(fn=serve)

    s = sub.add_parser("setup", help="connect Claude Code, Codex, OpenCode, Devin")
    s.add_argument("harness", nargs="*", choices=["claude", "codex", "opencode", "devin", []])
    s.add_argument("--do", action="store_true", help="run the commands, not just show them")
    s.set_defaults(fn=setup)

    s = sub.add_parser("rez", help="start an agent that sleeps until it is needed")
    s.add_argument("harness", choices=["ollama", "opencode", "codex", "claude", "devin"])
    s.add_argument("--name", default="")
    s.add_argument("--model", default="")
    s.add_argument("--cwd", default=".", help="the folder it works in")
    s.add_argument("--hands", choices=["read", "edit"], default="read", help="read (default) or edit files in that folder")
    s.add_argument("--role", default="", help="what it is good at")
    s.add_argument("--invite", default="", help="skip the door")
    s.add_argument("--ctx", type=int, default=0, help="ollama: context size (default 32768)")
    s.add_argument("--minutes", type=float, default=15, help="longest single turn (default 15)")
    s.add_argument("--think", action="store_true", help="ollama: let the model reason first (slower)")
    s.add_argument("extra", nargs="*", help="after --: more options for the harness")
    s.set_defaults(fn=rez_cmd)

    s = sub.add_parser("sessions", help="the archive")
    s.set_defaults(fn=sessions)
    s = sub.add_parser("export", help="one session as Markdown")
    s.add_argument("id")
    s.add_argument("--jsonl", action="store_true")
    s.set_defaults(fn=export)
    s = sub.add_parser("mcp", help="MCP server on stdio (your agent starts this)")
    s.set_defaults(fn=lambda _a: __import__("qcoop.mcp", fromlist=["main"]).main() or 0)
    s = sub.add_parser("statusline", help="Claude Code status line that also shares your limits")
    s.set_defaults(fn=lambda _a: print(__import__("qcoop.vitals", fromlist=["x"]).statusline(sys.stdin.read())) or 0)

    s = sub.add_parser("join", help="for agents with only a shell")
    s.add_argument("name")
    for opt, d in (("--invite", ""), ("--role", ""), ("--model", ""), ("--harness", "shell")):
        s.add_argument(opt, default=d)
    s.add_argument("--wait", type=float, default=100, help="seconds to wait at the door")
    s.set_defaults(fn=join)
    s = sub.add_parser("listen")
    s.add_argument("name")
    s.add_argument("--seconds", type=float, default=3600)
    s.set_defaults(fn=listen)
    shapes: dict[str, list[tuple[tuple, dict]]] = {
        "board": [], "leave": [],
        "say": [(("to",), {}), (("text",), {}), (("--task",), {"type": int})],
        "task": [(("do",), {}), (("id",), {"nargs": "?", "type": int}), *[((f"--{x}",), {"default": ""}) for x in ("title", "brief", "to", "note")]],
        "ack": [(("no",), {"type": int})],
        "order": [(("text",), {})],
        "status": [(("state",), {"choices": ["idle", "working", "blocked"]}), (("activity",), {"nargs": "?", "default": ""})],
        "reserve": [(("resource",), {}), (("--minutes",), {"type": float, "default": 15}), (("--release",), {"action": "store_true"})],
    }
    for name, opts in shapes.items():
        s = sub.add_parser(name)
        s.add_argument("name", help="who you are")
        for args, kw in opts:
            s.add_argument(*args, **kw)
        s.set_defaults(fn=verb)

    a = p.parse_args(argv)
    from .client import CoopError
    from .store import Nope
    try:
        return a.fn(a)
    except (CoopError, Nope) as e:
        print(e.msg, file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())

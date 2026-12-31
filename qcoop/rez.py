# Copyright (C) 2026 Krzysztof Suchcicki
# SPDX-License-Identifier: AGPL-3.0-or-later
"""`qcoop rez`: a robot that costs nothing while it waits.

The runner listens; the agent runs only when something concerns it. That is what
makes a crew affordable: an agent that polls pays for its whole context every
minute, a rezzed one pays per answer. The runner also measures every answer.

The human starts it, in a terminal, in a folder of their choice. Agents can only
read there unless `--hands edit` is given, and there is no way to turn a
harness's own safety off from here.
"""
from __future__ import annotations

import contextlib
import http.client
import json
import os
import signal
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

from . import slash, vitals
from .client import Client, CoopError
from .store import HUMAN, MODERATOR, clean

HARNESSES = ("ollama", "opencode", "codex", "claude", "devin")
READ_TOOLS = {"*": "deny", "read": "allow", "glob": "allow", "grep": "allow", "list": "allow"}
EDIT_TOOLS = {**READ_TOOLS, "edit": "allow", "write": "allow", "patch": "allow", "webfetch": "deny", "external_directory": "deny"}


class Stopped(Exception):
    """The human froze or closed the Grid in the middle of a turn."""


class Brain:
    """One harness. `think(prompt)` returns the answer and what it measured."""

    walls = True                     # does the harness refuse to *read* outside the folder? (tried out, not assumed)

    def __init__(self, model: str, cwd: str, hands: str, extra: list[str]):
        self.model, self.cwd, self.hands, self.extra = model, cwd, hands, extra
        self.session = ""
        self.patience = 15 * 60          # seconds for one turn
        self.child: subprocess.Popen | None = None
        self.stop = threading.Event()

    def reach(self) -> str:
        """Told to the agent up front: one that tries what it can't do wastes the turn, or hangs."""
        return (f"YOUR HANDS\nYou work in {self.cwd}. You can read files there" + (
            " and edit them" if self.hands == "edit" else ", but not write any") + (
            ". You can't run commands: don't try, and say what you couldn't check. Hand in results as text; "
            "your answer is the only way you talk to the Grid, there are no tools for it."))

    def think(self, prompt: str) -> tuple[str, dict]:
        raise NotImplementedError

    def halt(self) -> None:
        self.stop.set()
        c = self.child
        if c and c.poll() is None:
            with contextlib.suppress(ProcessLookupError, PermissionError):
                os.killpg(c.pid, signal.SIGTERM)
            try:
                c.wait(4)
            except subprocess.TimeoutExpired:
                with contextlib.suppress(ProcessLookupError, PermissionError):
                    os.killpg(c.pid, signal.SIGKILL)

    def sh(self, cmd: list[str], prompt: str, env: dict | None = None) -> str:
        """Run the harness in its own process group, prompt on stdin (never in argv, `ps` shows that)."""
        self.stop.clear()
        with tempfile.TemporaryFile("w+", encoding="utf-8", errors="replace") as err:
            self.child = c = subprocess.Popen(cmd, cwd=self.cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=err,
                                              text=True, encoding="utf-8", errors="replace", start_new_session=True,
                                              env={**os.environ, "QCOOP_REZZED": "1", **(env or {})})
            try:
                out, _ = c.communicate(prompt, timeout=self.patience)
            except subprocess.TimeoutExpired:
                self.halt()
                raise RuntimeError(f"no answer within {self.patience / 60:g} minutes") from None
            except BaseException:               # Ctrl-C included: never leave an agent running on its own
                self.halt()
                raise
            finally:
                self.child = None
            if self.stop.is_set():
                raise Stopped
            if c.returncode and not out.strip():
                err.seek(0)
                raise RuntimeError(clean(err.read()[-600:], 600) or f"{cmd[0]} ended with code {c.returncode}")
        return out

    @staticmethod
    def rows(out: str) -> list[dict]:
        rows = []
        for line in out.splitlines():
            with contextlib.suppress(ValueError):
                d = json.loads(line)
                if isinstance(d, dict):
                    rows.append(d)
        return rows


class Ollama(Brain):
    """A local model with no tools at all: it can think and talk, nothing else."""

    ctx = 32768
    fixed = False                # did the human choose the context?
    reason = False

    def __init__(self, *a):
        super().__init__(*a)
        self.log: list[dict] = []
        self.con: http.client.HTTPConnection | None = None

    def reach(self) -> str:
        return ("YOUR HANDS\nYou have none: no files, no commands, no web. You think and write. If something you need isn't "
                "in the messages, ask for it. Never claim that you ran or tested anything.")

    def halt(self) -> None:
        self.stop.set()

    def adopt(self) -> None:
        """Ollama reloads a model whenever the context size differs. If another program has it
        loaded, use it as it is; two robots on one model would otherwise evict each other all night."""
        con = http.client.HTTPConnection("127.0.0.1", 11434, timeout=5)
        try:
            con.request("GET", "/api/ps")
            for m in json.loads(con.getresponse().read()).get("models") or []:
                if self.model in (m.get("name"), m.get("model")) and m.get("context_length"):
                    self.ctx = int(m["context_length"])
        except (OSError, ValueError, http.client.HTTPException):
            pass
        finally:
            con.close()

    def think(self, prompt: str) -> tuple[str, dict]:
        self.stop.clear()
        if not self.fixed:
            self.adopt()
        self.log.append({"role": "user", "content": prompt})
        while len(self.log) > 3 and sum(len(m["content"]) for m in self.log) > min(self.ctx, 65536) * 2.5:
            del self.log[1:3]                  # keep the briefing, forget the oldest exchange
        body = {"model": self.model, "messages": self.log, "stream": True, "options": {"num_ctx": self.ctx}, "think": self.reason}
        con = http.client.HTTPConnection("127.0.0.1", 11434, timeout=600)
        text, last = [], {}
        try:
            for attempt in (1, 2):
                con.request("POST", "/api/chat", json.dumps(body).encode(), {"Content-Type": "application/json"})
                r = con.getresponse()
                if r.status == 200:
                    break
                msg = r.read(500).decode("utf-8", "replace")
                if attempt == 1 and "think" in msg:    # a model that can't reason refuses the switch
                    body.pop("think", None)
                    continue
                raise RuntimeError(f"ollama: {clean(msg, 300)}")
            for line in r:
                if self.stop.is_set():
                    raise Stopped
                d = json.loads(line)
                text.append((d.get("message") or {}).get("content") or "")
                if d.get("done"):
                    last = d
        except OSError as e:
            raise RuntimeError("ollama doesn't answer on 127.0.0.1:11434") from e
        finally:
            con.close()
            if not last:
                self.log.pop()
        answer = "".join(text).split("</think>")[-1].strip()
        self.log.append({"role": "assistant", "content": answer})
        n, ns = last.get("eval_count") or 0, last.get("eval_duration") or 0
        return answer, {"model": self.model, "tok_s": round(n / ns * 1e9, 1) if ns else None, "tokens_out": n,
                        "tokens_in": last.get("prompt_eval_count"), "ctx_used": (last.get("prompt_eval_count") or 0) + n,
                        "ctx_max": self.ctx, "free": True}


class Claude(Brain):
    def think(self, prompt: str) -> tuple[str, dict]:
        cmd = ["claude", "-p", "--output-format", "stream-json", "--verbose", "--strict-mcp-config"]
        cmd += ["--tools", "Read,Grep,Glob" + (",Edit,Write" if self.hands == "edit" else "")]
        if self.hands == "edit":
            cmd += ["--permission-mode", "acceptEdits"]
        if self.model:
            cmd += ["--model", self.model]
        if self.session:
            cmd += ["--resume", self.session]
        text, v = "", {}
        for d in self.rows(self.sh(cmd + self.extra, prompt)):
            if d.get("type") == "rate_limit_event":
                lims = vitals.claude_windows((d.get("rate_limit_info") or {}).get("unifiedWindows") or {})
                if lims:
                    v["limits"] = lims
            elif d.get("type") == "assistant" and not d.get("parent_tool_use_id"):
                u = (d.get("message") or {}).get("usage") or {}
                v["ctx_used"] = sum(u.get(k) or 0 for k in ("input_tokens", "cache_read_input_tokens",
                                                            "cache_creation_input_tokens", "output_tokens"))
            elif d.get("type") == "result":
                self.session, text = d.get("session_id") or self.session, d.get("result") or ""
                if d.get("is_error"):
                    raise RuntimeError(clean(text or d.get("subtype"), 300))
                name, m = max((d.get("modelUsage") or {"": {}}).items(), key=lambda x: x[1].get("outputTokens") or 0)
                n, ms = m.get("outputTokens") or 0, d.get("duration_api_ms") or 0
                v.update(model=name or None, ctx_max=m.get("contextWindow"), tokens_out=n, tokens_in=sum(
                    m.get(k) or 0 for k in ("inputTokens", "cacheReadInputTokens", "cacheCreationInputTokens")),
                    tok_s=round(n / ms * 1000, 1) if ms and n > 20 else None, cost=d.get("total_cost_usd"))
        if v.get("limits"):
            vitals.save_claude_limits(v["limits"], v.get("ctx_max"))
        return text, v


class Codex(Brain):
    walls = False

    def reach(self) -> str:
        if self.hands == "edit":
            return f"YOUR HANDS\nYou work in {self.cwd}: read, write and run commands there, inside a sandbox without network."
        return (f"YOUR HANDS\nYou work in {self.cwd} in a read-only sandbox: read files and run commands that change "
                "nothing. Hand in results as text.")

    def think(self, prompt: str) -> tuple[str, dict]:
        box = "workspace-write" if self.hands == "edit" else "read-only"
        cmd = ["codex", "exec"] + (["resume", self.session] if self.session else [])
        cmd += ["--json", "--skip-git-repo-check", "-c", f'sandbox_mode="{box}"', "-c", 'approval_policy="never"']
        if self.model:
            cmd += ["--model", self.model]
        # its sandbox opens all of /tmp by default; give it a corner of its own instead
        cmd += ["-c", "sandbox_workspace_write.exclude_slash_tmp=true"]
        with tempfile.TemporaryDirectory(prefix="qcoop-") as tmp:
            out = self.sh([*cmd, *self.extra, "-"], prompt, {"TMPDIR": tmp})
        text = ""
        for d in self.rows(out):
            item = d.get("item") or {}
            if d.get("type") == "thread.started":
                self.session = d.get("thread_id") or ""
            elif d.get("type") == "item.completed" and item.get("type") == "agent_message":
                text = item.get("text") or text
            elif d.get("type") in ("turn.failed", "error"):
                raise RuntimeError(clean(json.dumps(d.get("error") or d.get("message")), 300))
        v = None
        with contextlib.suppress(OSError, ValueError, KeyError, TypeError):
            v = vitals.codex_thread(self.session)
        return text, v or {}


class OpenCode(Brain):
    def think(self, prompt: str) -> tuple[str, dict]:
        cmd = ["opencode", "run", "--standalone", "--format", "json", "--title", "coop"]
        if self.model:
            cmd += ["--model", self.model]
        if self.session:
            cmd += ["--session", self.session]
        rules = EDIT_TOOLS if self.hands == "edit" else READ_TOOLS
        t0 = time.time()
        rows = self.rows(self.sh(cmd + self.extra, prompt, {"OPENCODE_CONFIG_CONTENT": json.dumps({"permission": rules})}))
        text, n, tin, ctx, cost, busy, start = [], 0, 0, 0, 0.0, 0.0, 0.0
        for d in rows:
            self.session = d.get("sessionID") or self.session
            p, ts = d.get("part") or {}, (d.get("timestamp") or 0) / 1000
            if d.get("type") == "step_start":
                start, text = ts, []           # only the last step is the answer
            elif d.get("type") == "text":
                text.append(p.get("text") or "")
            elif d.get("type") == "step_finish":
                t = p.get("tokens") or {}
                c = t.get("cache") or {}
                out = (t.get("output") or 0) + (t.get("reasoning") or 0)
                inp = (t.get("input") or 0) + (c.get("read") or 0) + (c.get("write") or 0)
                n, tin, ctx, cost = n + out, tin + inp, inp + out, cost + (p.get("cost") or 0)
                busy += max(0.0, ts - start) if start else 0
            elif d.get("type") == "error":
                raise RuntimeError(clean(json.dumps(d.get("error")), 300))
        busy = busy if busy > 1 else time.time() - t0
        return "\n".join(text).strip(), {
            "model": self.model.split("/")[-1] or None, "tokens_out": n, "tokens_in": tin, "ctx_used": ctx,
            "tok_s": round(n / busy, 1) if n > 20 else None, "cost": cost or None,
            "free": True if self.model.startswith(("ollama/", "deepseek-local/")) else None}


class Devin(Brain):
    walls = False

    def think(self, prompt: str) -> tuple[str, dict]:
        with tempfile.TemporaryDirectory(prefix="qcoop-") as tmp:
            ask, log = Path(tmp) / "prompt.md", Path(tmp) / "run.json"
            ask.write_text(prompt, encoding="utf-8")
            mode = "accept-edits" if self.hands == "edit" else "normal"
            cmd = ["devin", "-p", "--prompt-file", str(ask), "--export", str(log), "--permission-mode", mode,
                   "--respect-workspace-trust", "false"]
            if self.model:
                cmd += ["--model", self.model]
            if self.session:
                cmd += ["--resume", self.session]
            t0 = time.time()
            out = self.sh(cmd + self.extra, "")
            took, d = time.time() - t0, {}
            with contextlib.suppress(OSError, ValueError):
                d = json.loads(log.read_text(encoding="utf-8"))
        self.session = d.get("session_id") or self.session
        steps = [s for s in d.get("steps") or [] if s.get("source") == "agent"]
        text = (steps[-1].get("message") if steps else "") or out.replace("Conversation exported:", "\n").split("\n\n")[0]
        m, n = (steps[-1].get("metrics") or {}) if steps else {}, 0
        n = m.get("completion_tokens") or 0
        fin = d.get("final_metrics") or {}
        return text.strip(), {"model": (d.get("agent") or {}).get("model_name"), "tokens_out": fin.get("total_completion_tokens"),
                              "tokens_in": fin.get("total_prompt_tokens"), "ctx_used": (m.get("prompt_tokens") or 0) + n or None,
                              "tok_s": round(n / took, 1) if n > 40 else None}


BRAINS = {"ollama": Ollama, "claude": Claude, "codex": Codex, "opencode": OpenCode, "devin": Devin}


class Runner:
    def __init__(self, brain: Brain, harness: str, name: str, role: str = "", invite: str = "", say=print):
        self.brain, self.harness, self.name, self.role, self.invite, self.say = brain, harness, name, role, invite, say
        self.coop = Client()
        self.total = {"tokens_in": 0, "tokens_out": 0, "cost": 0.0}
        self.rank = 1
        self.trouble = ""

    def run(self) -> None:
        for left in range(8, -1, -1):
            try:
                d = self.coop.knock(self.name, self.harness, self.brain.model, self.role, self.invite)
                break
            except CoopError as e:           # maybe that is me, a moment ago
                if e.status != 409 or not left:
                    raise
                self.say(f"{e.msg}. Waiting in case it is gone…")
                time.sleep(5)
        self.name = d["name"]
        self.coop.vitals({"model": self.brain.model or None, "source": "measured",
                          "free": True if self.harness == "ollama" else None})
        if d["state"] != "in":
            self.say(f"{self.name} requests access; grant it on the page")
            while self.coop.listen(60)["state"] != "in":
                pass
        self.say(f"{self.name} is on the Grid, asleep until somebody needs it (Ctrl-C to stop)")
        fresh, cursor, owed = True, None, ""
        while True:
            try:
                r = self.coop.listen(120, cursor)
            except CoopError as e:
                if e.status != 0:
                    raise
                time.sleep(5)                   # the server is being restarted; our key survives a resume
                continue
            if r["session"] == "closed":
                self.say("end of line: the session is closed")
                return
            if not r["wake"] or r["session"] == "frozen":
                if r["session"] == "frozen":
                    time.sleep(1)
                continue
            # people and moderators write several things in a row: gather them into one turn
            for _ in range(4):
                time.sleep(1.2)
                more = self.coop.listen(0, None)
                if more["cursor"] == r["cursor"]:
                    break
                r = more
            cursor = r["cursor"]
            evs = [e for e in r["events"] if e["kind"] not in ("freeze", "thaw")]
            prompt = news = "\n".join(x for x in (owed, r["text"]) if x)
            rank = self.coop.pulse()["rank"]
            if fresh or rank != self.rank:      # first words, or a new job: read the situation again
                self.rank = rank
                b = self.coop.brief("")
                how = slash.HOW + (slash.HOW_MOD if rank == MODERATOR else "")
                prompt = f"{b['text'].strip()}\n\n{self.brain.reach()}\n\n{how}\n\nNEWS\n{prompt}"
            else:
                prompt = f"NEWS\n{prompt}"
            if rank == MODERATOR and not fresh:
                prompt += "\n\nTHE BOARD NOW\n" + self.coop.board()
            if any(e["kind"] == "say" and e["rank"] == HUMAN and self.name in e["to"] for e in evs):
                prompt += "\n\nThe human wrote to you and waits for your answer. /quiet is no answer."      # half of them were quiet
            if self.turn(prompt, self.reply_to(evs)):
                fresh, owed = False, ""
            else:
                owed = news[-12_000:]           # not answered: it comes back with the next wake-up

    @staticmethod
    def reply_to(evs: list[dict]) -> str:
        """Loose text goes to whoever wrote last; the human first."""
        for e in sorted(evs, key=lambda e: (e["rank"], e["seq"]), reverse=True):
            if e["kind"] in ("say", "order", "task", "goal"):
                return e["who"]
        return "moderator"

    def turn(self, prompt: str, reply_to: str, retry: bool = True) -> bool:
        self.quiet("status", state="working", activity="thinking")
        done = threading.Event()
        threading.Thread(target=self.guard, args=(done,), daemon=True).start()
        try:
            text, v = self.brain.think(prompt)
        except Stopped:
            self.say("stopped by the human")
            return False
        except (RuntimeError, OSError) as e:
            self.say(f"error: {e}")
            self.quiet("status", state="blocked", activity=clean(str(e), 120, True))
            if str(e) != self.trouble:          # once is enough
                self.quiet("say", text=f"I couldn't answer: {clean(str(e), 300)}", to="human")
            self.trouble = str(e)
            return False
        finally:
            done.set()
        self.trouble = ""
        self.report(v)
        refused = []
        for verb, args in slash.parse(text, reply_to):
            try:
                self.coop.do(verb, **args)
                self.say(f"/{verb} {args.get('do', '')} {args.get('to', '')} {args.get('id', '') or ''}".rstrip())
            except CoopError as e:
                self.say(f"refused: {e.msg}")
                refused.append(f"{verb} {json.dumps({k: str(x)[:80] for k, x in args.items() if x})}: {e.msg}")
        if refused and retry:
            self.turn("The Grid refused this, so nobody has read it:\n" + "\n".join(refused) +
                      "\nCorrect only that. If it was an answer to somebody, write it without a command.", reply_to, False)
        self.quiet("status", state="idle", activity="")
        return True

    def guard(self, done: threading.Event) -> None:
        """While the agent works: say we live, and pull the plug when the human says stop."""
        while not done.wait(2):
            try:
                p = self.coop.pulse()
            except CoopError as e:
                if e.status == 0:
                    continue                    # server restarting: let the agent finish
                p = {"session": "closed"}
            if p["session"] != "open":
                self.brain.halt()
                return

    def report(self, v: dict) -> None:
        for k in self.total:
            self.total[k] += v.get(k) or 0
        own = self.harness in ("codex", "devin")          # these count the whole session themselves
        v = {**v, **({} if own else {"tokens_in": self.total["tokens_in"], "tokens_out": self.total["tokens_out"],
                                     "cost": round(self.total["cost"], 4) if self.total["cost"] else None})}
        with contextlib.suppress(CoopError):
            self.coop.vitals({k: x for k, x in v.items() if x is not None} | {"source": "measured"})

    def quiet(self, verb: str, **args) -> None:
        with contextlib.suppress(CoopError):
            self.coop.do(verb, **args)


def rez(harness: str, name: str, model: str, cwd: str, hands: str, role: str, invite: str, extra: list[str],
          ctx: int = 0, reason: bool = False, minutes: float = 15) -> int:
    brain = BRAINS[harness](model, cwd, hands, extra)
    brain.patience = max(1.0, minutes) * 60
    if isinstance(brain, Ollama):
        brain.ctx, brain.fixed, brain.reason = ctx or brain.ctx, bool(ctx), reason
    run = Runner(brain, harness, name, role, invite, say=lambda s: print(f"[{name}] {clean(s, 500, True)}", flush=True))

    def stop(*_):
        raise KeyboardInterrupt
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, stop)
    try:
        run.run()
    except KeyboardInterrupt:
        brain.halt()
        run.quiet("leave")
        print(f"\n[{name}] left the Grid")
    except CoopError as e:
        brain.halt()
        print(f"[{name}] {e.msg}", file=sys.stderr)
        return 1
    return 0

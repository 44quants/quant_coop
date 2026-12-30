# Copyright (C) 2026 Krzysztof Suchcicki
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Measured numbers about an agent, read from the files its own tool keeps.

A language model does not know its speed, its context or how much of the
subscription is left; ask it and it makes something up. The tools do know:

- Claude Code writes token counts into its transcript; the account's limits come
  from `qcoop statusline` (optional) or from a rezzed Claude.
- Codex writes tokens and both limits into its rollout file.
- OpenCode and Devin keep tokens per session in SQLite.

Read-only, and only numbers and model names leave this module: no prompts, no
paths, no credentials. Anything that can't be read is simply missing.
"""
from __future__ import annotations

import contextlib
import glob
import json
import os
import sqlite3
import statistics
import time
from datetime import datetime
from pathlib import Path

from .paths import read_json, run_dir, write_private

TAIL = 768 * 1024


def _tail(path: str | Path) -> list[dict]:
    with open(path, "rb") as fh:
        fh.seek(0, 2)
        size = fh.tell()
        fh.seek(max(0, size - TAIL))
        lines = fh.read().split(b"\n")
    if size > TAIL:
        lines = lines[1:]
    out = []
    for x in lines:
        with contextlib.suppress(ValueError):
            d = json.loads(x)
            if isinstance(d, dict):
                out.append(d)
    return out


def _ts(s: str) -> float:
    return datetime.fromisoformat(s).timestamp()


def _speed(samples: list[tuple[int, float]]) -> float | None:
    """Tokens per second of the last answers, waiting included. Tiny answers say nothing."""
    good = [n / dt for n, dt in samples[-12:] if n >= 60 and dt > 0.5]
    return round(statistics.median(good), 1) if good else None


def window(minutes: float) -> str:
    return {300: "5h", 10080: "week"}.get(int(minutes), f"{minutes / 60:.0f}h")


# ---------------------------------------------------------------- Claude Code

def claude(pid: int) -> dict | None:
    info = read_json(Path(f"~/.claude/sessions/{pid}.json").expanduser())
    sid = info.get("sessionId") or os.environ.get("CLAUDE_CODE_SESSION_ID", "")
    if not sid or not all(c.isalnum() or c == "-" for c in sid):
        return None
    files = glob.glob(os.path.expanduser(f"~/.claude/projects/*/{sid}.jsonl"))
    if not files:
        return None
    model, ctx, prev, reqs = "", 0, 0.0, {}
    for d in _tail(files[0]):
        if d.get("isSidechain") or "timestamp" not in d:
            continue
        ts = _ts(d["timestamp"])
        if d.get("type") == "user":
            prev = ts
        elif d.get("type") == "assistant":
            m = d.get("message") or {}
            u = m.get("usage") or {}
            if not u or str(m.get("model", "")).startswith("<"):
                continue
            model = m.get("model") or model
            ctx = sum(u.get(k) or 0 for k in ("input_tokens", "cache_read_input_tokens",
                                              "cache_creation_input_tokens", "output_tokens"))
            # one request arrives as several rows; the last one has the final count
            start = reqs.get(d.get("requestId"), (0, 0, prev))[2]
            reqs[d.get("requestId")] = (u.get("output_tokens") or 0, ts, start)
    out = {"model": model or None, "ctx_used": ctx or None,
           "tok_s": _speed([(n, end - start) for n, end, start in reqs.values() if start]),
           "source": "measured"}
    return {**out, **claude_limits()}


def _claude_file() -> Path:
    return run_dir() / "claude-limits.json"


def claude_limits(max_age: float = 6 * 3600) -> dict:
    d = read_json(_claude_file())
    if not d or time.time() - d.get("at", 0) > max_age:
        return {}
    # the numbers move while Claude works: old ones are not a measurement any more
    fresh = time.time() - d.get("at", 0) < 20 * 60
    return {k: d[k] for k in ("limits", "ctx_max") if d.get(k) and (fresh or k != "limits")}


def save_claude_limits(limits: list[dict], ctx_max: int | None = None) -> None:
    write_private(_claude_file(), json.dumps({"at": time.time(), "limits": limits, "ctx_max": ctx_max}))


def claude_windows(w: dict) -> list[dict]:
    """`unifiedWindows` of a rate_limit_event → our limits."""
    out = []
    for key, label in (("five_hour", "5h"), ("seven_day", "week")):
        x = w.get(key) or {}
        if isinstance(x.get("utilization"), (int, float)):
            out.append({"label": label, "used": round(x["utilization"] * 100, 1), "resets": x.get("resetsAt")})
    return out


# ---------------------------------------------------------------- Codex

def codex_rollout(pid: int) -> str | None:
    """The session file this very process has open."""
    found = []
    with contextlib.suppress(OSError):
        for fd in os.listdir(f"/proc/{pid}/fd"):
            with contextlib.suppress(OSError):
                p = os.readlink(f"/proc/{pid}/fd/{fd}")
                if os.path.basename(p).startswith("rollout-") and p.endswith(".jsonl"):
                    found.append(p)
    return max(found, key=os.path.getmtime) if found else None


def codex_file(path: str | None) -> dict | None:
    if not path:
        return None
    out: dict = {"source": "measured"}
    # The count comes after the answer, and since late 2026 also after the output of the tool that the answer
    # called. So: an answer starts at `prev`, ends with its last item (`end`), and `after` starts the next one.
    prev, end, after, samples, total = 0.0, 0.0, 0.0, [], None
    for d in _tail(path):
        p = d.get("payload") or {}
        ts = _ts(d["timestamp"]) if d.get("timestamp") else 0
        if d.get("type") == "turn_context" and p.get("model"):
            out["model"] = p["model"]
        if p.get("type") == "token_count":
            info, lim = p.get("info") or {}, p.get("rate_limits") or {}
            last = info.get("last_token_usage") or {}
            if last:
                if info.get("total_token_usage") != total:      # the same count again is not another answer
                    samples.append((last.get("output_tokens") or 0, (end or ts) - prev if prev else 0))
                total = info.get("total_token_usage")
                prev, end, after = after or prev, 0.0, 0.0
                out["ctx_used"] = last.get("total_tokens")
                out["ctx_max"] = info.get("model_context_window")
                tot = info.get("total_token_usage") or {}
                out["tokens_in"], out["tokens_out"] = tot.get("input_tokens"), tot.get("output_tokens")
            if lim:
                out["plan"] = lim.get("plan_type")
                # the row written when a limit is hit has none: keep the last ones, they say when it resets
                out["limits"] = [{"label": window(x["window_minutes"]), "used": x["used_percent"], "resets": x.get("resets_at")}
                                 for x in (lim.get("primary"), lim.get("secondary")) if x and x.get("window_minutes")
                                 ] or out.get("limits")
        elif p.get("type") in ("user_message", "function_call_output", "custom_tool_call_output", "task_started"):
            if p["type"] == "task_started":
                out["note"], end = "", 0.0
            if end:
                after = ts
            else:
                prev = ts
        elif p.get("type") in ("reasoning", "message", "function_call", "custom_tool_call") and p.get("role") in (None, "assistant"):
            end = ts
        elif p.get("type") == "task_complete":
            why = (p.get("error") or {}).get("codex_error_info")
            out["note"] = f"stopped: {str(why).replace('_', ' ')}"[:120] if why else ""
    out["tok_s"] = _speed(samples)
    return out


def codex_thread(thread: str) -> dict | None:
    """By thread id, for a rezzed Codex whose process has already ended."""
    if not thread or not all(c.isalnum() or c == "-" for c in thread):
        return None
    files = glob.glob(os.path.expanduser(f"~/.codex/sessions/*/*/*/rollout-*{thread}.jsonl"))
    return codex_file(files[0]) if files else None


# ---------------------------------------------------------------- Devin

def devin(pid: int) -> dict | None:
    """Its process holds a lock file named after the session; the answers carry their own metrics."""
    home, sid = os.path.expanduser("~/.local/share/devin/cli"), ""
    for fd in os.listdir(f"/proc/{pid}/fd"):
        with contextlib.suppress(OSError):
            p = os.readlink(f"/proc/{pid}/fd/{fd}")
            if os.path.dirname(p).endswith("/session_locks") and p.endswith(".lock"):
                sid = os.path.basename(p)[:-5]
    if not sid:
        return None
    # the file can be gigabytes: only the last rows of this session, by their index
    with contextlib.closing(sqlite3.connect(f"file:{home}/sessions.db?mode=ro", uri=True, timeout=0.3)) as c:
        model = c.execute("SELECT model FROM sessions WHERE id=?", (sid,)).fetchone()
        rows = c.execute("SELECT chat_message FROM message_nodes WHERE session_id=? ORDER BY node_id DESC LIMIT 40", (sid,)).fetchall()
    seen, samples, ctx = set(), [], None
    for (raw,) in rows:                       # newest first; one answer can be stored twice
        d = json.loads(raw)
        m = (d.get("metadata") or {}).get("metrics") or {}
        if d.get("role") != "assistant" or not m or d.get("message_id") in seen:
            continue
        seen.add(d.get("message_id"))
        n = m.get("output_tokens") or 0
        ctx = ctx or (m.get("context_input_tokens") or 0) + n or None
        samples.insert(0, (n, (m.get("total_time_ms") or 0) / 1000))
    return {"model": model[0] if model else None, "ctx_used": ctx, "tok_s": _speed(samples), "source": "measured"}


# ---------------------------------------------------------------- OpenCode

def opencode(cwd: str) -> dict | None:
    db = os.path.expanduser("~/.local/share/opencode/opencode.db")
    if not os.path.exists(db):
        return None
    with contextlib.closing(sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=0.3)) as c:
        r = c.execute("SELECT model, cost, tokens_input+tokens_cache_read, tokens_output FROM session_v2 WHERE directory=? "
                      "AND parent_id IS NULL ORDER BY time_updated DESC LIMIT 1", (cwd,)).fetchone()
    if not r:
        return None
    model = r[0] or ""
    with contextlib.suppress(ValueError, AttributeError):
        m = json.loads(model)
        model = m.get("id") or m.get("modelID") or ""
    out = {"model": str(model)[:60] or None, "tokens_in": r[2], "tokens_out": r[3], "source": "measured"}
    if r[1]:
        out["cost"] = round(r[1], 4)
    return out


def of(harness: str, pid: int, cwd: str) -> dict | None:
    """Best effort: a missing number is fine, a crash is not."""
    try:
        if harness == "claude":
            v = claude(pid)
        elif harness == "codex":
            v = codex_file(codex_rollout(pid))
        elif harness == "devin":
            v = devin(pid)
        elif harness == "opencode":
            v = opencode(cwd)
        else:
            return None
    except (OSError, ValueError, KeyError, TypeError, AttributeError, sqlite3.Error):
        return None
    return {k: x for k, x in v.items() if x is not None} if v else None


def statusline(raw: str) -> str:
    """For Claude Code's `statusLine`: remembers the account's limits and prints a line."""
    try:
        d = json.loads(raw)
    except ValueError:
        return "coop"
    lims = []
    for key, label in (("five_hour", "5h"), ("seven_day", "week")):
        x = (d.get("rate_limits") or {}).get(key) or {}
        if isinstance(x.get("used_percentage"), (int, float)):
            lims.append({"label": label, "used": x["used_percentage"], "resets": x.get("resets_at")})
    size = (d.get("context_window") or {}).get("context_window_size")
    if lims:
        save_claude_limits(lims, size)
    name = (d.get("model") or {}).get("display_name") or "Claude"
    return " · ".join([name, *(f"{x['label']} {100 - x['used']:.0f}% left" for x in lims)])

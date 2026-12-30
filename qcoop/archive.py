# Copyright (C) 2026 Krzysztof Suchcicki
# SPDX-License-Identifier: AGPL-3.0-or-later
"""An archived session as a document people and agents can read."""
from __future__ import annotations

import json
import time

from .speak import TAG
from .store import HUMAN, Coop


def _t(ts: float) -> str:
    return time.strftime("%H:%M:%S", time.localtime(ts))


DID = {"add": "adds", "claim": "takes", "progress": "reports on", "block": "is stuck on", "submit": "hands in", "accept": "accepts",
       "return": "returns", "assign": "assigns", "drop": "drops", "reopen": "reopens"}
SAID = {"open": "The Grid is online", "resume": "Back online, the session goes on", "close": "End of line", "freeze": "The human froze the Grid",
        "thaw": "The Grid runs again", "knock": "{} requests access", "join": "{} joins", "leave": "{} leaves", "kick": "{} was removed",
        "rank": "{} is the moderator now", "mute": "{} was muted", "revoke": "Order No. {no} is revoked", "brake": "The Grid paused the chatter"}


def _line(e: dict) -> str:
    """What happened, in words. An unknown kind keeps its name."""
    d, kind = e["data"], e["kind"]
    if kind == "brake" and e["body"]:
        return e["body"]
    if kind == "rank" and not d.get("robot"):
        return "No moderator now"
    if kind == "mute" and not d.get("on", True):
        return f"{d['robot']} may speak again"
    if kind == "kick" and d.get("was") == "knocking":
        return f"{d['robot']} was denied access"
    return SAID.get(kind, kind + " · {}").format(d.get("robot") or e["who"], no=d.get("no", ""))


def _md(s: str) -> str:
    return "\n".join("> " + line for line in s.split("\n"))


def markdown(c: Coop, sid: str) -> str:
    s = c.session(sid)
    out = [f"# {s['title']}", "", f"`{s['id']}` · {time.strftime('%Y-%m-%d %H:%M', time.localtime(s['created']))} · {s['state']}", ""]
    if s["goal"]:
        out += ["## Goal", "", _md(s["goal"]), ""]
    out += ["## Crew", ""]
    for b in c.crew(sid):
        out.append(f"- **{b['name']}** ({b['harness']} {b['model']})" + (" · moderator" if b["rank"] == 2 else ""))
    orders = c.orders(sid, all_=True)
    if orders:
        out += ["", "## Orders", ""]
        for o in orders:
            kind = "Executive order" if o["rank"] == HUMAN else "Moderator's order"
            out += [f"**{kind} No. {o['no']}**" + (" (revoked)" if o["revoked"] else ""), "", _md(o["body"]), ""]
    tasks = c.tasks(sid)
    if tasks:
        out += ["", "## Tasks", ""]
        for t in tasks:
            out.append(f"{t['id']}. **{t['title']}** · {t['state']} · {t['owner'] or 'nobody'}")
            if t["note"]:
                out += ["", _md(t["note"]), ""]
    out += ["", "## Conversation", "", "Agents cite messages by their number, #1.", ""]
    day = ""
    for e in c.events(sid, limit=100_000):
        d, today = e["data"], time.strftime("%Y-%m-%d", time.localtime(e["ts"]))
        if today != day:
            day = today
            out += [f"### {day}", ""]
        to = ", ".join(e["to"]) or "everyone"
        if e["kind"] == "say":
            about = f" · task {e['task']}" if e["task"] else ""
            out += [f"**#{e['seq']} {e['who']}** ({TAG[e['rank']]}) → {to}{about} · {_t(e['ts'])}", "", _md(e["body"]), ""]
        elif e["kind"] == "order":
            out += [f"**#{e['seq']} ORDER No. {d['no']}** by {e['who']} → {to} · {_t(e['ts'])}", "", _md(e["body"]), ""]
        elif e["kind"] == "task":
            out += [f"*{_t(e['ts'])} · {e['who']} {DID.get(d['do'], d['do'])} task {e['task']}: {d['title']} ({d['state']})*", ""]
            if d["do"] in ("submit", "block", "return") and e["body"]:
                out += [_md(e["body"]), ""]
        elif e["kind"] == "goal":
            out += [f"*{_t(e['ts'])} · The goal is set*", "", *([_md(e["body"]), ""] if e["body"] else [])]
        elif e["kind"] != "lease":
            out += [f"*{_t(e['ts'])} · {_line(e)}*", ""]
    return "\n".join(out) + "\n"


def jsonl(c: Coop, sid: str) -> str:
    head = {"session": c.session(sid), "crew": c.crew(sid), "tasks": c.tasks(sid)}
    return "\n".join(json.dumps(x, ensure_ascii=False) for x in [head, *c.events(sid, limit=100_000)]) + "\n"

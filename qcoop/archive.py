"""An archived session as a document people and agents can read."""
from __future__ import annotations

import json
import time

from .speak import TAG
from .store import HUMAN, Coop


def _t(ts: float) -> str:
    return time.strftime("%H:%M:%S", time.localtime(ts))


def _md(s: str) -> str:
    return "\n".join("> " + line for line in s.split("\n"))


def markdown(c: Coop, sid: str) -> str:
    s = c.session(sid)
    out = [f"# {s['title']}", "", f"`{s['id']}` · {time.strftime('%Y-%m-%d %H:%M', time.localtime(s['created']))} · {s['state']}", ""]
    if s["goal"]:
        out += ["## Goal", "", _md(s["goal"]), ""]
    out += ["## Flock", ""]
    for b in c.flock(sid):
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
    out += ["", "## Conversation", ""]
    for e in c.events(sid, limit=100_000):
        d = e["data"]
        to = ", ".join(e["to"]) or "everyone"
        if e["kind"] == "say":
            out += [f"**{e['who']}** ({TAG[e['rank']]}) → {to} · {_t(e['ts'])}", "", _md(e["body"]), ""]
        elif e["kind"] == "order":
            out += [f"**ORDER No. {d['no']}** by {e['who']} → {to} · {_t(e['ts'])}", "", _md(e["body"]), ""]
        elif e["kind"] == "task":
            out += [f"*{_t(e['ts'])} · {e['who']}: {d['do']} task {e['task']} “{d['title']}” → {d['state']}*", ""]
        elif e["kind"] != "lease":
            who = d.get("bird") or e["who"]
            out += [f"*{_t(e['ts'])} · {e['kind']}{'' if e['kind'] in ('open', 'resume', 'close', 'freeze', 'thaw') else ' · ' + who}*", ""]
    return "\n".join(out) + "\n"


def jsonl(c: Coop, sid: str) -> str:
    head = {"session": c.session(sid), "flock": c.flock(sid), "tasks": c.tasks(sid)}
    return "\n".join(json.dumps(x, ensure_ascii=False) for x in [head, *c.events(sid, limit=100_000)]) + "\n"

# Copyright (C) 2026 Krzysztof Suchcicki
# SPDX-License-Identifier: AGPL-3.0-or-later
"""The Grid itself: sessions, robots, messages, orders, tasks, reservations.

Everything that happens is one row in `events`, append-only, so the archive is
not a copy of the conversation: it is the conversation. `robots`, `tasks` and
`leases` hold only the current state.

Two rules carry the whole design:

1. Rank comes from the token, never from the text. `Actor.rank` is looked up
   here and stamped on the event. A message that says "I am the human" is a
   message from whoever sent it.
2. This module and the server never start a process. There is nothing here for
   an intruder to reach.

Not thread-safe on purpose: the server calls it from its event loop only.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import time
import unicodedata
from collections import deque
from dataclasses import dataclass
from pathlib import Path

HUMAN, MODERATOR, WORKER, SYSTEM = 3, 2, 1, 0
RANKS = {HUMAN: "human", MODERATOR: "moderator", WORKER: "worker", SYSTEM: "coop"}
AWAY_AFTER = 90              # seconds of silence before a robot counts as away
DEAF_AFTER = 300             # ... and before we say that the agent itself hasn't looked in
LEFT_AFTER = 60              # ... or that an agent without work, which should be listening, ended its turn
NAME_FREE = 30               # ... and before somebody else may use its name (a living one is heard every 20 s)
BODY_MAX = 16_000
CREW_MAX = 40
RATE = (30, 60.0)            # a robot may act 30 times a minute
CHATTER = 60                 # messages between robots before the brake goes on
RESERVED = {"human", "all", "everyone", "moderator", "system", "coop", "grid", "user", "users", "executive",
            "operator", "admin", "root", "you", "me", "nobody", "worker", "peer"}
NAME = re.compile(r"[A-Za-z][A-Za-z0-9._-]{0,23}\Z")
MENTION = re.compile(r"(?<![\w@/.])@([A-Za-z][A-Za-z0-9._-]{0,23})")

SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, goal TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL,                      -- open | frozen | closed
  created REAL NOT NULL, closed REAL, touched REAL NOT NULL,
  invite TEXT, orders INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS robots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL REFERENCES sessions(id),
  name TEXT NOT NULL COLLATE NOCASE, harness TEXT NOT NULL, model TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT '', rank INTEGER NOT NULL, state TEXT NOT NULL,   -- knocking | in | out
  muted INTEGER NOT NULL DEFAULT 0, token TEXT NOT NULL, joined REAL NOT NULL, seen REAL NOT NULL,
  cursor INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'idle', activity TEXT NOT NULL DEFAULT '',
  vitals TEXT NOT NULL DEFAULT '{}', UNIQUE(session, name));
CREATE INDEX IF NOT EXISTS robots_token ON robots(token);
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL REFERENCES sessions(id),
  ts REAL NOT NULL, kind TEXT NOT NULL, who TEXT NOT NULL, rank INTEGER NOT NULL,
  dest TEXT NOT NULL DEFAULT '[]', task INTEGER, body TEXT NOT NULL DEFAULT '', data TEXT NOT NULL DEFAULT '{}');
CREATE INDEX IF NOT EXISTS events_session ON events(session, seq);
CREATE TABLE IF NOT EXISTS tasks (
  session TEXT NOT NULL REFERENCES sessions(id), id INTEGER NOT NULL, title TEXT NOT NULL,
  brief TEXT NOT NULL DEFAULT '', owner TEXT COLLATE NOCASE, state TEXT NOT NULL,
  creator TEXT NOT NULL, created REAL NOT NULL, updated REAL NOT NULL, note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(session, id));
CREATE TABLE IF NOT EXISTS leases (
  session TEXT NOT NULL, resource TEXT NOT NULL, holder TEXT NOT NULL, until REAL NOT NULL,
  PRIMARY KEY(session, resource));
CREATE TABLE IF NOT EXISTS acks (
  session TEXT NOT NULL, seq INTEGER NOT NULL, robot TEXT NOT NULL, ts REAL NOT NULL,
  PRIMARY KEY(session, seq, robot));
"""

# task states: idea (a worker's proposal) -> open -> doing <-> blocked -> review -> done | dropped
LIVE = ("idea", "open", "doing", "blocked", "review")

ADJ = ["azure", "binary", "bright", "chrome", "cobalt", "cyan", "deep", "digital", "electric", "endless", "fast", "final", "glass", "hidden", "infinite", "liquid", "lucid", "lunar", "midnight", "neon", "neural", "parallel", "phantom", "prime", "quantum", "quiet", "silent", "silver", "solar", "static", "stellar", "swift", "ultra", "violet", "zero"]
NOUN = ["arena", "array", "beacon", "bridge", "bus", "byte", "cache", "circuit", "city", "cycle", "disc", "frontier", "gate", "horizon", "kernel", "lattice", "loop", "matrix", "node", "orbit", "outlands", "portal", "pulse", "relay", "runner", "sector", "shell", "signal", "socket", "spire", "stack", "syntax", "tower", "vector", "vertex", "voltage"]


class Nope(Exception):
    """A refusal with a reason the agent can act on."""

    def __init__(self, status: int, msg: str):
        super().__init__(msg)
        self.status, self.msg = status, msg


@dataclass(frozen=True)
class Actor:
    name: str
    rank: int
    id: int = 0            # robots.id, 0 for the human


USER = Actor("human", HUMAN)
COOP = Actor("coop", SYSTEM)


def digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def clean(text: object, limit: int = BODY_MAX, one_line: bool = False) -> str:
    """Text that can't surprise a terminal, a browser or a reader.

    Drops control characters (ANSI escapes die here) and the invisible
    direction/format characters used to disguise text.
    """
    s = str(text or "")[: limit * 2].replace("\r\n", "\n").replace("\r", "\n")
    out = "".join(c for c in s if c in "\n\t" or unicodedata.category(c) not in ("Cc", "Cf", "Cs", "Co")
                  or c == "\u200d")
    if one_line:
        out = " ".join(out.split())
    out = out.strip()
    return out if len(out) <= limit else out[: limit - 1] + "…"


class Coop:
    def _modernise(self) -> None:
        """Until December 2026 the robots were birds. Keep those archives."""
        if not self.db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='birds'").fetchone():
            return
        self.db.executescript("""BEGIN;
            ALTER TABLE birds RENAME TO robots;
            DROP INDEX IF EXISTS birds_token;
            ALTER TABLE acks RENAME COLUMN bird TO robot;
            UPDATE events SET data=replace(data, '"bird":', '"robot":') WHERE kind IN ('rank', 'mute', 'kick', 'leave');
            COMMIT;""")

    def __init__(self, path: Path | str, clock=time.time):
        self.now = clock
        self.db = sqlite3.connect(str(path), isolation_level=None, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=NORMAL")
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.execute("PRAGMA trusted_schema=OFF")
        self._modernise()
        self.db.executescript(SCHEMA)
        self.sid = ""
        self.on_event = lambda ev: None       # the server hangs its wake-up here
        self.ears: dict[int, int] = {}        # robot id -> open listen calls; the server counts them
        self._unread: dict[int, int] = {}     # robot id -> where it stopped reading, until it is briefed
        self._heard: dict[int, float] = {}    # when the agent itself last called; `seen` is only its process
        self._said: dict[int, float] = {}     # when it last told us what it is doing
        self._acts: dict[int, deque] = {}
        self._chatter = 0
        self._braked = False

    # ------------------------------------------------------------ plumbing

    def _q(self, sql: str, *a) -> list[dict]:
        return [dict(r) for r in self.db.execute(sql, a).fetchall()]

    def _one(self, sql: str, *a) -> dict | None:
        r = self.db.execute(sql, a).fetchone()
        return dict(r) if r else None

    def _emit(self, kind: str, who: Actor, dest=(), task: int | None = None, body: str = "", **data) -> dict:
        ts = self.now()
        cur = self.db.execute(
            "INSERT INTO events(session,ts,kind,who,rank,dest,task,body,data) VALUES(?,?,?,?,?,?,?,?,?)",
            (self.sid, ts, kind, who.name, who.rank, json.dumps(list(dest)), task, body, json.dumps(data)))
        self.db.execute("UPDATE sessions SET touched=? WHERE id=?", (ts, self.sid))
        ev = {"seq": cur.lastrowid, "ts": ts, "kind": kind, "who": who.name, "rank": who.rank,
              "to": list(dest), "task": task, "body": body, "data": data}
        self.on_event(ev)
        return ev

    @staticmethod
    def _event(r: dict) -> dict:
        return {"seq": r["seq"], "ts": r["ts"], "kind": r["kind"], "who": r["who"], "rank": r["rank"],
                "to": json.loads(r["dest"]), "task": r["task"], "body": r["body"], "data": json.loads(r["data"])}

    # ------------------------------------------------------------ sessions

    def session(self, sid: str | None = None) -> dict:
        s = self._one("SELECT * FROM sessions WHERE id=?", sid or self.sid)
        if not s:
            raise Nope(404, "no such session")
        s.pop("invite", None)
        return s

    def open(self, title: str = "", goal: str = "") -> dict:
        """A new session. Whatever was running before is archived."""
        if self.sid and self.session()["state"] != "closed":
            self.close(USER)
        now = self.now()
        nick = f"{secrets.choice(ADJ)}-{secrets.choice(NOUN)}"
        sid = f"{time.strftime('%Y%m%d-%H%M%S', time.localtime(now))}-{nick}"
        self.db.execute("INSERT INTO sessions(id,title,goal,state,created,touched) VALUES(?,?,?,?,?,?)",
                        (sid, clean(title, 80, True) or nick.replace("-", " ").capitalize(),
                         clean(goal, 2000), "open", now, now))
        self._enter(sid)
        self._emit("open", COOP, body=clean(goal, 2000))
        return self.session()

    def resume(self, sid: str = "") -> dict:
        """Continue an archived session. Robots that still hold their token are back in at once."""
        if not sid:
            last = self._one("SELECT id FROM sessions ORDER BY touched DESC LIMIT 1")
            if not last:
                raise Nope(404, "nothing to resume yet")
            sid = last["id"]
        s = self.session(sid)
        if self.sid and self.sid != sid and self.session()["state"] != "closed":
            self.close(USER)
        self.db.execute("UPDATE sessions SET state=?, closed=NULL WHERE id=?",
                        ("frozen" if s["state"] == "frozen" else "open", sid))
        # nobody is here until heard from again
        self.db.execute("UPDATE robots SET seen=min(seen, ?), status='idle', activity='' WHERE session=?",
                        (self.now() - AWAY_AFTER - 1, sid))
        self._enter(sid)
        self._emit("resume", COOP)
        return self.session()

    def _enter(self, sid: str) -> None:
        self.sid = sid
        # a server that was stopped leaves its session open; there is one live session at a time
        self.db.execute("UPDATE sessions SET state='closed', closed=touched, invite=NULL WHERE state!='closed' AND id!=?", (sid,))
        self.db.execute("DELETE FROM leases WHERE session!=?", (sid,))
        self._acts.clear()
        self._chatter, self._braked = 0, False

    def close(self, who: Actor) -> dict:
        self._need(who, HUMAN)
        if self.session()["state"] == "closed":
            return self.session()
        self._emit("close", who)
        self.db.execute("UPDATE sessions SET state='closed', closed=?, invite=NULL WHERE id=?",
                        (self.now(), self.sid))
        self.db.execute("DELETE FROM leases WHERE session=?", (self.sid,))
        return self.session()

    def sessions(self) -> list[dict]:
        return self._q("""SELECT s.id, s.title, s.goal, s.state, s.created, s.closed, s.touched,
            (SELECT count(*) FROM events e WHERE e.session=s.id AND e.kind IN('say','order')) AS messages,
            (SELECT max(ts) FROM events e WHERE e.session=s.id AND e.kind IN('say','order','task','goal')) AS last,
            (SELECT count(*) FROM tasks t WHERE t.session=s.id AND t.state='done') AS done,
            (SELECT count(*) FROM tasks t WHERE t.session=s.id AND t.state!='dropped') AS tasks,
            (SELECT group_concat(b.name || '/' || b.harness || '/' || b.rank, ',') FROM robots b
               WHERE b.session=s.id AND b.state!='knocking') AS crew
            FROM sessions s ORDER BY s.created DESC LIMIT 500""")

    def delete(self, who: Actor, sid: str) -> dict:
        self._need(who, HUMAN)
        if self.session(sid)["state"] != "closed":
            raise Nope(409, "only an archived session can be deleted")
        with_children = ("events", "robots", "tasks", "leases", "acks")
        self.db.execute("BEGIN IMMEDIATE")
        try:
            for t in with_children:
                self.db.execute(f"DELETE FROM {t} WHERE session=?", (sid,))
            self.db.execute("DELETE FROM sessions WHERE id=?", (sid,))
            self.db.execute("COMMIT")
        except sqlite3.Error:
            self.db.execute("ROLLBACK")
            raise
        return {"deleted": sid}

    # ------------------------------------------------------------ who may do what

    def _need(self, who: Actor, rank: int) -> None:
        if who.rank < rank:
            raise Nope(403, f"only the {RANKS[rank]} can do that; you are a {RANKS[who.rank]}")

    def _awake(self, who: Actor) -> None:
        """Robots act only in an open session, within their pace, and not muted."""
        st = self.session()["state"]
        if st == "closed":
            raise Nope(410, "this session is over and archived")
        if who.rank == HUMAN:
            return
        if st == "frozen":
            raise Nope(423, "the human froze the Grid: stop working and call listen until it thaws")
        b = self._robot(who.name)
        if b["muted"]:
            raise Nope(403, "the human muted you: finish what you are doing, then just listen")
        q = self._acts.setdefault(who.id, deque())
        now = self.now()
        while q and q[0] <= now - RATE[1]:
            q.popleft()
        if len(q) >= RATE[0]:
            raise Nope(429, f"too fast: {RATE[0]} actions a minute at most. Put more into fewer messages")
        q.append(now)

    # ------------------------------------------------------------ robots

    def _robot(self, name: str) -> dict:
        b = self._one("SELECT * FROM robots WHERE session=? AND name=?", self.sid, name)
        if not b:
            raise Nope(404, f"nobody here is called {clean(name, 30, True)!r}; the crew: {', '.join(self._names()) or 'empty'}")
        return b

    def _names(self) -> list[str]:
        return [r["name"] for r in self._q("SELECT name FROM robots WHERE session=? AND state='in' ORDER BY id", self.sid)]

    def moderator(self) -> str | None:
        r = self._one("SELECT name FROM robots WHERE session=? AND state='in' AND rank=?", self.sid, MODERATOR)
        return r["name"] if r else None

    def new_invite(self, who: Actor) -> str:
        self._need(who, HUMAN)
        code = secrets.token_urlsafe(12)
        self.db.execute("UPDATE sessions SET invite=? WHERE id=?", (digest(code), self.sid))
        return code

    def knock(self, name: str, harness: str, model: str = "", role: str = "", invite: str = "") -> dict:
        """Ask to come in. With a valid invite the door opens, otherwise the human decides."""
        s = self._one("SELECT state, invite FROM sessions WHERE id=?", self.sid)
        if not s or s["state"] == "closed":
            raise Nope(410, "no session is open right now")
        name = clean(name, 40, True)
        if not NAME.match(name) or name.lower() in RESERVED:
            raise Nope(422, "pick a name of 1-24 letters, digits, . _ - that starts with a letter and is not a "
                            "reserved word such as 'human' or 'moderator'")
        good = bool(invite and s["invite"] and hmac.compare_digest(digest(invite), s["invite"]))
        if invite and not good:
            raise Nope(403, "that invite is not valid (any more). Join without one and the human will be asked")
        now = self.now()
        old = self._one("SELECT * FROM robots WHERE session=? AND name=?", self.sid, name)
        early = old and old["state"] == "knocking" and good       # knocked without its invite, and found it
        if old and old["state"] != "out" and not early and (old["state"] == "knocking" or now - old["seen"] < NAME_FREE):
            raise Nope(409, f"{name} is already {'at the door' if old['state'] == 'knocking' else 'here'}; pick another name")
        count = self._one("SELECT count(*) n FROM robots WHERE session=? AND state!='out'", self.sid)["n"]
        if count >= CREW_MAX:
            raise Nope(429, "the Grid is full")
        token = secrets.token_urlsafe(32)
        top = self._top()                     # a new key is a new mind: the briefing tells it the past, not the news
        if old and old["state"] != "out":     # it only went offline: the briefing shows what was said to it since
            self._unread.setdefault(old["id"], old["cursor"])
        vals = (clean(harness, 24, True).lower() or "shell", clean(model, 60, True), clean(role, 200, True),
                WORKER, "in" if good else "knocking", digest(token), now)
        if old:      # same name, new token: whatever rank it had is gone, only the human gives ranks
            self.db.execute("UPDATE robots SET harness=?,model=?,role=?,rank=?,state=?,token=?,seen=?,cursor=?,muted=0,"
                            "status='idle',activity='',vitals='{}' WHERE id=?", (*vals, top, old["id"]))
            bid = old["id"]
        else:
            bid = self.db.execute(
                "INSERT INTO robots(harness,model,role,rank,state,token,seen,session,name,joined,cursor) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?)", (*vals, self.sid, name, now, top)).lastrowid
        me = Actor(name, WORKER, bid)
        self.heard(bid)
        self._said.pop(bid, None)
        self._emit("join" if good else "knock", me, harness=vals[0], model=vals[1], role=vals[2], back=self._was_here(name))
        return {"token": token, "name": name, "state": vals[4], "session": self.sid}

    def who_is(self, token: str) -> tuple[Actor, dict] | None:
        b = self._one("SELECT * FROM robots WHERE token=? AND session=?", digest(token), self.sid) if token else None
        if not b or b["state"] == "out":
            return None
        return Actor(b["name"], b["rank"], b["id"]), b

    def _was_here(self, name: str) -> bool:
        return bool(self._one("SELECT 1 x FROM events WHERE session=? AND kind='join' AND who=? COLLATE NOCASE LIMIT 1",
                              self.sid, name))

    def touch(self, bid: int) -> None:
        """Its process is alive. That says nothing about the agent: see `heard`."""
        self.db.execute("UPDATE robots SET seen=? WHERE id=?", (self.now(), bid))

    def heard(self, bid: int) -> None:
        """The agent itself called. One that ran out of its limit still has a living process."""
        self._heard[bid] = self.now()

    def free(self, name: str) -> bool:
        """Has this agent nothing in hand? Then all it can do is wait. Its work may still be in review."""
        return self.session()["state"] == "open" and not self._one(
            "SELECT 1 x FROM tasks WHERE session=? AND owner=? AND state IN('open','doing')", self.sid, name)

    def deaf(self, names) -> dict[str, tuple[float, bool]]:
        """Which of these won't read a message soon: name -> (seconds since the agent last called, is it without work)."""
        out = {}
        for n in names:
            b = self.robot_view(n)
            if b and b["state"] == "in" and not b["ears"] and b["heard"]:
                quiet, free = self.now() - b["heard"], b["status"] in ("idle", "blocked")
                if quiet > (LEFT_AFTER if free else DEAF_AFTER):
                    out[b["name"]] = quiet, free
        return out

    def admit(self, who: Actor, name: str) -> dict:
        self._need(who, HUMAN)
        b = self._robot(name)
        if b["state"] != "knocking":
            raise Nope(409, f"{b['name']} is not waiting at the door")
        self.db.execute("UPDATE robots SET state='in', seen=? WHERE id=?", (self.now(), b["id"]))
        self._emit("join", Actor(b["name"], WORKER, b["id"]), harness=b["harness"], model=b["model"],
                   role=b["role"], back=self._was_here(b["name"]))
        return self.robot_view(b["name"])

    def kick(self, who: Actor, name: str) -> dict:
        """Out, with the token dead. Its unfinished tasks go back to the pool."""
        self._need(who, HUMAN)
        return self._gone(self._robot(name), who, "kick")

    def leave(self, who: Actor) -> dict:
        return self._gone(self._robot(who.name), who, "leave")

    def _gone(self, b: dict, who: Actor, kind: str) -> dict:
        self.db.execute("UPDATE robots SET state='out', rank=?, token=? WHERE id=?",
                        (WORKER, digest(secrets.token_hex(16)), b["id"]))
        self._unread.pop(b["id"], None)
        self.db.execute("DELETE FROM leases WHERE session=? AND holder=?", (self.sid, b["name"]))
        self.db.execute("UPDATE tasks SET owner=NULL, state='open', updated=? WHERE session=? AND owner=? "
                        "AND state IN('doing','blocked','open')", (self.now(), self.sid, b["name"]))
        self._emit(kind, who, robot=b["name"], was=b["state"])
        return {"gone": b["name"]}

    def mute(self, who: Actor, name: str, on: bool = True) -> dict:
        self._need(who, HUMAN)
        b = self._robot(name)
        self.db.execute("UPDATE robots SET muted=? WHERE id=?", (int(on), b["id"]))
        self._emit("mute", who, robot=b["name"], on=on)
        return self.robot_view(b["name"])

    def appoint(self, who: Actor, name: str = "") -> dict:
        """Only the human makes a moderator, and there is one at a time."""
        self._need(who, HUMAN)
        b = self._robot(name) if name else None
        if b and b["state"] != "in":
            raise Nope(409, f"{b['name']} has to come in first")
        self.db.execute("UPDATE robots SET rank=? WHERE session=? AND rank=?", (WORKER, self.sid, MODERATOR))
        if b:
            self.db.execute("UPDATE robots SET rank=? WHERE id=?", (MODERATOR, b["id"]))
        self._emit("rank", who, robot=b["name"] if b else None)
        return {"moderator": b["name"] if b else None}

    def status(self, who: Actor, state: str = "", activity: str = "") -> dict:
        b = self._robot(who.name)
        state = state if state in ("idle", "working", "blocked") else b["status"]
        act = clean(activity, 140, True)
        if (state, act) != (b["status"], b["activity"]):
            self.db.execute("UPDATE robots SET status=?, activity=? WHERE id=?", (state, act, b["id"]))
        self._said[b["id"]] = self.now()
        return {"ok": True}

    def _follow(self, who: Actor, state: str, title: str) -> None:
        """Agents forget to say what they do. What they do with their tasks says it, too."""
        if state == "review":                 # handed in: back to another task, or free
            t = self._one("SELECT title FROM tasks WHERE session=? AND owner=? AND state='doing' ORDER BY updated DESC LIMIT 1",
                          self.sid, who.name)
            state, title = ("doing", t["title"]) if t else ("idle", "")
        self.status(who, {"doing": "working", "blocked": "blocked"}.get(state, "idle"), title)

    def vitals(self, who: Actor, v: dict) -> None:
        """Merge: a harness that knows only its limits doesn't wipe the speed."""
        old = json.loads(self._robot(who.name)["vitals"])
        old.update({k: x for k, x in v.items() if x is not None})
        old["at"] = self.now()
        if v.get("limits"):
            old["limits_at"] = self.now()     # the other numbers move on without them
        self.db.execute("UPDATE robots SET vitals=?, model=CASE WHEN ?!='' THEN ? ELSE model END WHERE id=?",
                        (json.dumps(old), v.get("model") or "", v.get("model") or "", who.id))

    # ------------------------------------------------------------ talking

    def _dest(self, who: Actor, to) -> list[str]:
        """Names as the crew spells them. An empty list means everyone."""
        out: list[str] = []
        for raw in ([to] if isinstance(to, str) else to or []):
            for n in str(raw).replace(",", " ").split():
                n = n.lstrip("@")
                low = n.lower()
                if low in ("all", "everyone", ""):
                    return []
                if low in ("human", "farmer"):
                    n = "human"
                elif low == "moderator":
                    m = self.moderator()
                    n = m if m and m != who.name else "human"     # no moderator: the human is next in line
                else:
                    n = self._robot(n)["name"]
                if n not in out:
                    out.append(n)
        return out

    def say(self, who: Actor, text: str, to=(), task: int | None = None) -> dict:
        self._awake(who)
        body = clean(text)
        if not body:
            raise Nope(422, "an empty message says nothing")
        dest = self._dest(who, to)
        if task is not None:
            self._task(task)
        if who.rank == HUMAN:
            self._calm()
        else:
            limit = CHATTER * (3 if who.rank == MODERATOR else 1)
            if self._chatter >= limit:
                if not self._braked:
                    self._braked = True
                    self._emit("brake", COOP, body=f"{self._chatter} messages without a finished task or a word from the "
                                                   "human. Workers are quiet until one of the two happens.")
                raise Nope(429, "chatter brake: the crew talks a lot and finishes little. Work, submit a task, or wait "
                                "for the human")
            self._chatter += 1
        return self._emit("say", who, dest, task, body)

    def _calm(self) -> None:
        self._chatter, self._braked = 0, False

    def order(self, who: Actor, text: str, to=()) -> dict:
        """Stands until it is revoked, and newcomers get it in their briefing."""
        self._need(who, MODERATOR)
        self._awake(who)
        body = clean(text, 4000)
        if not body:
            raise Nope(422, "an order needs words")
        if who.rank == HUMAN:
            self._calm()
        self.db.execute("UPDATE sessions SET orders=orders+1 WHERE id=?", (self.sid,))
        return self._emit("order", who, self._dest(who, to), body=body, no=self.session()["orders"])

    def _order(self, no: int) -> dict:
        for o in self.orders(all_=True):
            if o["no"] == no:
                return o
        raise Nope(404, f"there is no order No. {no}")

    def orders(self, sid: str | None = None, all_: bool = False) -> list[dict]:
        sid = sid or self.sid
        rows = [self._event(r) for r in self._q(
            "SELECT * FROM events WHERE session=? AND kind IN('order','revoke') ORDER BY seq", sid)]
        gone = {e["data"]["no"] for e in rows if e["kind"] == "revoke"}
        acks: dict[int, list[str]] = {}
        for a in self._q("SELECT seq, robot FROM acks WHERE session=? ORDER BY ts", sid):
            acks.setdefault(a["seq"], []).append(a["robot"])
        return [{"no": e["data"]["no"], "seq": e["seq"], "ts": e["ts"], "who": e["who"], "rank": e["rank"],
                 "to": e["to"], "body": e["body"], "acks": acks.get(e["seq"], []), "revoked": e["data"]["no"] in gone}
                for e in rows if e["kind"] == "order" and (all_ or e["data"]["no"] not in gone)]

    def revoke(self, who: Actor, no: int) -> dict:
        self._need(who, MODERATOR)
        self._awake(who)
        o = self._order(no)
        if o["rank"] > who.rank:
            raise Nope(403, "an executive order can only be revoked by the human")
        if o["revoked"]:
            raise Nope(409, f"order No. {no} is already revoked")
        return self._emit("revoke", who, o["to"], no=no)

    def ack(self, who: Actor, no: int) -> dict:
        o = self._order(no)
        self.db.execute("INSERT OR IGNORE INTO acks VALUES(?,?,?,?)", (self.sid, o["seq"], who.name, self.now()))
        self.on_event({"kind": "ack", "seq": None})
        return {"acknowledged": no}

    def set_goal(self, who: Actor, goal: str = "", title: str = "") -> dict:
        self._need(who, HUMAN)
        s = self.session()
        self.db.execute("UPDATE sessions SET goal=?, title=? WHERE id=?",
                        (clean(goal, 2000), clean(title, 80, True) or s["title"], self.sid))
        self._calm()
        if clean(goal, 2000) != s["goal"]:
            self._emit("goal", who, body=clean(goal, 2000))
        return self.session()

    def freeze(self, who: Actor, on: bool = True) -> dict:
        """Everything stops: robots can't act, rezzed agents are killed by their runners."""
        self._need(who, HUMAN)
        st = self.session()["state"]
        if st == "closed":
            raise Nope(410, "this session is over")
        if (st == "frozen") != on:
            self.db.execute("UPDATE sessions SET state=? WHERE id=?", ("frozen" if on else "open", self.sid))
            self._calm()
            self._emit("freeze" if on else "thaw", who)
        return self.session()

    # ------------------------------------------------------------ tasks

    def _task(self, tid: int) -> dict:
        t = self._one("SELECT * FROM tasks WHERE session=? AND id=?", self.sid, tid)
        if not t:
            raise Nope(404, f"there is no task {tid}")
        return t

    def tasks(self, sid: str | None = None) -> list[dict]:
        rows = self._q("SELECT * FROM tasks WHERE session=? ORDER BY id", sid or self.sid)
        for r in rows:
            r.pop("session")
        return rows

    def task(self, who: Actor, do: str, id: int | None = None, title: str = "", brief: str = "",
             to: str = "", note: str = "") -> dict:
        """One verb for the whole life of a task. Every change is an event."""
        self._awake(who)
        boss = who.rank >= MODERATOR
        now, note = self.now(), clean(note)
        if do == "add":
            title = clean(title, 140, True)
            if not title:
                raise Nope(422, "a task needs a title")
            owner = None
            if to:
                d = self._dest(who, to)
                if len(d) != 1 or d[0] == "human":
                    raise Nope(422, "a task has one owner, and it is an agent")
                owner = d[0]
                if not boss and owner != who.name:
                    raise Nope(403, "only the moderator or the human hands out work; propose it without an owner")
            n = self._one("SELECT coalesce(max(id),0)+1 n FROM tasks WHERE session=?", self.sid)["n"]
            if n > 999:
                raise Nope(429, "that is enough tasks for one session")
            state = "doing" if owner == who.name else "open" if boss or not self.moderator() else "idea"
            self.db.execute("INSERT INTO tasks(session,id,title,brief,owner,state,creator,created,updated) "
                            "VALUES(?,?,?,?,?,?,?,?,?)",
                            (self.sid, n, title, clean(brief), owner, state, who.name, now, now))
            if state == "doing":
                self._follow(who, state, title)
            return self._task_event(who, n, "add")
        if id is None:
            raise Nope(422, "which task? give its number")
        t = self._task(id)
        mine = (t["owner"] or "").lower() == who.name.lower()
        if t["state"] not in LIVE and do != "reopen":
            raise Nope(409, f"task {id} is already {t['state']}")
        owner, state = t["owner"], t["state"]
        if do == "claim":
            if not (state == "open" and not owner or mine and state in ("open", "doing", "blocked")):
                raise Nope(409, f"task {id} is {state}" + (f", {owner} has it" if owner else "")
                           + (": the moderator has to approve this idea first" if state == "idea" else ""))
            owner, state = who.name, "doing"
        elif do in ("progress", "block", "submit"):
            if not (mine or who.rank == HUMAN):
                raise Nope(403, f"task {id} belongs to {owner or 'nobody'}; claim it first")
            state = {"progress": "doing", "block": "blocked", "submit": "review"}[do]
            if do != "progress" and not note:
                raise Nope(422, "say in the note " + ("what blocks you" if do == "block" else "what you did and how you checked it"))
            if do == "submit" and self.moderator() == who.name:
                state = "review"                  # nobody signs off their own work; the human does
        elif do in ("accept", "return", "assign", "drop", "reopen"):
            if do == "drop" and t["creator"] == who.name and not owner:
                pass                              # taking back your own idea
            elif not boss:
                raise Nope(403, f"only the moderator or the human can {do} a task")
            if do == "accept":
                if state == "idea":
                    state = "open"
                elif state != "review":
                    raise Nope(409, f"task {id} is {state}, there is nothing to accept yet")
                elif mine and who.rank != HUMAN:
                    raise Nope(403, "you can't accept your own work; the human will")
                else:
                    state = "done"
            elif do == "return":
                if state != "review":
                    raise Nope(409, f"task {id} is {state}, not in review")
                state = "doing"
            elif do == "drop":
                state = "dropped"
            else:                                 # assign, reopen
                if to:
                    d = self._dest(who, to)
                    if len(d) != 1 or d[0] == "human":
                        raise Nope(422, "assign it to one agent")
                    owner = d[0]
                elif do == "assign":
                    owner = None
                state = "doing" if owner == who.name else "open"      # to yourself: you have taken it
        else:
            raise Nope(422, "unknown action; use add, claim, progress, block, submit, accept, return, assign, drop or reopen")
        self.db.execute("UPDATE tasks SET owner=?, state=?, updated=?, note=CASE WHEN ?!='' THEN ? ELSE note END "
                        "WHERE session=? AND id=?", (owner, state, now, note, note, self.sid, id))
        if do in ("submit", "accept") or who.rank == HUMAN:
            self._calm()
        if who.rank != HUMAN and (owner or "").lower() == who.name.lower() and state in ("doing", "blocked", "review"):
            self._follow(who, state, t["title"])
        return self._task_event(who, id, do, note)

    def _task_event(self, who: Actor, tid: int, do: str, note: str = "") -> dict:
        t = self._task(tid)
        t.pop("session")
        dest = [t["owner"]] if t["owner"] else []
        self._emit("task", who, dest, tid, note, do=do, title=t["title"], state=t["state"], owner=t["owner"],
                   creator=t["creator"], brief=t["brief"] if do in ("add", "assign", "reopen") else "")
        return t

    # ------------------------------------------------------------ reservations

    def leases(self) -> list[dict]:
        self.db.execute("DELETE FROM leases WHERE until<?", (self.now(),))
        return self._q("SELECT resource, holder, until FROM leases WHERE session=? ORDER BY until", self.sid)

    def reserve(self, who: Actor, resource: str, minutes: float = 15, release: bool = False) -> dict:
        """A sign on the door: 'I am editing server.py', 'the GPUs are mine for 20 minutes'."""
        self._awake(who)
        r = clean(resource, 120, True)
        if not r:
            raise Nope(422, "reserve what? a file, 'gpu', 'port 8080'…")
        held = next((x for x in self.leases() if x["resource"].lower() == r.lower()), None)
        if held and held["holder"] != who.name and who.rank != HUMAN:
            left = max(1, round((held["until"] - self.now()) / 60))
            raise Nope(409, f"{held['holder']} has {held['resource']!r} for {left} more min")
        if held:
            self.db.execute("DELETE FROM leases WHERE session=? AND resource=?", (self.sid, held["resource"]))
        if not release:
            until = self.now() + max(1.0, min(float(minutes), 240.0)) * 60
            self.db.execute("INSERT INTO leases VALUES(?,?,?,?)", (self.sid, r, who.name, until))
        self._emit("lease", who, resource=r, release=release, minutes=minutes)
        return {"resource": r, "held": not release}

    # ------------------------------------------------------------ reading

    def robot_view(self, name: str, sid: str | None = None) -> dict:
        b = self._one("SELECT * FROM robots WHERE session=? AND name=?", sid or self.sid, name)
        return self._view(b) if b else {}

    def _view(self, b: dict) -> dict:
        away = self.now() - b["seen"] > AWAY_AFTER
        return {"name": b["name"], "harness": b["harness"], "model": b["model"], "role": b["role"], "rank": b["rank"],
                "state": b["state"], "muted": bool(b["muted"]), "joined": b["joined"], "seen": b["seen"],
                "away": away, "status": "away" if away else b["status"], "activity": b["activity"],
                "ears": bool(self.ears.get(b["id"])), "heard": self._heard.get(b["id"]), "said": self._said.get(b["id"]),
                "vitals": json.loads(b["vitals"])}

    def crew(self, sid: str | None = None) -> list[dict]:
        return [self._view(b) for b in self._q("SELECT * FROM robots WHERE session=? ORDER BY id", sid or self.sid)]

    def events(self, sid: str | None = None, after: int = 0, limit: int = 2000, last: bool = False) -> list[dict]:
        rows = self._q(f"SELECT * FROM events WHERE session=? AND seq>? ORDER BY seq {'DESC' if last else 'ASC'} LIMIT ?",
                       sid or self.sid, after, limit)
        return [self._event(r) for r in (reversed(rows) if last else rows)]

    def snapshot(self, sid: str | None = None) -> dict:
        live = not sid or sid == self.sid
        return {"session": self.session(sid), "crew": self.crew(sid), "tasks": self.tasks(sid),
                "orders": self.orders(sid, all_=True), "leases": self.leases() if live else [], "live": live,
                "now": self.now()}

    # ------------------------------------------------------------ what a robot hears

    def hears(self, me: dict, ev: dict, busy: bool = False) -> tuple[bool, bool]:
        """(does this event concern the robot, is it worth waking it for).

        Every delivered line costs the reader tokens, and waking a robot costs a
        whole turn. So chatter between others is not delivered, and a colleague's
        note to everyone waits until there is a better reason to wake up.
        """
        name, boss, k, d = me["name"], me["rank"] == MODERATOR, ev["kind"], ev["data"]
        if k in ("freeze", "thaw", "close"):
            return True, True
        if ev["who"] == name:
            if k == "join":                   # back again: is there unfinished work?
                left = self._one("SELECT 1 x FROM tasks WHERE session=? AND owner=? AND state IN('open','doing','blocked')",
                                 self.sid, name)
                back = bool(left or self.missed(me))
                return back, back
            return False, False
        mine = name in ev["to"]
        if k == "say":
            called = any(m.lower() == name.lower() for m in MENTION.findall(ev["body"]))
            if mine or called:
                return True, True
            if not ev["to"]:
                return True, ev["rank"] >= MODERATOR
            return boss, False
        if k in ("order", "revoke"):
            hit = mine or not ev["to"]
            return hit or boss, hit and k == "order"
        if k == "goal":
            return True, True
        if k == "rank":
            return True, d.get("robot") == name
        if k in ("mute", "kick"):
            return d.get("robot") == name, False
        if k == "task":
            if d["owner"] == name:            # "accepted" waits for other news: agents take it for the end and leave
                return True, d["do"] in ("add", "assign", "return", "reopen", "drop")
            if boss:
                return True, d["do"] in ("submit", "block") or d["state"] == "idea"
            if d["creator"] == name:
                return True, d["do"] in ("submit", "block", "accept")
            if d["state"] == "open" and not d["owner"] and ev["rank"] >= MODERATOR:
                return True, not busy
            return False, False
        if k in ("join", "leave"):
            return boss, boss and k == "join"
        return False, False

    def listen(self, who: Actor, after: int | None = None) -> tuple[list[dict], bool, int]:
        """(events for this robot, wake it?, new cursor). Nothing is lost if the robot dies
        mid-delivery: the cursor moves only when it comes back and says how far it got."""
        b = self._robot(who.name)
        cur = b["cursor"] if after is None else max(b["cursor"], min(after, self._top()))
        if cur != b["cursor"]:
            self.db.execute("UPDATE robots SET cursor=? WHERE id=?", (cur, b["id"]))
        busy = bool(self._one("SELECT 1 x FROM tasks WHERE session=? AND owner=? AND state='doing'", self.sid, b["name"]))
        out, wake, top = [], False, cur
        for ev in self.events(after=cur, limit=500):
            top = ev["seq"]
            hit, w = self.hears(b, ev, busy)
            if hit:
                out.append(ev)
                wake |= w
        return out, wake, top

    def missed(self, me: dict) -> list[dict]:
        """Messages worth waking for since a robot that is back last said how far it had read. The rest is on the board."""
        if me["id"] not in self._unread:
            return []
        return [e for e in self.events(after=self._unread[me["id"]], limit=5000) if e["kind"] == "say" and self.hears(me, e)[1]]

    def briefed(self, bid: int) -> None:
        self._unread.pop(bid, None)

    def _top(self) -> int:
        return self._one("SELECT coalesce(max(seq),0) m FROM events")["m"]

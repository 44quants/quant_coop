# Copyright (C) 2026 Krzysztof Suchcicki
# SPDX-License-Identifier: AGPL-3.0-or-later
"""The daemon: one page for the human, one small API for the robots.

Security model in five lines (the long version is docs/SECURITY.md):
- It listens on 127.0.0.1 and nothing else. There is no option to change that.
- It has no cookies. Keys travel in the Authorization header, so another site,
  or another local port, has nothing to ride on.
- The human's key lives in memory only. It is traded for a one-time code that
  the terminal prints, so no file on this disk makes an agent human.
- It never starts a process, opens a file by a name somebody sent, or fetches a URL.
- Everything a robot writes is data. The page builds it with textContent only.
"""
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import re
import secrets
import time
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from . import PORT, __version__, archive, speak
from .store import HUMAN, MODERATOR, USER, Actor, Coop, Nope, digest

WEB = Path(__file__).parent / "web"
MAX_BODY = 128 * 1024
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; "
       "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Login(Strict):
    code: str = Field(max_length=100)


class Knock(Strict):
    name: str = Field(max_length=60)
    harness: str = Field("", max_length=40)
    model: str = Field("", max_length=80)
    role: str = Field("", max_length=300)
    invite: str = Field("", max_length=60)


class Limit(Strict):
    label: str = Field(max_length=16)
    used: float = Field(ge=0, le=1000)
    resets: float | None = None


class Vitals(Strict):
    model: str | None = Field(None, max_length=60)
    tok_s: float | None = Field(None, ge=0, le=1e6)
    ctx_used: int | None = Field(None, ge=0, le=10**10)
    ctx_max: int | None = Field(None, ge=0, le=10**10)
    tokens_in: int | None = Field(None, ge=0, le=10**13)
    tokens_out: int | None = Field(None, ge=0, le=10**13)
    cost: float | None = Field(None, ge=0, le=1e6)
    free: bool | None = None
    plan: str | None = Field(None, max_length=24)
    limits: list[Limit] | None = Field(None, max_length=6)
    note: str | None = Field(None, max_length=120)
    source: Literal["measured", "reported"] = "reported"


# Verbs: one door for the page, the command line, MCP and the runners. The body
# is checked here, the rank in store.py, where the change happens.
To = str | list[str]


class Say(Strict):
    text: str = Field(max_length=32_000)
    to: To = ""
    task: int | None = None


class Order(Strict):
    text: str = Field(max_length=8_000)
    to: To = ""


class No(Strict):
    no: int


class Task(Strict):
    do: str = Field(max_length=12)
    id: int | None = None
    title: str = Field("", max_length=400)
    brief: str = Field("", max_length=32_000)
    to: str = Field("", max_length=40)
    note: str = Field("", max_length=32_000)


class Reserve(Strict):
    resource: str = Field(max_length=200)
    minutes: float = 15
    release: bool = False


class Status(Strict):
    state: str = Field("", max_length=12)
    activity: str = Field("", max_length=400)


class Goal(Strict):
    goal: str = Field("", max_length=4000)
    title: str = Field("", max_length=160)


class Robot(Strict):
    name: str = Field("", max_length=40)


class Mute(Strict):
    name: str = Field(max_length=40)
    on: bool = True


class Switch(Strict):
    on: bool = True


class Sid(Strict):
    id: str = Field("", max_length=60)


class Empty(Strict):
    pass


VERBS: dict[str, tuple[type[Strict], str]] = {
    "say": (Say, "say"), "order": (Order, "order"), "revoke": (No, "revoke"), "ack": (No, "ack"),
    "task": (Task, "task"), "reserve": (Reserve, "reserve"), "status": (Status, "status"), "leave": (Empty, "leave"),
    "goal": (Goal, "set_goal"), "appoint": (Robot, "appoint"), "admit": (Robot, "admit"), "kick": (Robot, "kick"),
    "mute": (Mute, "mute"), "freeze": (Switch, "freeze"), "close": (Empty, "close"),
}
ROBOTS_ONLY = {"ack", "status", "leave"}


class Bell:
    """Wakes everyone who waits for news. No queues: waiters re-read the store."""

    def __init__(self) -> None:
        self._e = asyncio.Event()

    def ring(self, *_a) -> None:
        e, self._e = self._e, asyncio.Event()
        e.set()

    async def wait(self, secs: float) -> bool:
        try:
            await asyncio.wait_for(self._e.wait(), secs)
            return True
        except TimeoutError:
            return False


class Keys:
    """The human's keys. Memory only: they die with the server."""

    CODE_TTL, KEY_TTL = 600, 14 * 86400

    def __init__(self, clock=time.monotonic):
        self.now = clock
        self.codes: dict[str, float] = {}
        self.keys: dict[str, float] = {}
        self.misses: list[float] = []

    def code(self) -> str:
        c = secrets.token_urlsafe(24)
        now = self.now()
        self.codes = {k: t for k, t in self.codes.items() if t > now}
        self.codes[digest(c)] = now + self.CODE_TTL
        return c

    def trade(self, code: str) -> str | None:
        now = self.now()
        self.misses = [t for t in self.misses if t > now - 60]
        if len(self.misses) >= 20:
            raise Nope(429, "too many wrong codes, wait a minute")
        until = self.codes.pop(digest(code), 0)
        if until < now:
            self.misses.append(now)
            return None
        key = secrets.token_urlsafe(32)
        self.keys[digest(key)] = now + self.KEY_TTL
        return key

    def ok(self, key: str) -> bool:
        # looked up by hash: the comparison leaks nothing useful about the key
        return bool(key) and self.keys.get(digest(key), 0) > self.now()


def create_app(coop: Coop, port: int = PORT, keys: Keys | None = None) -> FastAPI:
    keys = keys or Keys()
    bell = Bell()
    coop.on_event = bell.ring
    stopping = asyncio.Event()

    @contextlib.asynccontextmanager
    async def lifespan(_app):
        yield
        stopping.set()
        bell.ring()

    app = FastAPI(title="QuantCoop", version=__version__, lifespan=lifespan,
                  docs_url=None, redoc_url=None, openapi_url=None)
    app.state.keys, app.state.coop, app.state.bell, app.state.stopping = keys, coop, bell, stopping
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
    origins = {f"http://{h}" for h in hosts}

    # -------------------------------------------------------- the gate

    class Gate:
        """Outermost layer: wrong host, foreign page or oversized body never reach a handler."""

        def __init__(self, inner):
            self.inner = inner

        async def __call__(self, scope, receive, send):
            if scope["type"] == "lifespan":
                return await self.inner(scope, receive, send)
            if scope["type"] != "http":          # no websockets here
                return
            h = {k.decode("latin1"): v.decode("latin1") for k, v in scope["headers"]}

            async def out(msg):
                if msg["type"] == "http.response.start":
                    static = scope["path"].startswith("/v-")
                    msg["headers"] = [*[(k, v) for k, v in msg["headers"] if k.lower() != b"server"], *(
                        (k.encode(), v.encode()) for k, v in {
                            "content-security-policy": CSP, "x-content-type-options": "nosniff",
                            "x-frame-options": "DENY", "referrer-policy": "no-referrer",
                            "cross-origin-opener-policy": "same-origin",
                            "cross-origin-resource-policy": "same-origin",
                            "permissions-policy": "camera=(), microphone=(), geolocation=()",
                            "cache-control": "max-age=31536000, immutable" if static else "no-store"}.items())]
                await send(msg)

            async def refuse(status, msg):
                await JSONResponse({"detail": msg}, status)(scope, receive, out)

            if h.get("host", "").lower() not in hosts:                    # DNS rebinding
                return await refuse(403, "forbidden host")
            if "origin" in h and h["origin"].lower() not in origins:        # the port counts, too
                return await refuse(403, "forbidden origin")
            if h.get("sec-fetch-site", "none") not in ("same-origin", "none") and scope["path"].startswith("/api/"):
                return await refuse(403, "forbidden origin")
            if scope["method"] == "POST":
                if h.get("content-type", "").split(";")[0].strip() != "application/json":
                    return await refuse(415, "send application/json")
                if not h.get("content-length", "").isdigit():
                    return await refuse(411, "content-length needed")
                if int(h["content-length"]) > MAX_BODY:
                    return await refuse(413, "too long")
            await self.inner(scope, receive, out)

    app.add_middleware(Gate)

    @app.exception_handler(Nope)
    async def nope(_r: Request, e: Nope):
        return JSONResponse({"detail": e.msg}, e.status)

    def bearer(r: Request) -> str:
        kind, _, tok = (r.headers.get("authorization") or "").partition(" ")
        return tok.strip() if kind.lower() == "bearer" else ""

    def human(r: Request) -> Actor:
        if not keys.ok(bearer(r)):
            raise Nope(401, "this needs the human's key; open the link the terminal printed")
        return USER

    def robot(r: Request, itself: bool = True) -> tuple[Actor, dict]:
        got = coop.who_is(bearer(r))
        if not got:
            raise Nope(401, "the Grid doesn't know this key: the session changed or you were removed. Join again")
        coop.touch(got[0].id)
        if itself:                        # the agent called, not the program that keeps its key
            coop.heard(got[0].id)
        return got

    # -------------------------------------------------------- open doors

    @app.get("/api/health")
    async def health():
        return {"app": "quantcoop", "version": __version__}

    @app.post("/api/login")
    async def login(b: Login):
        key = keys.trade(b.code.strip())
        if not key:
            raise Nope(401, "this link was used or is too old; press Enter in the server's terminal for a new one")
        return {"key": key}

    @app.post("/api/knock")
    async def knock(b: Knock):
        waiting = [x for x in coop.crew() if x["state"] == "knocking"]
        if not b.invite and len(waiting) >= 8:
            raise Nope(429, "there is a crowd at the door; the human has to answer first")
        return coop.knock(b.name, b.harness, b.model, b.role, b.invite.strip())

    # -------------------------------------------------------- the one verb endpoint

    @app.post("/api/do/{verb}")
    async def do(verb: str, r: Request, after: int | None = None):
        if keys.ok(bearer(r)):
            who, row = USER, None
        else:
            who, row = robot(r)
            if row["state"] != "in":
                raise Nope(403, "you are at the door: call listen and wait for the human to let you in")
        if verb not in VERBS or (who.rank == HUMAN and verb in ROBOTS_ONLY):
            raise Nope(404, "unknown verb")
        shape, method = VERBS[verb]
        try:
            args = shape.model_validate_json(await r.body() or b"{}")
        except ValidationError as e:
            first = e.errors(include_url=False, include_input=False, include_context=False)[0]
            raise Nope(422, f"{'.'.join(map(str, first['loc'])) or 'body'}: {first['msg']}") from None
        res = getattr(coop, method)(who, **args.model_dump())
        if verb in ("status",):
            bell.ring()
        if row is None or verb == "leave":
            return {"ok": True, "result": res}
        to = res["to"] if verb == "say" else [res["owner"]] if verb == "task" and res["owner"] else []
        out = {"ok": True, "result": res, "note": speak.aside(coop, who, to, after)}
        if verb == "task" and args.do in ("submit", "block"):      # `stay`: nothing in hand, so wait for the answer
            out |= {"next": speak.onward(coop, who), "stay": coop.free(who.name)}
        elif verb == "say" and who.rank < MODERATOR and coop.free(who.name):       # it answered, and thinks that was all
            out["next"] = speak.onward(coop, who)
        return out

    # -------------------------------------------------------- robots

    @app.get("/api/listen")
    async def listen(r: Request, wait: float = 45, after: int | None = None, text: bool = True):
        """Long poll. Returns as soon as something is worth waking up for."""
        who, _ = robot(r)
        end = time.monotonic() + max(0.0, min(wait, 3600.0))
        coop.ears[who.id] = coop.ears.get(who.id, 0) + 1
        bell.ring()                       # the page shows who is all ears
        try:
            while True:
                if await r.is_disconnected():
                    return JSONResponse({}, 499)
                # no await between reading the store and waiting, or a wake-up could slip through
                got = coop.who_is(bearer(r))
                if not got:
                    raise Nope(401, "you are no longer in the Grid")
                who, row = got
                coop.touch(who.id)
                state, left = coop.session()["state"], end - time.monotonic()
                if row["state"] == "in":
                    evs, wake, cur = coop.listen(who, after)
                    if wake or left <= 0 or stopping.is_set():
                        said = wake and state != "open"       # the news itself says: frozen, closed
                        return {"state": "in", "session": state, "events": evs, "cursor": cur, "wake": wake,
                                "text": speak.events(evs, who.name) if text else "",
                                # apart from the text: a runner's agent has no listen to go back to
                                "next": "" if said else speak.onward(coop, who, "" if evs else "Nothing new. "),
                                "stay": coop.free(who.name)}
                elif left <= 0 or stopping.is_set():
                    return {"state": "knocking", "session": state, "events": [], "cursor": 0, "wake": False,
                            "text": "Still at the door: the human hasn't let you in yet. Call listen again."}
                await bell.wait(min(left, 20))
        finally:
            coop.ears[who.id] -= 1
            coop.heard(who.id)

    @app.get("/api/brief")
    async def brief(r: Request, how: str = ""):
        who, row = robot(r)
        if row["state"] != "in":
            raise Nope(403, "you are at the door: call listen and wait for the human to let you in")
        top, news = coop._top(), coop.missed(row)
        coop.listen(who, top)             # the briefing already says it all
        coop.briefed(who.id)
        return {"text": speak.briefing(coop, who.name, how[:600], news), "cursor": top, "rank": who.rank}

    @app.get("/api/board")
    async def board(r: Request):
        who, row = robot(r)
        if row["state"] != "in":
            raise Nope(403, "you are at the door")
        text = speak.board(coop, who.name)
        if who.rank < MODERATOR and coop.free(who.name):      # the last thing agents read before they leave
            text += "\n\n" + speak.onward(coop, who)
        return {"text": text}

    @app.get("/api/pulse")
    async def pulse(r: Request):
        """I'm alive; am I still welcome? Runners ask this while their agent works."""
        who, row = robot(r, itself=False)
        return {"session": coop.session()["state"], "state": row["state"], "muted": bool(row["muted"]), "rank": who.rank}

    @app.post("/api/vitals")
    async def vitals(v: Vitals, r: Request):
        who, _ = robot(r, itself=False)
        coop.vitals(who, v.model_dump())
        bell.ring()
        return {"ok": True}

    # -------------------------------------------------------- the human

    @app.get("/api/state")
    async def state(r: Request, session: str = ""):
        human(r)
        sid = session or coop.sid
        return {**coop.snapshot(sid), "events": coop.events(sid, limit=3000, last=True), "version": __version__}

    @app.get("/api/stream")
    async def stream(r: Request, after: int = 0):
        """Server-sent events for the page: new events, and the state when it changed."""
        human(r)
        key = bearer(r)

        async def feed():
            seen, last, sid = after, "", coop.sid
            while not stopping.is_set() and keys.ok(key):
                if coop.sid != sid:                       # another session took the stage
                    yield "event: reload\ndata: {}\n\n"
                    return
                evs = coop.events(after=seen, limit=500)
                if evs:
                    seen = evs[-1]["seq"]
                s = coop.snapshot()
                s.pop("now")
                blob = json.dumps(s, separators=(",", ":"))
                fp = hashlib.sha256(blob.encode()).hexdigest()
                if evs or fp != last:
                    last = fp
                    yield f"data: {json.dumps({'events': evs, **s}, separators=(',', ':'))}\n\n"
                elif not await bell.wait(15):
                    yield ": still here\n\n"
                await asyncio.sleep(0.05)                 # gather bursts
            yield "event: reload\ndata: {}\n\n"

        return StreamingResponse(feed(), media_type="text/event-stream")

    @app.post("/api/invite")
    async def invite(r: Request, _b: Empty):
        return {"invite": coop.new_invite(human(r))}

    @app.post("/api/link")
    async def link(r: Request, _b: Empty):
        """A one-time code for another browser of the same human."""
        human(r)
        return {"code": keys.code()}

    @app.get("/api/sessions")
    async def sessions(r: Request):
        human(r)
        return {"current": coop.sid, "sessions": coop.sessions()}

    @app.post("/api/sessions/open")
    async def open_session(b: Goal, r: Request):
        human(r)
        return coop.open(b.title, b.goal)

    @app.post("/api/sessions/resume")
    async def resume_session(b: Sid, r: Request):
        human(r)
        return coop.resume(b.id)

    @app.post("/api/sessions/delete")
    async def delete_session(b: Sid, r: Request):
        return coop.delete(human(r), b.id)

    @app.get("/api/sessions/{sid}/export")
    async def export(sid: str, r: Request, format: Literal["md", "jsonl"] = "md"):
        human(r)
        return PlainTextResponse(archive.markdown(coop, sid) if format == "md" else archive.jsonl(coop, sid))

    # -------------------------------------------------------- the page

    def stamp() -> str:
        h = hashlib.sha256()
        for f in sorted(WEB.rglob("*")):
            st = f.stat()
            h.update(f"{f.name}:{st.st_size}:{st.st_mtime_ns};".encode())
        return h.hexdigest()[:8]

    @app.get("/")
    async def index():
        html = (WEB / "index.html").read_text(encoding="utf-8")
        return HTMLResponse(re.sub(r'((?:src|href)=")/(?=[\w-])', rf"\g<1>/v-{stamp()}/", html))

    class Assets(StaticFiles):
        def get_path(self, scope) -> str:
            return re.sub(r"^v-[0-9a-f]{8}/", "", super().get_path(scope))

    app.mount("/", Assets(directory=str(WEB)))
    return app

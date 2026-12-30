# Copyright (C) 2026 Krzysztof Suchcicki
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Talking to the Grid. Standard library only, so it starts in a blink.

There is no setting for a host name: the address is always 127.0.0.1, so no
prompt can talk an agent into sending its key somewhere else.
"""
from __future__ import annotations

import http.client
import json
import os
from urllib.parse import quote

from . import PORT
from .paths import read_json, run_dir


class CoopError(Exception):
    def __init__(self, status: int, msg: str):
        super().__init__(msg)
        self.status, self.msg = status, msg


def port() -> int:
    env = os.environ.get("QCOOP_PORT", "")
    if env.isdigit():
        return int(env)
    p = read_json(run_dir() / "server.json").get("port")
    return p if isinstance(p, int) else PORT


class Client:
    def __init__(self, token: str = ""):
        self.token = token

    def call(self, method: str, path: str, body: dict | None = None, timeout: float = 20) -> dict:
        head = {"Authorization": f"Bearer {self.token}"} if self.token else {}
        data = None
        if method == "POST":
            data = json.dumps(body or {}).encode()
            head["Content-Type"] = "application/json"
        con = http.client.HTTPConnection("127.0.0.1", port(), timeout=timeout)
        try:
            con.request(method, path, data, head)
            r = con.getresponse()
            raw = r.read()
        except (OSError, http.client.HTTPException) as e:
            raise CoopError(0, "the Grid isn't running. The human starts it with `qcoop serve`") from e
        finally:
            con.close()
        try:
            d = json.loads(raw)
        except ValueError:
            d = {}
        if r.status >= 400:
            msg = d.get("detail") if isinstance(d, dict) else None
            raise CoopError(r.status, msg if isinstance(msg, str) else f"error {r.status}")
        return d

    def knock(self, name: str, harness: str, model: str = "", role: str = "", invite: str = "") -> dict:
        d = self.call("POST", "/api/knock", {"name": name, "harness": harness, "model": model, "role": role,
                                             "invite": invite})
        self.token = d["token"]
        return d

    def do(self, verb: str, **args) -> dict:
        return self.tell(verb, None, **args)[0]

    def tell(self, verb: str, after: int | None, **args) -> tuple[dict, str]:
        """(result, a line for the agent or nothing). `after` = the news it has read so far."""
        d = self.call("POST", f"/api/do/{verb}" + (f"?after={after}" if after is not None else ""), args)
        return d.get("result") or {}, d.get("note") or ""

    def listen(self, wait: float = 45, after: int | None = None) -> dict:
        q = f"?wait={wait:g}" + (f"&after={after}" if after is not None else "")
        return self.call("GET", "/api/listen" + q, timeout=wait + 30)

    def brief(self, how: str) -> dict:
        return self.call("GET", "/api/brief?how=" + quote(how))

    def board(self) -> str:
        return self.call("GET", "/api/board")["text"]

    def pulse(self) -> dict:
        return self.call("GET", "/api/pulse")

    def vitals(self, v: dict) -> None:
        self.call("POST", "/api/vitals", v)

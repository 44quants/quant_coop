# Copyright (C) 2026 Krzysztof Suchcicki
# SPDX-License-Identifier: AGPL-3.0-or-later
import pytest
from fastapi.testclient import TestClient

from qcoop.server import create_app
from qcoop.store import Coop

BASE = "http://127.0.0.1:8404"


class Clock:
    def __init__(self):
        self.t = 1_800_000_000.0

    def __call__(self):
        return self.t


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def coop(tmp_path, clock):
    c = Coop(tmp_path / "coop.db", clock)
    c.open("Test", "make it work")
    return c


class Web:
    """The app with a logged-in human and as many robots as a test needs."""

    def __init__(self, coop):
        self.coop = coop
        self.app = create_app(coop)
        self.c = TestClient(self.app, base_url=BASE)
        self.key = self.c.post("/api/login", json={"code": self.app.state.keys.code()}).json()["key"]
        self.invite = self.post("/api/invite", self.key).json()["invite"]

    def post(self, path, key="", body=None, **headers):
        return self.c.post(path, json=body or {}, headers={"Authorization": f"Bearer {key}", **headers})

    def get(self, path, key="", **headers):
        return self.c.get(path, headers={"Authorization": f"Bearer {key}", **headers})

    def do(self, key, verb, **args):
        return self.post(f"/api/do/{verb}", key, args)

    def robot(self, name, invite=True):
        r = self.c.post("/api/knock", json={"name": name, "harness": "test", "invite": self.invite if invite else ""})
        assert r.status_code == 200, r.text
        return r.json()["token"]

    def listen(self, key, wait=0, **q):
        qs = "".join(f"&{k}={v}" for k, v in q.items())
        return self.get(f"/api/listen?wait={wait}{qs}", key).json()


@pytest.fixture
def web(coop):
    return Web(coop)

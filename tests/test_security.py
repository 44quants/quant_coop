# Copyright (C) 2026 Krzysztof Suchcicki
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Every promise in docs/SECURITY.md has a test here."""
import ast
import re
from pathlib import Path

import qcoop
from qcoop.server import WEB, Keys

SRC = Path(qcoop.__file__).parent


def test_strangers_get_nothing(web):
    for p in ("/api/state", "/api/stream", "/api/sessions", "/api/listen", "/api/board", "/api/brief"):
        assert web.get(p).status_code == 401, p
        assert web.get(p, "nonsense").status_code == 401, p
    for p in ("/api/do/say", "/api/invite", "/api/link", "/api/vitals", "/api/sessions/open"):
        assert web.post(p, "nonsense").status_code in (401, 422), p


def test_foreign_pages_and_rebinding(web):
    ok = {"Authorization": f"Bearer {web.key}"}
    assert web.c.get("/api/state", headers={**ok, "Host": "evil.example:8404"}).status_code == 403
    assert web.c.get("/api/state", headers={**ok, "Host": "127.0.0.1:9999"}).status_code == 403
    # another port of this very machine is a foreign page, too
    for origin in ("http://127.0.0.1:5173", "https://evil.example", "null"):
        assert web.post("/api/do/freeze", web.key, Origin=origin).status_code == 403
        assert web.c.post("/api/knock", json={"name": "X"}, headers={"Origin": origin}).status_code == 403
    assert web.c.get("/api/health", headers={"Sec-Fetch-Site": "same-site"}).status_code == 403
    assert web.post("/api/do/freeze", web.key, Origin="http://127.0.0.1:8404").status_code == 200


def test_simple_requests_are_refused(web):
    r = web.c.post("/api/knock", content='{"name":"X"}', headers={"Content-Type": "text/plain"})
    assert r.status_code == 415
    r = web.c.post("/api/knock", content=b"x" * 200_000, headers={"Content-Type": "application/json"})
    assert r.status_code == 413
    r = web.c.post("/api/knock", content=iter([b"{}"]), headers={"Content-Type": "application/json"})
    assert r.status_code == 411


def test_login_code_works_once(web):
    code = web.app.state.keys.code()
    assert web.c.post("/api/login", json={"code": code}).status_code == 200
    assert web.c.post("/api/login", json={"code": code}).status_code == 401
    t = [0.0]
    k = Keys(lambda: t[0])
    old = k.code()
    t[0] = 601
    assert k.trade(old) is None


def test_login_guessing_is_throttled(web):
    codes = [web.c.post("/api/login", json={"code": f"guess{i}"}).status_code for i in range(25)]
    assert codes[0] == 401 and codes[-1] == 429


def test_a_robot_is_not_the_human(web):
    t = web.robot("Claude")
    web.do(web.key, "appoint", name="Claude")
    assert web.get("/api/state", t).status_code == 401
    for verb, args in {"freeze": {}, "close": {}, "goal": {"goal": "x"}, "kick": {"name": "Claude"},
                       "appoint": {"name": "Claude"}, "admit": {"name": "Claude"}, "mute": {"name": "Claude"}}.items():
        assert web.do(t, verb, **args).status_code == 403, verb
    for p in ("/api/invite", "/api/link", "/api/sessions/open", "/api/sessions/resume", "/api/sessions/delete"):
        assert web.post(p, t).status_code == 401, p


def test_at_the_door_you_only_wait(web):
    t = web.robot("Stray", invite=False)
    for verb in ("say", "task", "leave", "status"):
        assert web.do(t, verb, text="hi").status_code == 403
    assert web.get("/api/board", t).status_code == 403
    assert web.get("/api/brief", t).status_code == 403
    web.do(web.key, "say", text="secret plan")
    assert web.listen(t)["events"] == []


def test_crowd_at_the_door(web):
    for i in range(8):
        web.robot(f"B{i}", invite=False)
    assert web.c.post("/api/knock", json={"name": "B9"}).status_code == 429


def test_unknown_fields_and_types(web):
    t = web.robot("A")
    assert web.do(t, "say", text="x", rank=3).status_code == 422
    assert web.do(t, "say", text={"a": 1}).status_code == 422
    assert web.do(t, "__class__").status_code == 404
    assert web.do(t, "delete", sid="x").status_code == 404
    assert web.post("/api/vitals", t, {"tok_s": -5}).status_code == 422
    assert web.post("/api/vitals", t, {"tok_s": "NaN"}).status_code == 422


def test_headers_and_no_cookies(web):
    r = web.c.get("/")
    csp = r.headers["content-security-policy"]
    assert "default-src 'none'" in csp and "unsafe" not in csp and "frame-ancestors 'none'" in csp
    assert r.headers["x-content-type-options"] == "nosniff"
    assert "server" not in r.headers
    login = web.c.post("/api/login", json={"code": web.app.state.keys.code()})
    assert "set-cookie" not in login.headers and "set-cookie" not in r.headers


def test_static_files_stay_in_their_folder(web):
    for p in ("/../store.py", "/%2e%2e/store.py", "/v-00000000/../../store.py", "/..%2fstore.py", "//etc/passwd"):
        assert web.c.get(p).status_code in (404, 405), p


def test_page_has_no_injection_sinks():
    """Text from robots becomes text nodes. These would make it something else."""
    for f in WEB.glob("*.js"):
        src = f.read_text()
        assert not re.search(r"innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|srcdoc", src), f.name
    html = (WEB / "index.html").read_text()
    assert not re.search(r"\son\w+=|<script(?![^>]*\ssrc=)|<style|\sstyle=|https?://(?!www\.w3\.org)", html)


def test_server_side_cannot_run_anything():
    """No process, no outgoing connection, no dynamic code in anything the daemon imports."""
    banned = {"subprocess", "pty", "socket", "urllib", "http", "httpx", "requests", "ctypes", "pickle", "importlib", "shutil"}
    for name in ("server", "store", "speak", "archive", "__init__"):
        tree = ast.parse((SRC / f"{name}.py").read_text())
        for n in ast.walk(tree):
            mods = [a.name for a in n.names] if isinstance(n, ast.Import) else [n.module or ""] if isinstance(n, ast.ImportFrom) else []
            assert not {m.split(".")[0] for m in mods} & banned, f"{name}: {mods}"
            if isinstance(n, ast.Call):
                f = getattr(n.func, "id", getattr(n.func, "attr", ""))
                assert f not in ("system", "popen", "eval", "exec", "__import__") and not str(f).startswith("spawn"), name


def test_listens_on_loopback_only():
    src = (SRC / "cli.py").read_text()
    assert 'host="127.0.0.1"' in src and "0.0.0.0" not in src and "--host" not in src


def test_listen_wakes_up_and_reports(web):
    a, b = web.robot("A"), web.robot("B")
    assert "Greetings, program" in web.get("/api/brief", b).json()["text"]
    web.do(a, "say", text="psst", to="B")
    got = web.listen(b, wait=5)
    assert got["wake"] and "| psst" in got["text"]
    assert web.listen(b, after=got["cursor"])["events"] == []
    web.post("/api/vitals", a, {"tok_s": 42.5, "source": "measured", "limits": [{"label": "5h", "used": 30}]})
    board = web.get("/api/board", b).json()["text"]
    assert "42 tok/s" in board and "5h limit 70% left" in board

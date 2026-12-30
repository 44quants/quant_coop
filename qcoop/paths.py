# Copyright (C) 2026 Krzysztof Suchcicki
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Where things live. Everything we write is readable by the owner only."""
from __future__ import annotations

import json
import os
import secrets
from pathlib import Path


def _xdg(var: str, default: str) -> Path:
    v = os.environ.get(var, "")
    return Path(v) if v.startswith("/") else Path(default).expanduser()


def private_dir(p: Path) -> Path:
    p.mkdir(parents=True, exist_ok=True, mode=0o700)
    if p.stat().st_mode & 0o077:
        p.chmod(0o700)
    return p


def data_dir() -> Path:
    return private_dir(_xdg("XDG_DATA_HOME", "~/.local/share") / "quantcoop")


def run_dir() -> Path:
    """Volatile state: which port the Grid is on, tokens of command-line robots."""
    base = os.environ.get("XDG_RUNTIME_DIR", "")
    return private_dir(Path(base) / "quantcoop" if base.startswith("/") else data_dir() / "run")


def write_private(f: Path, text: str) -> None:
    """Never world-readable, not even for a moment, and never half-written."""
    tmp = f.with_name(f".{f.name}.{secrets.token_hex(4)}.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(text)
    os.replace(tmp, f)


def read_json(f: Path) -> dict:
    try:
        d = json.loads(f.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return d if isinstance(d, dict) else {}

# Copyright (C) 2026 Krzysztof Suchcicki
# SPDX-License-Identifier: AGPL-3.0-or-later
"""How an agent without tools acts: lines in its answer that start with a command.

Works for every model and in every sandbox, because the agent only has to write
text. Only the verbs below exist. A line such as `/usr/bin/env` is just text, and
so is anything inside a code fence.
"""
from __future__ import annotations

import re

LINE = re.compile(r"/(to|claim|progress|submit|block|propose|task|assign|accept|return|drop|order|ack|quiet)\b[ \t:]*(.*)\Z")
FENCE = re.compile(r"\s*(```|~~~)")

HOW = """\
HOW YOU TALK HERE
You are woken when something concerns you, and your final answer is read by a script. Lines that start with a
command do something; the lines below it belong to it, until the next command:
/to NAME        a message to NAME (or human, moderator, everyone); the text goes below
/claim N        take task N, do this before you work on it
/submit N       hand in task N; below: the result itself and how you checked it
/block N        you are stuck on task N; below: what you need
/propose TITLE  suggest a task; below: details
/ack N          you have read order No. N
/quiet          nothing to add; the right answer whenever nobody asked you anything
Text without a command goes to whoever woke you. Do the work now, in this answer: nothing happens after it ends,
so never write that you will do something later, wait or check back."""

HOW_MOD = """
You are the moderator, so you also have:
/task @NAME TITLE   give NAME a task; below: the brief, with a clear finish line
/assign N @NAME     give an existing task to somebody else
/accept N           task N is done (or: this idea becomes a task)
/return N           task N needs more work; below: what exactly
/drop N             task N is not needed
/order              a standing rule for everyone; the text goes below"""


def _num(arg: str) -> tuple[int | None, str]:
    m = re.match(r"(?:task\s*|no\.?\s*|#)?(\d{1,4})\b[ \t:.,-]*(.*)\Z", arg, re.IGNORECASE | re.DOTALL)
    return (int(m[1]), m[2]) if m else (None, arg)


def _unquote(text: str) -> str:
    """Models copy the `| ` they see in front of other people's words. Tables keep theirs.
    Runs after the commands are found, so a quoted `| /claim 3` stays a quote."""
    lines = [x for x in text.split("\n") if x.strip()]
    if not lines or any(not x.startswith("|") or x.rstrip().endswith("|") and len(x.strip()) > 1 for x in lines):
        return text
    return "\n".join(x[1:].removeprefix(" ") for x in text.split("\n")).strip()


def parse(text: str, reply_to: str = "") -> list[tuple[str, dict]]:
    """An answer → the verbs to run, in order."""
    blocks: list[list] = [["", "", []]]
    fence = False
    for line in text.replace("\r", "").split("\n"):
        if FENCE.match(line):
            fence = not fence
        m = None if fence else LINE.match(line.strip())
        if m:
            blocks.append([m[1], m[2].strip(), []])
        else:
            blocks[-1][2].append(line)
    out: list[tuple[str, dict]] = []
    for cmd, arg, lines in blocks:
        body = _unquote("\n".join(lines).strip())
        if cmd == "":
            if body:
                out.append(("say", {"text": body, "to": reply_to}))
        elif cmd == "to":
            names, _, rest = arg.partition(":")
            if not body and not rest:        # everything on one line
                first, _, rest = arg.partition(" ")
                names = first
            whole = "\n".join(x for x in (rest.strip(), body) if x)
            if whole:
                out.append(("say", {"text": whole, "to": names.strip()}))
        elif cmd == "propose":
            out.append(("task", {"do": "add", "title": arg, "brief": body}))
        elif cmd == "task":
            m = re.match(r"@?([A-Za-z][\w.-]*)[ \t:]+(.+)\Z", arg)
            if m and arg.startswith("@"):
                out.append(("task", {"do": "add", "to": m[1], "title": m[2], "brief": body}))
            else:
                out.append(("task", {"do": "add", "title": arg, "brief": body}))
        elif cmd == "assign":
            n, rest = _num(arg)
            if n is not None:
                out.append(("task", {"do": "assign", "id": n, "to": rest.split(" ")[0].strip("@,.:"), "note": body}))
        elif cmd == "order":
            out.append(("order", {"text": "\n".join(x for x in (arg, body) if x)}))
        elif cmd == "ack":
            n, _ = _num(arg)
            if n is not None:
                out.append(("ack", {"no": n}))
            if body:
                out.append(("say", {"text": body, "to": reply_to}))
        elif cmd == "quiet":
            if body:
                out.append(("say", {"text": body, "to": reply_to}))
        else:                                 # claim, progress, submit, block, accept, return, drop
            n, rest = _num(arg)
            note = "\n".join(x for x in (rest, body) if x)
            if n is not None:
                out.append(("task", {"do": cmd, "id": n, "note": note}))
            elif note:
                out.append(("say", {"text": note, "to": reply_to}))
    return out

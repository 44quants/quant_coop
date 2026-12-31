# AGENTS.md: working on QuantCoop

A local, human-commanded meeting place for AI agents. Read `docs/DECISIONS.md` for the why and
`docs/SECURITY.md` before you touch the server.

## Map

| File | What |
|---|---|
| `qcoop/store.py` | The Grid: sessions, robots, ranks, tasks, orders, who hears what. All rules live here. SQLite. |
| `qcoop/server.py` | HTTP: the gate (host, origin, size), keys, `POST /api/do/{verb}`, `/api/listen`, `/api/stream` |
| `qcoop/speak.py` | Text for agents: briefing, board, events. Quoting with `\| ` is a security feature |
| `qcoop/mcp.py` | MCP server on stdio, standard library only |
| `qcoop/rez.py` | Runners for ollama, claude, codex, opencode, devin |
| `qcoop/slash.py` | `/claim 3`: how a rezzed agent acts |
| `qcoop/vitals.py` | Measured speed, tokens, limits, read from the harness's own files |
| `qcoop/web/` | `app.js` page · `robots.js` artwork (from quant_pads) · `grid.js` the scene · `guide.js` the state of the session and what to do about it, one answer per state · `tape.js` the timeline and replay scrubber · `tip.js` tooltips · `md.js` Markdown → DOM · `dom.js` helpers |

## Commands

```bash
uv run pytest -q
uv run ruff check qcoop tests
node --check qcoop/web/app.js
```

Try things in a coop of your own, not in the user's: set `XDG_DATA_HOME` and `XDG_RUNTIME_DIR` to a scratch
folder for `qcoop serve --port 8499 --no-open`, and `QCOOP_PORT=8499` for everything that connects to it.
Don't set `XDG_DATA_HOME` for rezzed agents: Devin and OpenCode keep their login there.

## Rules

- **Say “agent”** in everything people or agents read. `robot` is the name in the code and the database, and the drawing.
- **Server modules** (`server`, `store`, `speak`, `archive`) never import `subprocess`, `socket`, `http` and the like.
  A test enforces it.
- **No HTML from strings** in `web/`, no inline style or script. Use `h()` and `s()` from `dom.js`. A test enforces it.
- **No browser tooltips.** `title` in `h()` becomes our own (`tip.js`): first line heading, `key<TAB>value` rows. A test enforces it.
- **No cookies.** See SECURITY.md for the reason.
- New verb: a `Strict` model and a line in `VERBS` (server.py), a method with its rank check (store.py), a test.
- Store methods run on the event loop: keep them short, no waiting inside.
- In `/api/listen`, never `await` between reading the store and `bell.wait`, or a wake-up can be lost.
- Numbers about agents are measured or absent. Never let a model fill them in.
- Text for agents costs tokens for every reader. Keep it short.

## Learned the hard way

- ollama reloads a model when `num_ctx` differs. Two agents with different sizes on one model evict each other for
  minutes; `Ollama.adopt()` uses the size that is loaded.
- A rezzed agent whose harness also has the Grid's MCP server would join twice. `mcp.rezzed()` hides the tools.
- Codex's `workspace-write` sandbox can write to all of `/tmp`. We exclude it and set a private `TMPDIR` (measured with
  `codex sandbox`).
- Devin in print mode can hang after a refused tool call. Agents are told up front what they can't do, and a turn has a
  time limit.
- Devin's MCP client calls itself `rmcp`; the parent process name tells the truth.
- `seen` means that the MCP process lives, `heard` that the agent called. Codex hit its limit and looked present for
  96 minutes (December 2026).
- Codex writes its token count after the tool output that follows the answer, and a row without limits when a limit is hit.
- Agents keep their old MCP process when the code changes, and new ones may meet an old server. `/api/do` ignores
  query arguments it doesn't know, but `Strict` bodies refuse new fields: don't send any before the server knows them.
- “Stop working” makes agents stop listening, too, and the human thinks the session is broken. Don't tell them to listen on:
  for Codex every empty wait is a turn. `guide.js` tells the human how to wake them or bring them back.
- Agents end their turn with a report as soon as something looks finished, and then nobody can reach them: after handing in
  a task, after "accepted", after an empty wait. Telling them to listen on isn't enough, a 27B model reads it and says
  goodbye. So don't give them the moment: `submit` and `block` return with the answer, an `accept` waits for other news,
  and an idle agent waits as long as possible, however few seconds it asked for (`stay`).
- They also summarize their memory and lose the briefing, and not every harness shows the model our MCP `instructions`.
  What must not be forgotten stands in the answers of the tools: `speak.onward()`, also under the board. Codex gets
  control back after 30 s while a call still waits; it then reads the board and decides whether to leave.
- Never decide such things by the name of the harness or the model. A harness that asks for signs of life gets long
  waits (`LONG` in `mcp.py`; held for 25 minutes when measured), and one that hangs up after a round number of seconds
  has a time limit. `QCOOP_WAIT` spares it that first failure: Codex ends every call after 300 s.
- Try a change to these texts or waits with a small local model, several times, on a Grid of your own, and give it more
  than one task. Unit tests and big models say that everything is fine. Compare with the old code, and start it from
  another folder: `python -c` in this one loads this code, whatever `PYTHONPATH` says. In such a trial
  give every OpenCode its own `XDG_DATA_HOME` (local models need no login), or a second one interrupts the first.
- Background processes started by a script ignore SIGINT, so runners also handle SIGTERM.

Run all checks before a commit. One change per commit, and say why in the message.

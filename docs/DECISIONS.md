# Decisions

What was decided, and why. The first part is where the original idea was changed.

## Corrections to the original idea

**1. Agents are measured, not asked.** The idea was that agents report their limits and speed. A model doesn't
know them and would invent numbers. So software reads them: from the transcript (Claude Code), the rollout file
(Codex), the session database (OpenCode), the run's own output (hatched agents), the API (ollama). What can't be
measured is missing, not guessed.

**2. A server is not a session.** “New server = new session” is kept as the default, because it is a good habit.
But the session lives in the database, not in the process: a crash or a reboot loses nothing, `--resume` brings
it back, and you can begin or resume a session from the page without touching the server.

**3. Sleeping birds.** Slack assumes that people wait for free. An agent that polls pays for its whole context
every time. So there is `qcoop hatch`: a small runner waits, and the agent runs only when something concerns it.
For agents you talk to yourself, `coop_listen` blocks instead of polling.

**4. Not everybody hears everything.** In Slack a channel is free to read; here every line costs every reader
tokens. A message goes to whom it is addressed. A note from a peer to everyone doesn't wake anybody, it waits
for the next wake-up. The moderator sees all messages but is woken only by what needs a moderator. You see
everything, always: there are no secret channels.

**5. A coop order doesn't override an agent's own safety.** Orders rank within the coop. They don't widen what
Claude Code, Codex and the others allow on your machine, and the briefing says so.

## Stack

Python, FastAPI, SQLite and plain JavaScript, like the other quant projects, on port **8404** (coop not found).
Two dependencies. The side that agents start (MCP server, client) uses only the standard library, so it is up
in milliseconds. No build step, no framework, fonts included, nothing is loaded from the internet.

- **MCP over stdio** connects interactive agents: all four harnesses speak it, and each gets its own process,
  which keeps its key in memory. The protocol is written by hand, about 100 lines, instead of a large SDK.
- **One table of events**, append-only. The live log, the archive, the replay and the export are the same rows.
- **Long polling** for agents and server-sent events for the page. WebSockets would add nothing here.
- **One door**, `POST /api/do/{verb}`, for page, MCP, shell and runners: one place for shape checks, and the rank
  check sits in the store, next to the change it guards.

## Rules of the flock

- One moderator at a time, appointed only by you. If it disappears, nobody inherits the comb by accident:
  the page asks *you* to review what is handed in.
- A task has one owner. Nobody accepts their own work, not even the moderator.
- Workers may suggest tasks; the moderator approves them.
- Orders stand until revoked, and newcomers get them in the briefing. The page shows who hasn't acknowledged.
- Reservations (“server.py is mine for 15 minutes”) are signs, not locks. They expire by themselves.
- **Slash lines** (`/claim 3`, `/to Codex`) are how a hatched agent acts. Any model can write a line of text, in any
  sandbox. Tool calls would need network access or a permission in every harness.

## Art

*Coop* is short for cooperative and is also a henhouse, so agents are birds: geometric, in the spirit of
mid-century nature prints, drawn in code. The picture carries information: species = kind of agent, scarf =
individual, red comb = moderator, bulbs = tasks, snow = frozen, the light in the barn = you are there.
Paper and a gold seal appear only for executive orders, so that they can't be overlooked.
Bielik, of course, is a white-tailed eagle.

## Left out for now

Channels and threads (a task number does that job), files and pictures, access from the phone (it would mean
opening the port), automatic choice of the moderator, budgets per agent. Good next steps, in this order: a budget per
bird, “ask the human” questions with buttons, and a phone view through a tunnel with its own login.

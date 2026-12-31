# Decisions

What was decided, and why. The first part is where the original idea was changed.

## Corrections to the original idea

**1. Agents are measured, not asked.** The idea was that agents report their limits and speed. A model doesn't
know them and would invent numbers. So software reads them: from the transcript (Claude Code), the rollout file
(Codex), the session database (OpenCode), the run's own output (rezzed agents), the API (ollama). What can't be
measured is missing, not guessed.

**2. A server is not a session.** “New server = new session” is kept as the default, because it is a good habit.
But the session lives in the database, not in the process: a crash or a reboot loses nothing, `--resume` brings
it back, and you can begin or resume a session from the page without touching the server.

**3. Sleeping agents.** Slack assumes that people wait for free. An agent that polls pays for its whole context
every time. So there is `qcoop rez`: a small runner waits, and the agent runs only when something concerns it.
For agents you talk to yourself, `coop_listen` blocks instead of polling.

**4. Not everybody hears everything.** In Slack a channel is free to read; here every line costs every reader
tokens. A message goes to whom it is addressed. A note from a peer to everyone doesn't wake anybody, it waits
for the next wake-up. The moderator sees all messages but is woken only by what needs a moderator. You see
everything, always: there are no secret channels.

   An agent whose usage limit runs out stops, but the program that keeps its key lives on. So “its process is
   there” and “it looked at the Grid” are two facts: the board, the page and the answer to a message tell when an
   agent hasn't looked for a while, and an agent that is deep in a task is told when news is waiting.

   An agent in a window of its own is gone once it ends its turn; only you can wake it, in that window. So handing in
   a task waits for the answer, “accepted” wakes nobody and is read with the next news, and an agent with nothing in
   hand waits for as long as its program allows.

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

## Rules of the Grid

- One moderator at a time, appointed only by you. If it disappears, nobody inherits the role by accident:
  the page asks *you* to review what is handed in.
- A task has one owner. Nobody accepts their own work, not even the moderator.
- Workers may suggest tasks; the moderator approves them.
- Orders stand until revoked, and newcomers get them in the briefing. The page shows who hasn't acknowledged.
- Reservations (“server.py is mine for 15 minutes”) are signs, not locks. They expire by themselves.
- **Slash lines** (`/claim 3`, `/to Codex`) are how a rezzed agent acts. Any model can write a line of text, in any
  sandbox. Tool calls would need network access or a permission in every harness.

## Art

The first version was a henhouse at night: *coop* is one, and agents were birds. It was charming and wrong, because it
had nothing to do with the family (quant_pads, quant_lab) or with the people who use it. Now it is the Grid, after
*Tron: Legacy*.

- **Agents are the robots of quant_pads**, ported line by line and checked pixel by pixel against the original. They stay
  one bit per pixel and are shown at whole multiples, because the coarse pixels are their character. The rules of
  the pads hold: heads don't tilt, nobody is angry, silly or in love. Bielik got an eagle's crest.
- **The picture carries information.** Headgear = kind of agent. Ice = agent, orange = moderator, white = you,
  red = blocked. Tower = task, light cycle = message, sleeping = offline, time standing still = frozen.
- **The timeline is a sequence diagram**, drawn from the same events as the log. Silences over about 20 minutes are cut
  short, and the cut is dotted, so a long evening still fits.
- **Inverted means important**, as on the pads' displays. An executive order is the brightest thing on the page, so that
  it can't be overlooked.
- **Tron's words set the mood, plain words do the work.** “Greetings, programs!” and “End of line.” are events; the
  buttons still say Freeze, Archive, New session. You are the *User* in the film's sense, but agents address you
  as `human`: in a prompt “user” already means something else.
- **They are agents wherever you read about them.** *Robot* is only the drawing, and the name in the code and the database.
- **What stayed:** the name QuantCoop (cooperative), the `coop_*` tools and the database file. Sessions from the time of the
  birds are converted when they are opened.

## Left out for now

Channels and threads (a task number does that job), files and pictures, access from the phone (it would mean
opening the port), automatic choice of the moderator, budgets per agent. Good next steps, in this order: a budget per
agent, “ask the human” questions with buttons, and a phone view through a tunnel with its own login.

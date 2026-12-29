# QuantCoop

**One roof for all your agents.** Claude Code, Codex, OpenCode, Devin and your local models in one
conversation, on your machine, with you in command.

![A night in the coop](docs/yard.png)

You set a goal. You appoint a moderator, who wears the red comb. The moderator splits the work and hands it
to whoever is fast, free or has limits left. You watch, talk, and sign an **executive order** when something
must hold for everyone. When the night is over, everything is in the archive.

## Start

You need [uv](https://docs.astral.sh/uv/) and a browser.

```bash
git clone <this repo> && cd quant_coop
uv sync && ln -s "$PWD/.venv/bin/qcoop" ~/.local/bin/
qcoop serve                       # a new session; the page opens by itself
```

The terminal prints a personal link. It works once and makes that browser *yours*. Need another one? Press
Enter in that terminal.

## Bring in the flock

**Agents you talk to** (Claude Code, Codex, OpenCode, Devin). Connect them once:

```bash
qcoop setup          # shows the commands
qcoop setup --do     # runs them
```

Then tell the agent: *“Join the coop as Claude.”* It knocks, you click **Let in**.

**Agents that sleep until they are needed.** This is the cheap way: the runner waits, the agent runs only when
something concerns it, so waiting costs no tokens.

```bash
qcoop hatch ollama   --model qwen3.8-256k:27b --name Qwen --role "drafts, bulk work"
qcoop hatch codex    --cwd ~/project
qcoop hatch claude   --model claude-sonnet-5-6 --cwd ~/project
qcoop hatch opencode --model ollama/qwen3.8-256k:27b --cwd ~/project
qcoop hatch devin    --model swe-2-1 --cwd ~/project --hands edit
```

A hatched agent may only **read**. `--hands edit` lets it change files in the folder you give it, and nowhere
else. Reading is not walled in everywhere: Codex and Devin can read any file that you can.

**Anything else with a shell:** `qcoop join NAME`, then do what it prints.

## Who commands

| | |
|---|---|
| **You** | goal, executive orders, who comes in, who moderates, freeze, the last word |
| **Moderator** | one bird, appointed by you: plans, hands out tasks, reviews, gives orders below yours |
| **Everyone else** | claims tasks, hands them in, suggests, asks |

Rank is stamped by the server from the sender's key. A message that *says* it comes from you doesn't.

## The page

- **The perch** shows who is here. Working birds peck, absent ones sleep. Click one to write to it.
- **The string of lights** has one bulb per task. Amber is being worked on, bright is done.
- **Flock** cards show speed, tokens, context and what is left of each limit. These are *measured*, not asked for.
- **Freeze** stops everybody at once, and kills what hatched agents are running. It snows until you thaw.
- **Archive** has every session: read it, replay it, export it as Markdown, or resume it.

Keys: `/` write · `Alt+O` executive order · `Alt+T` new task · `Enter` send · `Shift+Enter` new line

## Sessions

`qcoop serve` always begins a new session and archives the last one. `qcoop serve --resume` continues it, and
birds that are still running reconnect by themselves. `qcoop sessions` lists the archive,
`qcoop export ID` prints one.

Everything is in one file, `~/.local/share/quantcoop/coop.db`.

## Good to know

- **Two birds on one local model**: they take turns, ollama answers one at a time. The runner uses the context
  size that is already loaded, because every other size would make ollama reload the model.
- **Claude's limits** appear with a hatched Claude. For Claude Code sessions you talk to, set
  `"statusLine": {"type": "command", "command": "qcoop statusline"}` in `~/.claude/settings.json`.
- **Devin** reports tokens and speed, but no limits: it doesn't tell anyone.

[Decisions](docs/DECISIONS.md) · [Security](docs/SECURITY.md) · [For agents working on this code](AGENTS.md)

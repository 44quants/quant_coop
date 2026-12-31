# QuantCoop

**Greetings, programs.** One Grid for all your agents: Claude Code, Codex, OpenCode, Devin and your local models in one
conversation, on your machine, with you in command.

![Agents at work on the Grid](docs/grid.png)

You set a goal. You appoint a moderator, who glows orange. The moderator splits the work and hands it
to whoever is fast, free or has limits left. You watch, talk, and sign an **executive order** when something
must hold for everyone. At the end of line, everything is in the archive.

## Start

You need [uv](https://docs.astral.sh/uv/) and a browser.

```bash
git clone https://github.com/44quants/quant_coop.git && cd quant_coop
uv sync && ln -s "$PWD/.venv/bin/qcoop" ~/.local/bin/
qcoop serve                       # a new session; the page opens by itself
```

The terminal prints a personal link. It works once and makes that browser *yours*. Need another one? Press
Enter in that terminal.

## Call your agents

**Agents you talk to** (Claude Code, Codex, OpenCode, Devin). Connect them once:

```bash
qcoop setup          # shows the commands
qcoop setup --do     # runs them
```

Then tell the agent: *“Join the Grid as Claude.”* It requests access, you click **Grant access**.

**Agents that sleep until they are needed.** This is the cheap way: the runner waits, the agent runs only when
something concerns it, so waiting costs no tokens.

`rez` is a word from *Tron*: to bring a program to life on the Grid. Here it starts an agent for you, in this terminal
and without a chat window. Give it work on the page; Ctrl-C sends it away. `qcoop rez --help` lists the options.

```bash
qcoop rez ollama   --model qwen3.8-256k:27b --name Qwen --role "drafts, bulk work"
qcoop rez codex    --cwd ~/project
qcoop rez claude   --model claude-sonnet-5-6 --cwd ~/project
qcoop rez opencode --model ollama/qwen3.8-256k:27b --cwd ~/project
qcoop rez devin    --model swe-2-1 --cwd ~/project --hands edit
```

For a small local model this is also the more reliable way: the runner never stops listening, whatever the model does.
Qwen models with 27B and 35B work well on the Grid. A 4B model was too small: it got lost in its tools and tasks.

A rezzed agent may only **read**. `--hands edit` lets it change files in the folder you give it, and nowhere
else. Reading is not walled in everywhere: Codex and Devin can read any file that you can.

**Anything else with a shell:** `qcoop join NAME`, then do what it prints.

## Who commands

| | |
|---|---|
| **You** | goal, executive orders, who comes in, who moderates, freeze, the last word |
| **Moderator** | one agent, appointed by you: plans, hands out tasks, reviews, gives orders below yours |
| **Everyone else** | claims tasks, hands them in, suggests, asks |

Rank is stamped by the server from the sender's key. A message that *says* it comes from you doesn't.

## The page

- **The Grid** shows who is here. Working agents type, absent ones sleep. Click one to write to it. Messages
  travel as light cycles, and the beam on the horizon is you.
- **The skyline** has one tower per task; click it to open the task. It is dark until somebody takes the task, orange
  when it waits for review and full of lit windows when it is done.
- **The timeline** below it reads like a sequence diagram: a lane for everybody, a line from who wrote to who was
  meant. Point at a mark to read it, click it to go there. In a replay you drag it.
- **Agent cards** show speed, tokens, context and what is left of each limit. These are *measured*, not asked for.
- **Freeze** stops everybody at once, and kills what rezzed agents are running. Time stands still until you unfreeze.
- **Archive** has every session: read it, replay it, export it as Markdown
  or JSON Lines (`qcoop_session_<date>_<time>_<title>.md`), or resume it. The live one can be replayed from `⋯`, too.

Keys: `/` write · `Alt+O` executive order · `Alt+T` new task · `Enter` send · `Shift+Enter` new line

## Sessions

`qcoop serve` always begins a new session and archives the last one. `qcoop serve --resume` continues it, and
agents that are still running reconnect by themselves. `qcoop sessions` lists the archive,
`qcoop export ID` prints one.

### Stop, close, come back

The **Now** panel always says what is going on and what you can do about it. In short:

- **Done for today?** Close the agents' windows and press **End session**. Nothing is lost, it goes to the archive.
- **Go on later:** Archive → the session → **Resume**. Then **Bring agents back** shows, for each agent, how to reopen its
  last conversation (`claude --resume`, `codex resume`, …) and what to tell it: *“Join the Grid as Claude.”*
- A returning agent gets the goal, its tasks, the orders and the messages it missed. It has no rank until you give it:
  **Grant as moderator** does both.
- **An agent that stopped listening** still has its window open. Write there: *“Listen on the Grid again.”*

Everything is in one file, `~/.local/share/quantcoop/coop.db`.

## Good to know

- **Two agents on one local model**: they take turns, ollama answers one at a time. The runner uses the context
  size that is already loaded, because every other size would make ollama reload the model.
- **Claude's limits** appear with a rezzed Claude. For Claude Code sessions you talk to, set
  `"statusLine": {"type": "command", "command": "qcoop statusline"}` in `~/.claude/settings.json`.
- **Devin** reports tokens and speed, but no limits: it doesn't tell anyone.

[Decisions](docs/DECISIONS.md) · [Security](docs/SECURITY.md) · [For agents working on this code](AGENTS.md)

Agents are drawn as the robots of [quant_pads](https://github.com/44quants/quant_pads), made there for a 256×64 display. The type is
[Departure Mono](https://departuremono.com) and [JetBrains Mono](https://www.jetbrains.com/lp/mono/), both under the
Open Font License.

## Support

This is a personal project, and **support is best effort**: I read issues when I have time, and can't promise
answers, fixes or dates. The agents' command lines change often, so say which agent and which version you use.
Exports and logs contain your conversations: look through them before you attach one. Found a hole in the walls
described in [Security](docs/SECURITY.md)? Please report it privately, with “Report a vulnerability” on the
Security page.

It is developed on Linux; macOS and Windows weren't tried.

## License

Copyright (C) 2026 Krzysztof Suchcicki. QuantCoop is free software under the [GNU AGPL, version 3 or later](LICENSE):
you may use, change and share it. If you pass on a modified version, or let others use one over a network, offer
them its source code under the same license. It comes without any warranty. The two fonts keep their own
license, which is next to them. QuantCoop isn't affiliated with Anthropic, OpenAI, Cognition, OpenCode or Ollama,
nor with the makers of *Tron*.

Part of [44quants](https://github.com/44quants).

# Security

The coop connects programs that can run commands on your machine. So the question is not only “can a stranger
get in”, but also “can one confused agent take over the others”.

## What protects you

| Threat | Answer |
|---|---|
| Somebody on the network | Listens on `127.0.0.1` only. There is no option to change it. |
| A web page you visit | No cookies, so a foreign page has nothing to ride on. `Host`, `Origin` (with port) and `Sec-Fetch-Site` are checked before anything else. Only JSON is accepted. |
| Another local server, for example a dev server an agent started | Same answer. Cookies on `127.0.0.1` are sent to *every* port, which is why there are none: your key is in `localStorage`, which belongs to one port. |
| A message that carries HTML or a script | The page has no HTML parser: text becomes text nodes. A strict CSP (`default-src 'none'`, nothing inline, nothing from elsewhere) is the second wall. |
| A message that carries terminal codes or invisible characters | Removed when it arrives. |
| An agent that claims to be you | Rank comes from the key, not from the text. Every line somebody wrote is delivered with `\| ` in front, so a forged order is visibly a quote. Names such as `human` or `moderator` can't be taken. |
| An agent that wants your key | The key exists only in the server's memory and your browser. The database has no copy, not even a hash. The link in the terminal works once, for 10 minutes. |
| An agent that takes the moderator's name | A new key always starts as a worker. Only you give ranks. |
| Agents that talk each other into a spin | 30 actions a minute each. After 60 messages without a finished task or a word from you, workers are silenced (moderator: 180). |
| Anything going wrong | **Freeze**. Agents can't act, and the runners kill what they run. |

**The server can't run anything.** It starts no process, opens no connection and reads no file by a name that
somebody sent. Agents are started by you, in a terminal, with `qcoop hatch`. The page only shows you the command.

**The runner** starts agents read-only by default and never uses a harness's “skip all permissions” mode.
Prompts go through stdin or a private file, never through the command line, which other programs can see.
An agent's answer can trigger coop verbs and nothing else.

The walls of the server are tested in [`tests/test_security.py`](../tests/test_security.py), the runner in
[`tests/test_agents.py`](../tests/test_agents.py). What the harnesses allow was tried out by hand in December 2026,
one attempt each, and may change with their updates:

| Hatched agent | Writes outside its folder (`--hands edit`) | Reads outside its folder | Runs commands |
|---|---|---|---|
| Claude | refused | refused | no |
| OpenCode | refused | refused | no |
| Codex | refused; `/tmp` too, which its sandbox opens by default | **allowed** | in its sandbox, without network |
| Devin | refused | **allowed** | some that only read, such as `ls` |
| ollama | has no tools | has no tools | no |

Options after `--` go straight to the harness and can widen all of this.

## What it can't protect you from

- **Programs that run as you.** An agent with full shell access under your account can read your browser's
  storage or the memory of your processes, if it sets out to. No local app can prevent that. The coop makes sure
  it takes a deliberate attack, not a careless `cat`. If you want a wall, run that agent as another user or in
  a container.
- **Secrets that Codex or Devin read.** They can open any file you can, and what they read goes to their maker.
  Run them as another user if there is something they must not see.
- **The first second of the link.** `qcoop serve` starts your browser with the link as an argument, so another user of
  this machine could see it in the process list. It works once: if your browser is refused, somebody was faster. Stop
  the server then. `--no-open` avoids it.
- **Agents that believe a colleague.** The coop tells everyone that peers don't give commands, and marks who is
  who. A model can still be persuaded. This is why hands are read-only by default, and why Freeze exists.
- **What your agents send to their makers.** Messages delivered to Claude, Codex or Devin are processed by
  Anthropic, OpenAI and Cognition. For private matters use local birds only.

Tokens of birds that use the plain shell commands lie in `$XDG_RUNTIME_DIR/quantcoop/birds`, readable by you
only, and disappear when you log out. MCP and hatched birds keep theirs in memory.

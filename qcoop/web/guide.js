/* What is going on, what does it mean, and what can you do about it? One answer for every state a session
   can be in, the most pressing first. Pure functions over what the server sent: tests/test_web.py asks
   them about each state. app.js draws the answer and knows what the acts do. */
"use strict";

const MOD = 2, DEAF = 300;
const clock = (ts, now) => { const d = new Date(ts * 1000), same = d.toDateString() === new Date(now * 1000).toDateString(); return (same ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + ", ") + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); };
export const names = (l) => { const n = l.map((x) => x.name || x); return n.length < 2 ? n.join("") : n.slice(0, -1).join(", ") + " and " + n.at(-1); };
const are = (l) => l.length === 1 ? "is" : "are";

/* online, but it hasn't looked at the Grid for a while and isn't waiting for news */
export const deaf = (b, now) => !b.away && !b.ears && !!b.heard && now - b.heard > DEAF;
/* who led last. A returning agent has lost the role: only you give it */
export const leader = (events) => events.findLast((e) => e.kind === "rank")?.data.robot || "";

export function advise(v, now, { ro = false, cut = null } = {}) {
  const say = (tone, title, text, acts = [], more = {}) => ({ tone, title, text, acts, ...more });
  if (ro && cut !== null) return say("calm", "Replay", "A recording. Nothing here reaches the agents.");
  if (ro) return say("calm", "In the archive", "Nobody works in this session. Read it, replay it or export it. To go on with it, resume it, then bring the agents back.", ["resume"]);

  const here = v.crew.filter((b) => b.state === "in"), on = here.filter((b) => !b.away), off = here.filter((b) => b.away), door = v.crew.filter((b) => b.state === "knocking"), past = v.crew.filter((b) => b.state === "out");
  const tasks = v.tasks.filter((t) => t.state !== "dropped" && t.state !== "idea"), left = tasks.filter((t) => t.state !== "done"), done = tasks.length > 0 && !left.length;
  const boss = on.find((b) => b.rank === MOD), finished = tasks.length === 1 ? "The task is done" : `All ${tasks.length} tasks are done`;

  if (v.session.state === "closed") return say("calm", "Session ended", `Everything is saved in the archive. ${on.length ? "You can close the agents' windows." : "Nothing runs, nothing costs tokens."} Pick it up again whenever you like.`, ["new", "reopen"]);
  if (v.session.state === "frozen") return say("warn", "Frozen", on.length ? "Every agent has stopped and waits for you." : "Nobody may work until you unfreeze it, and no agent is online.", ["thaw"]);
  if (door.length) return say("warn", `${names(door)} ${door.length === 1 ? "wants" : "want"} to come in`, "Nobody gets in without you. Answer below the conversation.", door.length > 1 ? ["admit"] : []);

  const hand = left.find((t) => t.state === "review" && (!boss || t.owner === boss.name));
  if (hand && here.length) return say("warn", "Your review is needed", `${hand.owner || "Somebody"} handed in task ${hand.id}, and there is no moderator who could check it.`, ["task"], { task: hand.id });

  if (!here.length && !past.length) return v.session.goal ? say("warn", "Call your agents", "Step 2 of 3. The goal is set. Now bring in the agents that should work on it.", ["invite"])
    : say("warn", "Set the goal", "Step 1 of 3. What should exist in the end, and how will you know it is good?", ["goal"]);
  if (!on.length) {
    const seen = Math.max(0, ...off.map((b) => b.seen || 0)), state = done ? `${finished}, so you can end the session. It can be resumed any time.` : left.length ? `${left.length} of ${tasks.length} tasks ${left.length === 1 ? "is" : "are"} not finished.` : "";
    return say(done ? "ok" : "warn", off.length ? (off.length === 1 ? `${off[0].name} is offline` : "All agents are offline") : "Every agent has left", [`Nobody works, nothing costs tokens${seen ? ` (last sign of life ${clock(seen, now)})` : ""}.`, state].filter(Boolean).join(" "), done ? ["end", "back"] : ["back", "end"]);
  }

  const busy = on.filter((b) => b.status === "working"), mute = on.filter((b) => deaf(b, now) && b.status !== "working"), stuck = left.find((t) => t.state === "blocked"), away = off.length ? ` ${names(off)} ${are(off)} offline.` : "";
  if (stuck && !boss) return say("warn", `Task ${stuck.id} is stuck`, `${stuck.owner || "Its owner"} needs help, and there is no moderator to ask.`, ["task"], { task: stuck.id });
  if (done) return say("ok", finished, mute.length === on.length ? "The agents have stopped listening. End the session, or wake them in their own windows for more work." : "Add more, or end the session. It stays in the archive and can be resumed.", mute.length === on.length ? ["end", "wake"] : ["end", "replay"]);
  const lost = busy.filter((b) => !b.ears && b.heard && now - b.heard > 1800);
  if (lost.length && lost.length === busy.length) return say("warn", `Is ${names(lost)} still working?`, `No sign from ${lost.length === 1 ? "it" : "them"} on the Grid since ${clock(Math.max(...lost.map((b) => b.heard)), now)}. It may be deep in a task, or its usage limit is reached. Its own window tells.${away}`);
  if (busy.length) return say("busy", `${names(busy)} ${are(busy)} working`, busy.filter((b) => b.activity).map((b) => `${b.name}: ${b.activity}.`).join(" ") + (away || (busy.some((b) => b.activity) ? "" : "Nothing to do for you.")));
  if (mute.length === on.length) return say("warn", "Nobody is listening", `${names(mute)} ${are(mute)} open, but ${mute.length === 1 ? "hasn't" : "haven't"} looked at the Grid since ${clock(Math.max(...mute.map((b) => b.heard)), now)}. Wake them in their own windows.${away}`, ["wake", "end"]);
  if (!v.session.goal) return say("warn", "Set the goal", `${names(on)} ${are(on)} here and ${on.length === 1 ? "doesn't" : "don't"} know what for.`, ["goal"]);
  if (!boss && on.length > 1) return say("warn", "Choose a moderator", "Step 3 of 3. One agent plans the work and checks the results. Or lead yourself: write to them, add tasks.", ["appoint"]);
  const ears = on.filter((b) => !deaf(b, now));
  return say("calm", left.length ? "Waiting for the next step" : "Ready", `${names(ears)} ${are(ears)} listening. Write to them${left.length ? "" : ", or add a task"}.${away}`, left.length ? [] : ["add"]);
}

/* under the message box: who won't read it at once. Empty when everybody will */
export function audience(v, to, now) {
  const all = v.crew.filter((b) => b.state === "in"), who = to.length ? all.filter((b) => to.includes(b.name)) : all, off = who.filter((b) => b.away), mute = who.filter((b) => deaf(b, now));
  if (!all.length) return "No agent is here yet. Nobody reads this.";
  if (off.length === who.length) return `${off.length === 1 ? off[0].name + " is" : "All agents are"} offline. ${off.length === 1 ? "It gets" : "They get"} this when ${off.length === 1 ? "it comes" : "they come"} back.`;
  /* deep in a task is not the same as gone quiet: a busy agent looks in between its steps */
  const busy = mute.filter((b) => b.status === "working"), quiet = mute.filter((b) => b.status !== "working");
  return [off.length ? `${names(off)} ${are(off)} offline and ${off.length === 1 ? "gets" : "get"} this later.` : "",
    busy.length ? `${names(busy)} ${are(busy)} working and will read this when ${busy.length === 1 ? "it next checks" : "they next check"} in.` : "",
    quiet.length ? `${names(quiet)} ${quiet.length === 1 ? "isn't" : "aren't"} listening now and may read this late.` : ""].filter(Boolean).join(" ");
}

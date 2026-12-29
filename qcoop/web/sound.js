/* Small sounds made on the spot, no files. Off until you ask for them. */
"use strict";
import { hash } from "./dom.js";
let ctx = null;
export const sound = { get on() { return localStorage.qcoop_sound === "1"; }, set on(v) { localStorage.qcoop_sound = v ? "1" : "0"; } };

function sweep(points, { type = "sine", gain = .07, q = 0 } = {}) {
  if (!sound.on) return;
  ctx ||= new AudioContext();
  if (ctx.state === "suspended") ctx.resume();
  const t0 = ctx.currentTime + .02, o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
  o.type = type; f.type = q ? "bandpass" : "lowpass"; f.frequency.value = q ? 1500 : 6000; f.Q.value = q || 1;
  g.gain.setValueAtTime(0, t0);
  points.forEach(([t, hz, v], i) => { i ? o.frequency.exponentialRampToValueAtTime(hz, t0 + t) : o.frequency.setValueAtTime(hz, t0); g.gain.linearRampToValueAtTime(v * gain, t0 + t); });
  o.connect(f).connect(g).connect(ctx.destination); o.start(t0); o.stop(t0 + points.at(-1)[0] + .05);
}
/* every bird has its own call, always the same one */
export function chirp(name) {
  const x = hash(name), base = 1500 + (x % 9) * 210, n = 2 + (x >> 5) % 3, up = (x >> 9) % 2 ? 1.35 : .74, pts = [];
  for (let i = 0; i < n; i++) { const t = i * .11; pts.push([t, base, 0], [t + .02, base * (1 + (up - 1) * .3), 1], [t + .07, base * up, .7], [t + .09, base * up, 0]); }
  sweep(pts);
}
/* cock-a-doodle-doo */
export const crow = () => sweep([[0, 520, 0], [.05, 640, 1], [.14, 600, .9], [.18, 500, .1], [.22, 700, 1], [.32, 760, 1], [.36, 640, .2], [.42, 880, 1], [.95, 940, 1], [1.25, 620, .8], [1.5, 430, 0]], { type: "sawtooth", gain: .16, q: 1.6 });
export const ding = () => sweep([[0, 1180, 0], [.01, 1180, 1], [.5, 1178, 0]], { gain: .06 });

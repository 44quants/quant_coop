/* Small sounds made on the spot, no files. Off until you ask for them. */
"use strict";
import { hash } from "./dom.js";
let ctx = null;
export const sound = { get on() { return localStorage.qcoop_sound === "1"; }, set on(v) { localStorage.qcoop_sound = v ? "1" : "0"; } };

/* points: [seconds, Hz, loudness] */
function tone(points, { type = "square", gain = .035, cut = 2600, end = cut } = {}) {
  if (!sound.on) return;
  ctx ||= new AudioContext();
  if (ctx.state === "suspended") ctx.resume();
  const t0 = ctx.currentTime + .02, last = points.at(-1)[0], o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
  o.type = type; f.type = "lowpass"; f.frequency.setValueAtTime(cut, t0); f.frequency.exponentialRampToValueAtTime(end, t0 + last);
  g.gain.setValueAtTime(0, t0);
  points.forEach(([t, hz, v], i) => { i ? o.frequency.exponentialRampToValueAtTime(hz, t0 + t) : o.frequency.setValueAtTime(hz, t0); g.gain.linearRampToValueAtTime(v * gain, t0 + t); });
  o.connect(f).connect(g).connect(ctx.destination); o.start(t0); o.stop(t0 + last + .05);
}
const SCALE = [220, 261.6, 293.7, 329.6, 392, 440, 523.3, 587.3, 659.3];
/* every robot has its own three notes, always the same */
export function blip(name) {
  const x = hash(name), pts = [];
  for (let i = 0; i < 3; i++) { const t = i * .07, n = SCALE[(x >>> (i * 4)) % 9] * 2; pts.push([t, n, 0], [t + .008, n, 1], [t + .05, n, .5], [t + .06, n, 0]); }
  tone(pts);
}
export const rez = () => tone([[0, 90, 0], [.1, 180, .8], [.5, 880, 1], [.7, 890, 0]], { type: "sawtooth", cut: 300, end: 5000 });
export const derez = () => { for (let i = 0; i < 9; i++) { const t = i * .05, n = 900 / (i + 1) + (i % 3) * 60; tone([[t, n, 0], [t + .005, n, 1], [t + .035, n * .7, 0]], { gain: .03 }); } };
export const ding = () => { tone([[0, 659.3, 0], [.01, 659.3, 1], [.3, 659, 0]], { type: "triangle", gain: .08 }); tone([[.09, 987.8, 0], [.1, 987.8, 1], [.6, 987, 0]], { type: "triangle", gain: .08 }); };
/* the portal opens: a low chord that swells */
export const portal = () => [55, 82.4, 110, 164.8, 220].forEach((n, i) => tone([[0, n, 0], [.35, n * 1.002, 1], [1.2, n, .8], [2.3, n * .998, 0]], { type: "sawtooth", gain: .05 / (1 + i * .3), cut: 200, end: 2400 }));

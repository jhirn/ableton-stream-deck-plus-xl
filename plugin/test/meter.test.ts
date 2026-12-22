import { test } from "node:test";
import assert from "node:assert/strict";
import { lufsLabel, MeterModel, meterViews, peakLabel } from "../src/logic/meter.js";
import { MINUS_12, ZERO_DB } from "../src/logic/scale.js";
import { levelsSvg, lufsSvg, stereoSvg } from "../src/render/svg.js";

test("levels are shown as Live sends them, on the mixer scale; peaks hold, then drop; the peak reading stays", () => {
  const m = new MeterModel(), v = (db: number) => (db + 70) / 76;       // Live's meter value for a level in dB
  m.update(v(0), v(-12), 0);
  let s = m.snapshot(0.01);
  assert.ok(Math.abs(s.level[0] - ZERO_DB) < 1e-6 && Math.abs(s.level[1] - MINUS_12) < 1e-6, String(s.level));
  m.update(v(-20), 0, 0.1);
  s = m.snapshot(1);
  assert.ok(s.level[0] < 0.61 && s.level[1] === 0, "no lag of our own");
  assert.ok(Math.abs(s.hold[0] - ZERO_DB) < 1e-6, "held for 1.5 s");
  assert.equal(m.active(), true);
  s = m.snapshot(1.7);
  assert.equal(s.hold[0], s.level[0]);
  assert.equal(peakLabel(s.peak), "0.0");
  assert.ok(s.balance < 0);                               // louder on the left
  m.update(v(3), 0, 2);
  assert.deepEqual(m.snapshot(2).clip, [true, false]);
  m.update(v(-30), 0, 3, true);                           // playback starts: a new reading
  s = m.snapshot(3);
  assert.deepEqual([s.clip, peakLabel(s.peak)], [[true, false], "3.0"], "what was still sounding counts");
  m.reset();
  assert.equal(peakLabel(m.snapshot(3).peak), "-30.0");
  m.update(0, 0, 4); m.reset();
  assert.equal(peakLabel(m.snapshot(4).peak), "–∞");
  m.snapshot(20);
  assert.equal(m.active(), false);
});

test("views: LUFS only with the loudness device", () => {
  assert.deepEqual(meterViews(false), ["peak", "stereo"]);
  assert.deepEqual(meterViews(true), ["peak", "stereo", "lufs"]);
  assert.deepEqual(meterViews(false, ["lufs"]), ["peak"]);
  assert.deepEqual(meterViews(true, ["peak", "lufs"]), ["peak", "lufs"]);
  assert.equal(lufsLabel(-14.04), "-14.0");
  assert.equal(lufsLabel(null), "–∞");
  assert.equal(lufsLabel(-90), "–∞");
});

test("meter views render valid SVG", () => {
  const m = new MeterModel();
  m.update(0.95, 0.7, 0);
  const s = m.snapshot(0.5);
  const f = { owner: "Main", track: "#f7f47c", volume: { display: "-6.0 dB", pos: 0.7 } };
  for (const svg of [levelsSvg(s, f), stereoSvg(s, f),
    lufsSvg({ momentary: "-9.8", short: "-11.2", integrated: "-14.0" }, f)]) {
    assert.ok(svg.startsWith("<svg") && svg.endsWith("</svg>"));
    assert.ok(!svg.includes("NaN"));
  }
});

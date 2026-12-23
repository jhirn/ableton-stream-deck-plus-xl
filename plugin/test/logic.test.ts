import { test } from "node:test";
import assert from "node:assert/strict";
import { GestureDetector, type Gesture } from "../src/logic/gestures.js";
import { blockWidth, canMove, clampOffset, moveOffset, rangeLabel, slotTrack } from "../src/logic/block.js";
import { resolveTarget, slotOf, kindOf, returnLetter } from "../src/logic/refs.js";
import { barsBeats, compact, isUnity, lengthLabel, liveColor, norm01, tickDelta } from "../src/logic/format.js";
import { controlLabel, controlsFor, nextControl, controlProp } from "../src/logic/mixer.js";
import { Accelerator } from "../src/logic/accel.js";
import { halves, pageLabel, paramForSlot, parseBank } from "../src/logic/params.js";

function clock() {
  let now = 0;
  const timers: { at: number; cb: () => void; id: number }[] = [];
  let id = 0;
  return {
    setTimeout: (cb: () => void, ms: number) => { timers.push({ at: now + ms, cb, id: ++id }); return id; },
    clearTimeout: (h: unknown) => { const i = timers.findIndex((t) => t.id === h); if (i >= 0) timers.splice(i, 1); },
    advance(ms: number) {
      now += ms;
      for (const t of timers.filter((t) => t.at <= now).sort((a, b) => a.at - b.at)) {
        timers.splice(timers.indexOf(t), 1);
        t.cb();
      }
    },
  };
}

function detector(hasDouble = true, hasLong = true) {
  const c = clock(), got: Gesture[] = [];
  const d = new GestureDetector((g) => got.push(g), { hasDouble, hasLong, doubleMs: 250, longMs: 500, ...c });
  return { d, c, got };
}

test("gestures: single press waits for the double window", () => {
  const { d, c, got } = detector();
  d.down(); c.advance(50); d.up();
  assert.deepEqual(got, []);
  c.advance(300);
  assert.deepEqual(got, ["press"]);
});

test("gestures: turning right after a press makes it count at once, and only once", () => {
  const { d, c, got } = detector();
  d.down(); c.advance(50); d.up(); d.settle();
  assert.deepEqual(got, ["press"]);
  d.settle(); c.advance(500);
  assert.deepEqual(got, ["press"]);
});

test("gestures: double press", () => {
  const { d, c, got } = detector();
  d.down(); c.advance(50); d.up(); c.advance(100); d.down(); c.advance(50); d.up();
  c.advance(500);
  assert.deepEqual(got, ["double"]);
});

test("gestures: long press fires while held, release does nothing more", () => {
  const { d, c, got } = detector();
  d.down(); c.advance(600);
  assert.deepEqual(got, ["long"]);
  d.up(); c.advance(500);
  assert.deepEqual(got, ["long"]);
});

test("gestures: press is immediate without a double action; no long without a long action", () => {
  const { d, c, got } = detector(false, false);
  d.down(); c.advance(900); d.up();
  assert.deepEqual(got, ["press"]);
});

test("gestures: cancel (turned while held) swallows the press", () => {
  const { d, c, got } = detector();
  d.down(); d.cancel(); c.advance(900);
  assert.deepEqual(got, []);
});

test("block: width from slots, clamped offsets, labels", () => {
  assert.equal(blockWidth([0, 5, 3]), 6);
  assert.equal(blockWidth([]), 6);
  assert.equal(blockWidth([0, 1, 2]), 3);
  assert.equal(clampOffset(10, 6, 8), 2);
  assert.equal(clampOffset(-1, 6, 8), 0);
  assert.equal(clampOffset(3, 6, 4), 0);          // fewer tracks than the block
  assert.equal(moveOffset(0, "block", 6, 20), 6);
  assert.equal(moveOffset(12, "block", 6, 20), 14); // never past the last track
  assert.equal(moveOffset(2, "-block", 6, 20), 0);
  assert.equal(moveOffset(0, 1, 6, 6), 0);
  assert.equal(slotTrack(2, 3, 6), 5);
  assert.equal(slotTrack(2, 4, 6), null);
  assert.equal(rangeLabel(0, 6, 20), "1–6");
  assert.equal(rangeLabel(0, 6, 1), "1");
  assert.equal(rangeLabel(0, 6, 0), "–");
  assert.equal(canMove(14, 1, 6, 20), false);
  assert.equal(canMove(13, 1, 6, 20), true);
});

test("refs: settings targets resolve against selection and block", () => {
  const ctx = { selected: "r:1", offset: 4, nTracks: 8, nReturns: 2 };
  assert.equal(resolveTarget("selected", ctx), "r:1");
  assert.equal(resolveTarget(undefined, ctx), "r:1");
  assert.equal(resolveTarget("slot:0", ctx), "t:4");
  assert.equal(resolveTarget("slot:5", ctx), null);
  assert.equal(resolveTarget("t:7", ctx), "t:7");
  assert.equal(resolveTarget("t:8", ctx), null);
  assert.equal(resolveTarget("r:1", ctx), "r:1");
  assert.equal(resolveTarget("r:2", ctx), null);
  assert.equal(resolveTarget("main", ctx), "m");
  assert.equal(slotOf("slot:3"), 3);
  assert.equal(slotOf("selected"), null);
  assert.equal(kindOf("r:0"), "return");
  assert.equal(returnLetter(2), "C");
});

test("format", () => {
  assert.equal(barsBeats(0), "1.1.1");
  assert.equal(barsBeats(4), "2.1.1");
  assert.equal(barsBeats(5.25), "2.2.2");
  assert.equal(barsBeats(3, 3, 4), "2.1.1");
  assert.equal(barsBeats(2.5, 6, 8), "1.6.1");   // 6/8: eighth-note beats
  assert.equal(lengthLabel(16), "4 bars");
  assert.equal(lengthLabel(4), "1 bar");
  assert.equal(lengthLabel(6), "6 beats");
  assert.ok(isUnity(0.85));
  assert.equal(norm01(5, 0, 10), 0.5);
  assert.equal(norm01(5, 10, 10), 0);
  assert.equal(compact("Glue Compressor Deluxe", 10), "Glue Comp…");
  assert.equal(liveColor(0xff8800), "#ff8800");
  assert.equal(liveColor(undefined), "#5b5b5b");
  assert.ok(tickDelta(2, true) < tickDelta(2, false));
});

test("mixer controls: as many sends as the Set has; none on Main", () => {
  assert.deepEqual(controlsFor("t:0", 3), ["volume", "panning", "send:0", "send:1", "send:2"]);
  assert.deepEqual(controlsFor("m", 3), ["volume", "panning"]);
  assert.deepEqual(controlsFor("t:0", 2, ["volume", "sends"]), ["volume", "send:0", "send:1"]);
  assert.equal(nextControl(["volume", "panning"], "panning"), "volume");
  assert.equal(nextControl(["volume", "panning"], "send:4"), "volume");
  assert.equal(controlLabel("send:1"), "Send B");
  assert.deepEqual(controlProp("send:2"), { prop: "send", extra: [2] });
});

test("params: banks of 8 split over 6 dials", () => {
  const p = (i: number) => [i, `P${i}`, 0.5, 0, 1, 0, `${i}`];
  const bank = parseBank([1, 3, "Osc", "Filter", "Env", ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap(p)]);
  assert.equal(bank.index, 1);
  assert.deepEqual(bank.names, ["Osc", "Filter", "Env"]);
  assert.equal(bank.params.length, 8);
  assert.equal(halves(bank), 2);
  assert.equal(paramForSlot(bank, 0, 0)?.index, 1);
  assert.equal(paramForSlot(bank, 1, 1)?.index, 8);
  assert.equal(paramForSlot(bank, 1, 2), null);
  assert.equal(pageLabel(bank, 1), "Filter 2/2");
  const small = parseBank([0, 1, "Macros", ...[1, 2, 3].flatMap(p)]);
  assert.equal(halves(small), 1);
  assert.equal(paramForSlot(small, 1, 0)?.index, 1);   // no second half: stays on the first
  assert.equal(pageLabel(small, 0), "Macros");
  assert.deepEqual(parseBank([0, 0]).params, []);
});

test("gestures: on a dial a long press counts when let go, so press-and-turn stays possible after a wait", () => {
  const c = clock(), got: Gesture[] = [];
  const d = new GestureDetector((g) => got.push(g), { doubleMs: 250, longMs: 500, longOnRelease: true, ...c });
  d.down(); c.advance(600);
  assert.deepEqual(got, []);
  d.up(); c.advance(500);
  assert.deepEqual(got, ["long"]);
  d.down(); c.advance(600); d.cancel(); c.advance(500);        // turned while held
  assert.deepEqual(got, ["long"]);
});

test("acceleration: slow turns are exact, fast ones cover ground, slowing or turning back is exact again", () => {
  const turn = (a: Accelerator, from: number, every: number, count: number, dir = 1) =>
    Array.from({ length: count }, (_, i) => a.steps(dir, from + i * every));
  const a = new Accelerator();
  assert.deepEqual(turn(a, 0, 100, 10), Array(10).fill(1));                 // 10 clicks a second
  const fast = turn(a, 2000, 20, 20);                                        // 50 clicks a second
  assert.equal(fast[0], 1);
  assert.ok(fast.at(-1)! >= 14 && fast.every((n, i) => i === 0 || n >= fast[i - 1]), String(fast));
  assert.equal(a.steps(-1, 2390), -1);
  assert.equal(a.steps(1, 2700), 1);
  assert.equal(new Accelerator().steps(40, 0), 40 * 32);                     // capped
});

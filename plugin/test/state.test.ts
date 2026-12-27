import { test } from "node:test";
import assert from "node:assert/strict";
import { LiveState } from "../src/live/state.js";
import { COMMANDS, commandFor } from "../src/live/commands.js";
import { appleScriptFor } from "../src/live/keystroke.js";
import { readFileSync } from "node:fs";

test("song props from stock AbletonOSC", () => {
  const s = new LiveState();
  assert.equal(s.apply("/live/song/get/is_playing", [true]), true);
  assert.equal(s.song.is_playing, 1);
  assert.equal(s.apply("/live/song/get/is_playing", [1]), false);   // unchanged
  assert.equal(s.apply("/live/song/get/unknown_prop", [1]), false);
  s.apply("/live/song/get/tempo", [121.5]);
  assert.equal(s.song.tempo, 121.5);
});

test("track list, selected track and names", () => {
  const s = new LiveState();
  s.apply("/live/ext/song/get/tracks", [3, 2, "Drums", "midi", "Bass", "audio", "Bus", "group", "Verb", "Delay"]);
  assert.deepEqual(s.tracks.map((t) => t.type), ["midi", "audio", "group"]);
  assert.deepEqual(s.returns, ["Verb", "Delay"]);
  assert.equal(s.trackName("r:1"), "Delay");
  assert.equal(s.trackName("m"), "Main");
  assert.equal(s.trackType("t:2"), "group");
  s.apply("/live/ext/view/get/selected_track", ["t:1", "Bass", "audio", 0xff0000, 1, 2]);
  assert.equal(s.selected?.ref, "t:1");
  assert.equal(s.selected?.canArm, true);
});

test("mixer values and plain props", () => {
  const s = new LiveState();
  assert.ok(s.apply("/live/ext/track/get/volume", ["t:0", 0.85, 0, 1, "0.0 dB"]));
  assert.equal(s.mixerValue("t:0", "volume")?.display, "0.0 dB");
  assert.equal(s.apply("/live/ext/track/get/volume", ["t:0", 0.85, 0, 1, "0.0 dB"]), false);
  s.apply("/live/ext/track/get/send", ["t:0", 1, 0.5, 0, 1, "-12 dB"]);
  assert.equal(s.mixerValue("t:0", "send:1")?.value, 0.5);
  s.apply("/live/ext/track/get/mute", ["t:0", true]);
  assert.equal(s.prop("t:0", "mute"), 1);
  s.apply("/live/ext/track/get/name", ["t:0", "Kick"]);
  assert.equal(s.prop("t:0", "name"), "Kick");
});

test("device state, bank and params", () => {
  const s = new LiveState();
  s.apply("/live/ext/device/get/state", ["t:0", 1, 2, "Operator", "My Lead", 0, 1, "Audio Effect Rack", "FX", 1, 0, 0, 8, 1, 1]);
  assert.equal(s.devices.list[1].type, "Audio Effect Rack");
  assert.equal(s.devices.list[1].rack, true);
  assert.equal(s.devices.list[1].active, false);
  assert.equal(s.devices.macroCount, 8);
  assert.equal(s.devices.showingChains, true);
  assert.equal(s.hotswap.active, true);
  assert.equal(s.devicePageFollow, true);
  s.apply("/live/ext/device/get/bank", [0, 1, "Macros", 1, "Macro 1", 0, 0, 127, 0, "0"]);
  assert.equal(s.bank?.params[0].name, "Macro 1");
  assert.ok(s.apply("/live/ext/device/get/param", [1, 64, "64"]));
  assert.equal(s.bank?.params[0].display, "64");
  assert.equal(s.apply("/live/ext/device/get/param", [9, 1, "x"]), false);
  s.apply("/live/ext/browser/get/hotswap", [0, ""]);
  assert.equal(s.hotswap.active, false);
});

test("commands: every name the property inspector offers exists", () => {
  const html = readFileSync("io.github.livedeck.sdPlugin/ui/settings.html", "utf8");
  const list = JSON.parse(/const COMMANDS = (\[[\s\S]*?\]);/.exec(html)![1]);
  for (const name of list) if (name !== "open-live-deck") assert.ok(COMMANDS[name], `missing command ${name}`);
  for (const name of Object.keys(COMMANDS)) assert.ok(list.includes(name), `not in the inspector: ${name}`);
  assert.ok(commandFor("keys:cmd+g"));
  assert.equal(commandFor("load:Audio Effects/EQ Eight")?.label, "EQ Eight");
  assert.equal(commandFor("nope"), null);
});

test("keystrokes", () => {
  assert.match(appleScriptFor("undo-history"), /keystroke "z" using \{command down, option down\}/);
  assert.match(appleScriptFor("tab"), /key code 48/);
  assert.match(appleScriptFor("cmd+g"), /com\.ableton\.live/);
  assert.throws(() => appleScriptFor("hyper+x"));
});

test("palette and menu scripts", async () => {
  const { Palette, LIVE_PALETTE, luminance } = await import("../src/logic/palette.js");
  const { clickMenuScript, menuCheckScript } = await import("../src/live/keystroke.js");
  assert.equal(LIVE_PALETTE.length, 70);
  const p = new Palette();
  assert.equal(p.rgb(0), 0xff94a6);
  assert.equal(p.learn(0, 0xff94a6), false);
  assert.equal(p.learn(0, 0xff95a6), true);
  assert.equal(p.indexOf(0xff95a6), 0);
  assert.equal(p.learn(99, 1), false);
  assert.ok(luminance(0xffffff) > 0.9 && luminance(0) === 0);
  assert.match(clickMenuScript(["Freeze Track", "Unfreeze Track"]), /click menu item "Freeze Track" of menu 1 of mbi[^]*click menu item "Unfreeze Track" of menu 1 of mbi/);
  assert.match(clickMenuScript(["Zoom>Zoom In"]), /click menu item "Zoom In" of menu 1 of menu item "Zoom" of menu 1 of mbi/);
  assert.match(menuCheckScript("Computer MIDI Keyboard"), /menu item "Computer MIDI Keyboard"/);
});

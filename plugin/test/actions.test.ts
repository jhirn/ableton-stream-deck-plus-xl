/** Actions against a fake Live: render models and the OSC each gesture sends. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { decode, encode } from "../src/osc/codec.js";
import { OscClient, type Transport } from "../src/osc/client.js";
import { Live } from "../src/live/live.js";
import { MainCueDial, MixerDial, ParamDial, SongDial } from "../src/actions/dials.js";
import { BlockNavKey, DeviceKey, TrackKey, LoaderKey, TransportKey } from "../src/actions/keys.js";
import type { Ctx } from "../src/actions/base.js";

function setup() {
  const sent: { address: string; args: unknown[] }[] = [];
  let deliver: (b: Buffer) => void = () => {};
  const t: Transport = { send: (b) => sent.push(decode(b)[0]), onMessage: (cb) => { deliver = cb; }, close: () => {} };
  const osc = new OscClient(t, { setInterval: () => 0, clearInterval: () => {} });
  const live = new Live(osc);
  const push = (address: string, args: any[]) => deliver(encode(address, args));
  push("/live/ext/ping", ["ok", "1"]);
  push("/live/ext/song/get/tracks", [8, 2, ...Array.from({ length: 8 }, (_, i) => [`T${i + 1}`, i === 2 ? "group" : "audio"]).flat(), "A", "B"]);
  push("/live/ext/view/get/selected_track", ["t:0", "T1", "audio", 0, 1, 2]);
  sent.length = 0;
  return { live, sent, push };
}

const ctx = (settings: Record<string, any>): Ctx => ({ id: "x", action: {} as never, settings, dial: false,
  gesture: {} as never, rotatedWhileDown: false, local: {} });

test("mixer dial: slot track, controls cycle through sends, nudge and unity", () => {
  const { live, sent, push } = setup();
  live.state.offset = 2;
  const d = new MixerDial(live), c = ctx({ track: "slot:1" });
  assert.equal(d.blockSlot(c), 1);
  push("/live/ext/track/get/volume", ["t:3", 0.85, 0, 1, "0.0 dB"]);
  const m = d.render(c) as any;
  assert.equal(m.owner, "T4");
  assert.equal(m.value, "0.0 dB");
  assert.equal((d.render(ctx({ track: "selected" })) as any).title, "Trk Vol");
  d.gesture(c, "press"); d.gesture(c, "press");
  assert.equal((d.render(c) as any).title, "Send A");
  d.rotate(c, 2, false);
  assert.equal(sent.at(-1)!.address, "/live/ext/track/nudge/send");
  assert.equal(sent.at(-1)!.args[0], "t:3");
  assert.equal(sent.at(-1)!.args[1], 0);
  c.local.control = "volume";
  d.gesture(c, "double");
  assert.equal(sent.at(-1)!.address, "/live/ext/track/set/volume");
  assert.equal(sent.at(-1)!.args[1], 0);          // at unity -> −inf
});

test("main/cue dial: press switches target, double toggles unity", () => {
  const { live, sent, push } = setup();
  const d = new MainCueDial(live), c = ctx({});
  push("/live/ext/track/get/cue_volume", ["m", 0.5, 0, 1, "-12 dB"]);
  d.gesture(c, "press");
  assert.equal((d.render(c) as any).rows[1].active, true);
  d.gesture(c, "double");
  assert.equal(sent.at(-1)!.address, "/live/ext/track/set/cue_volume");
  assert.ok(Math.abs((sent.at(-1)!.args[1] as number) - 0.85) < 1e-6);
});

test("song dial: playhead scrubs by the visible grid and never plays; press = start here, or add/remove in marker mode; double = mode, long = rename; tempo turns", () => {
  const { live, sent, push } = setup();
  const d = new SongDial(live), c = ctx({ fn: "position" }), last = () => [sent.at(-1)!.address, ...sent.at(-1)!.args];
  const step = "/live/ext/song/start_point/step";
  d.rotate(c, 2, false);
  assert.deepEqual(last(), [step, "grid", 2]);
  d.rotate(c, -1, true);
  assert.deepEqual(last(), [step, "bar", -1]);
  const n = sent.length;
  d.gesture(c, "double");
  assert.equal(sent.length, n, "a double press only changes what turning does");
  d.gesture(c, "double");
  d.gesture(c, "press");
  assert.deepEqual(last(), ["/live/ext/song/start_point/here"], "playhead mode");
  d.gesture(c, "double");
  d.rotate(c, 1, false);
  assert.deepEqual(last(), [step, "marker", 1]);
  d.gesture(c, "press");
  assert.deepEqual(last(), ["/live/ext/song/marker/toggle"], "marker mode");
  let renames = 0;
  live.renameMarker = async () => { renames++; return true; };
  assert.ok(d.hasLong(c));
  d.gesture(c, "long");
  assert.equal(renames, 1);
  assert.ok(!sent.some((m) => /play/.test(m.address) && !/listen/.test(m.address)));
  const f = (value: number) => ({ type: "f" as const, value });
  push("/live/ext/song/get/timeline", [f(4), f(64), "Verse", f(4), "Chorus", f(32)]);
  push("/live/song/get/current_song_time", [f(4)]);
  const m = d.render(c) as any;
  assert.equal(m.value, "2.1.1");
  assert.equal(m.owner, "Verse");
  assert.deepEqual(m.timeline.markers, [4, 32]);
  assert.equal(m.title, "Marker");
  assert.equal(m.aside, "2.1.1");
  d.tap(c, false);
  assert.deepEqual(last(), ["/live/ext/song/start_point/here"]);
  const owner = (beat: number, on = c) => { push("/live/song/get/current_song_time", [f(beat)]); return (d.render(on) as any).owner; };
  push("/live/song/get/loop_start", [f(16)]);
  push("/live/song/get/loop_length", [f(16)]);
  assert.deepEqual([owner(16), owner(20), owner(32)], ["L. Start", undefined, "Chorus"], "a locator's own name wins");
  push("/live/song/get/loop_length", [f(8)]);
  assert.equal(owner(24), "L. End");
  assert.equal(owner(24, ctx({ fn: "position" })), undefined, "only in marker mode");
  push("/live/song/get/tempo", [f(120)]);
  d.rotate(ctx({ fn: "tempo" }), 2, false);
  assert.deepEqual(last(), ["/live/song/set/tempo", 122]);
});

test("zoom dial: turn scrolls, hold and turn zooms; double = direction, press = all tracks or the selected one, long = fit", () => {
  const { live, sent } = setup();
  const scrolled: unknown[] = [], fits: string[] = [];
  live.scroller.scroll = (x, y) => { scrolled.push([Math.sign(x), Math.sign(y)]); };
  live.fit = async (a) => { fits.push(a); };
  const d = new SongDial(live), c = ctx({ fn: "zoom" });
  const args = () => sent.at(-1)!.args;
  assert.ok(d.hasDouble(c) && d.hasLong(c));
  assert.equal((d.render(c) as any).value, "Horizontal");
  d.rotate(c, 1, false);
  assert.deepEqual(scrolled.at(-1), [1, 0]);
  d.rotate(c, 1, true);
  assert.deepEqual(args(), ["h", 1, 0]);
  d.gesture(c, "press");                                       // nothing to choose in horizontal
  d.gesture(c, "long");
  d.gesture(c, "double");
  assert.equal((d.render(c) as any).value, "Vertical");
  d.rotate(c, -2, false);
  assert.deepEqual(scrolled.at(-1), [0, -1]);
  d.rotate(c, 1, true);
  assert.deepEqual(args(), ["v", 1, 1], "all tracks");
  assert.equal((d.render(c) as any).hint, "Zoom: all tracks");
  d.gesture(c, "press");
  assert.equal((d.render(c) as any).hint, "Zoom: selected track");
  d.rotate(c, -1, true);
  assert.deepEqual(args(), ["v", -1, 0], "selected track");
  d.tap(c, false);
  d.tap(c, true);
  assert.deepEqual(fits, ["h", "v"]);
  live.scroller.denied = true;                                 // macOS refuses scrolling: turning zooms
  live.scroller.askAgain = () => {};
  const before = scrolled.length;
  d.rotate(c, 1, false);
  assert.deepEqual([args(), scrolled.length], [["v", 1, 1], before]);
  assert.equal((d.render(c) as any).title, "Zoom");
});

test("a send's 0 dB is its maximum: double-press goes there, not to 0.85", () => {
  const { live, sent, push } = setup();
  push("/live/ext/track/get/send", ["t:0", 0, 0.5, 0, 1, "-20 dB"]);
  live.toggleUnity("t:0", "send:0");
  assert.equal(sent.at(-1)!.args[2], 1);
  push("/live/ext/track/get/send", ["t:0", 0, 1, 0, 1, "0.0 dB"]);
  live.toggleUnity("t:0", "send:0");
  assert.equal(sent.at(-1)!.args[2], 0);
});

test("the selected track's dials don't repeat its name; a dial on a fixed track carries it", () => {
  const { live } = setup();
  const d = new MixerDial(live);
  assert.equal((d.render(ctx({ track: "selected" })) as any).owner, "");
  assert.equal((d.render(ctx({ track: "t:1" })) as any).owner, "T2");
});

test("track keys: state only, blank where it doesn't apply", () => {
  const { live, sent, push } = setup();
  const k = new TrackKey(live);
  push("/live/ext/track/get/mute", ["t:0", 1]);
  const mute = k.render(ctx({ fn: "mute", track: "slot:0" })) as any;
  assert.equal(mute.lit, false);                    // muted = not lit (Live's convention)
  assert.equal((k.render(ctx({ fn: "mute", track: "slot:1" })) as any).accent, undefined);
  push("/live/ext/track/get/current_monitoring_state", ["t:1", 0]);
  assert.ok((k.render(ctx({ fn: "mute", track: "slot:1" })) as any).accent, "monitoring In: Live's second colour");
  assert.equal(mute.title, "1");                     // Track Activator: the track number
  assert.equal((k.render(ctx({ fn: "arm", track: "slot:2" })) as any).blank, true);   // group track
  assert.equal((k.render(ctx({ fn: "mute", track: "m" })) as any).blank, true);
  k.gesture(ctx({ fn: "monitor", track: "slot:1" }), "press");
  assert.deepEqual(sent.at(-1), { address: "/live/ext/track/cycle_monitoring", args: ["t:1"] });
  k.gesture(ctx({ fn: "solo", track: "selected" }), "press");
  assert.deepEqual(sent.at(-1), { address: "/live/ext/track/toggle/solo", args: ["t:0"] });   // Live flips its own value
  assert.deepEqual(k.needs(ctx({ fn: "solo", track: "slot:4" })), [Live.trackKey("solo", "t:4")]);
});

test("block nav: clamped to the track count", () => {
  const { live } = setup();
  live.blockWidth = 6;
  const k = new BlockNavKey(live);
  const right = ctx({ dir: "right" });
  k.gesture(right, "double");
  assert.equal(live.state.offset, 2);               // 8 tracks, width 6
  assert.equal((k.render(right) as any).dim, true);
  assert.equal((k.render(right) as any).label, "3–8");
  k.gesture(ctx({ dir: "left" }), "press");
  assert.equal(live.state.offset, 1);
});

test("device keys: type label, list slots, rack-aware macros key", () => {
  const { live, sent, push } = setup();
  push("/live/ext/device/get/state", ["t:0", 0, 2, "Operator", "Lead", 0, 1, "Instrument Rack", "Keys", 1, 1, 0, 8, 0, 0]);
  const k = new DeviceKey(live);
  assert.deepEqual((k.render(ctx({ fn: "onoff" })) as any).device, { type: "Operator", place: "1", name: "Lead" });
  assert.equal((k.render(ctx({ fn: "macros" })) as any).title, "Group");
  assert.deepEqual((k.render(ctx({ fn: "slot", slot: 1 })) as any).device, { type: "Inst Rack", place: "2", name: "Keys" });
  assert.equal((k.render(ctx({ fn: "slot", slot: 2 })) as any).blank, true);
  k.gesture(ctx({ fn: "slot", slot: 1 }), "press");
  assert.deepEqual(sent.at(-1), { address: "/live/ext/device/select", args: [1] });
  push("/live/ext/device/get/state", ["t:0", 1, 2, "Operator", "Lead", 0, 1, "Instrument Rack", "Keys", 1, 1, 0, 8, 0, 1]);
  assert.equal((k.render(ctx({ fn: "macros" })) as any).title, "Macros");
  assert.equal((k.render(ctx({ fn: "hotswap" })) as any).lit, true);
  k.gesture(ctx({ fn: "macros" }), "press");
  assert.deepEqual(sent.at(-1), { address: "/live/ext/device/start_listen/bank", args: [0] });
});

test("device keys: a plug-in shows its format over its name", () => {
  const { live, push } = setup();
  push("/live/ext/device/get/state", ["t:0", 0, 2, "AIR Delay Pro", "AIR Delay Pro", 0, 1, "Reverb", "Reverb", 0, 1, 1, 0, 0, 0, "VST", ""]);
  const k = new DeviceKey(live), show = (slot: number) => (k.render(ctx({ fn: "open", slot })) as any).device;
  assert.deepEqual([show(0), show(1)], [{ type: "VST", place: "1", name: "AIR Delay Pro" }, { type: "Reverb", place: "2", name: undefined }]);
});

test("param dial follows the bank and half", () => {
  const { live, sent, push } = setup();
  const p = (i: number) => [i, `P${i}`, 0.25, 0, 1, 0, `${i * 10}%`];
  push("/live/ext/device/get/bank", [0, 2, "Osc", "Filter", ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap(p)]);
  const d = new ParamDial(live);
  assert.equal((d.render(ctx({ slot: 1 })) as any).title, "P2");
  live.pressBank(0);                                  // same bank again: second half
  assert.equal((d.render(ctx({ slot: 1 })) as any).title, "P8");
  d.rotate(ctx({ slot: 0 }), 1, false);
  assert.equal(sent.at(-1)!.address, "/live/ext/device/param/nudge");
  assert.equal(sent.at(-1)!.args[0], 7);
});

test("loader: says what it loads: the format, or Ableton for Live's own", () => {
  const { live } = setup(), k = new LoaderKey(live);
  const label = (path: string) => (k.render(ctx({ path })) as any).label;
  assert.deepEqual(["Plugins/VST3/Waves/C6", "Instruments/Drift", "Drums/Drum Rack", "User Library/X.adv"].map(label), ["VST3", "Ableton", "Ableton", ""]);
});

test("loader: blank on track types it isn't for", () => {
  const { live, sent } = setup();
  const k = new LoaderKey(live);
  assert.equal((k.render(ctx({ path: "Instruments/Drift", onlyFor: "midi" })) as any).blank, true);
  k.gesture(ctx({ path: "Audio Effects/EQ Eight" }), "press");
  assert.deepEqual(sent.at(-1), { address: "/live/ext/browser/load", args: ["Audio Effects/EQ Eight"] });
});

test("setup notice: shown until Live runs the bundled script", () => {
  const { live, push } = setup();
  live.state.setup.bundled = "0.2.0";
  live.state.setup.message = "Restart Live, then pick LiveDeck";
  push("/live/ext/ping", ["ok", "0.1.0"]);
  assert.match(live.setupNotice(), /Restart Live to load LiveDeck 0\.2\.0/);
  push("/live/ext/ping", ["ok", "0.2.0"]);
  assert.equal(live.setupNotice(), "");
  assert.equal(live.state.setup.message, "");
});

test("track edit: COLOR shows the track colour; a swatch colours the track and teaches the palette", async () => {
  const { live, sent, push } = setup();
  const { TrackEditKey } = await import("../src/actions/track-edit.js");
  const k = new TrackEditKey(live);
  push("/live/ext/track/get/color", ["t:0", 0x1aff2f]);
  const menu = k.render(ctx({ fn: "color-menu" })) as any;
  assert.equal(menu.accent, "#1aff2f");
  assert.equal(menu.lit, true);
  assert.deepEqual(k.needs(ctx({ fn: "color-menu" })), [Live.trackKey("color", "t:0")]);
  assert.equal((k.render(ctx({ fn: "color", color: 5 })) as any).glyph, "check");   // index 5 = 0x1aff2f
  let learned: Record<number, number> = {};
  live.onPaletteLearned = (l) => { learned = { ...l }; };
  k.gesture(ctx({ fn: "color", color: 3 }), "press");
  assert.deepEqual(sent.at(-1), { address: "/live/ext/track/set_color", args: ["t:0", 3] });
  push("/live/ext/track/get/color", ["t:0", 0xf7f47d]);            // Live's real colour differs slightly
  assert.equal(learned[3], 0xf7f47d);
  assert.equal(live.state.palette.rgb(3), 0xf7f47d);
  k.gesture(ctx({ fn: "rename", name: "Bass" }), "press");
  assert.deepEqual(sent.at(-1), { address: "/live/ext/track/set/name", args: ["t:0", "Bass"] });
});

test("freeze command: lit from is_frozen of the selected track; needs its listener", async () => {
  const { live, push } = setup();
  const { COMMANDS } = await import("../src/live/commands.js");
  assert.deepEqual(COMMANDS.freeze.needs!(live), [Live.trackKey("is_frozen", "t:0")]);
  assert.equal(COMMANDS.freeze.lit!(live.state, live), false);
  assert.equal(COMMANDS.flatten.dim!(live.state, live), true);
  push("/live/ext/track/get/is_frozen", ["t:0", true]);
  assert.equal(COMMANDS.freeze.lit!(live.state, live), true);
  assert.equal(COMMANDS.flatten.dim!(live.state, live), false);
  assert.equal(COMMANDS["midi-keyboard"].poll, "midi-keyboard");
  assert.equal(COMMANDS["midi-keyboard"].dim!(live.state, live), true);    // unknown until read
});

test("meter dial: listens to Main's L/R meters; press cycles views; LUFS with the add-on", async () => {
  const { live, sent, push } = setup();
  const { MeterDial } = await import("../src/actions/meter-dial.js");
  const d = new MeterDial(live), c = ctx({});
  assert.deepEqual(d.needs(c), ["volume", "color", "meters"].map((p) => Live.trackKey(p, "m")));
  push("/live/ext/track/get/meters", ["m", 0.7, 0]);
  assert.equal((d.render(c) as any).title, "Levels");
  assert.equal(d.animating(c), true);
  d.gesture(c, "press"); d.gesture(c, "press");
  assert.equal((d.render(c) as any).title, "Levels");             // two views without the add-on
  push("/live/ext/loudness/get", [1, "Live Deck Loudness", -9.5, -11, -14]);
  d.gesture(c, "press"); d.gesture(c, "press");
  const lufs = d.render(c) as any;
  assert.equal(lufs.title, "LUFS");
  assert.match(lufs.svg, /-14\.0/);
  d.rotate(c, 2, false);                                           // turning sets the volume in every view
  assert.equal(sent.at(-1)!.address, "/live/ext/track/nudge/volume");
  assert.equal(sent.at(-1)!.args[0], "m");
});

test("loop dial: start, end and length", () => {
  const { live, push } = setup();
  push("/live/song/get/loop_start", [4]); push("/live/song/get/loop_length", [24]); push("/live/song/get/loop", [1]);
  const d = new SongDial(live), m = () => d.render(ctx({ fn: "loop" })) as any;
  assert.deepEqual([m().value, m().sub, m().timeline], ["2 – 8", "6 bars", undefined]);
  push("/live/song/get/loop_length", [2]);
  assert.deepEqual([m().value, m().sub], ["2 – 2.3", "2 beats"]);
});

test("connecting never starts playback, and song position is only listened to while shown", () => {
  const sent: { address: string; args: unknown[] }[] = [];
  let deliver: (b: Buffer) => void = () => {};
  const t: Transport = { send: (b) => sent.push(decode(b)[0]), onMessage: (cb) => { deliver = cb; }, close: () => {} };
  const osc = new OscClient(t, { setInterval: () => 0, clearInterval: () => {} });
  const live = new Live(osc);
  deliver(encode("/live/ext/ping", ["ok", "0.4.0"]));
  deliver(encode("/live/ext/ping", ["ok", "0.4.0"]));
  const addrs = sent.map((m) => m.address);
  assert.ok(addrs.length > 10);
  assert.ok(addrs.every((a) => a.includes("start_listen") || a === "/live/ext/ping"), addrs.filter((a) => !a.includes("listen")).join());
  assert.ok(!addrs.includes("/live/song/start_listen/current_song_time"));
  assert.ok(!addrs.some((a) => /can_(un|re)do/.test(a)));
  const d = new SongDial(live);
  assert.deepEqual(d.needs(ctx({ fn: "position" })), [Live.songKey("current_song_time"), Live.TIMELINE]);
  live.syncTrackListeners(new Set(d.needs(ctx({ fn: "position" }))));
  assert.deepEqual(sent.slice(-2).map((m) => m.address), ["/live/song/start_listen/current_song_time", "/live/ext/song/start_listen/timeline"]);
  live.syncTrackListeners(new Set());
  assert.deepEqual(sent.slice(-2).map((m) => m.address), ["/live/song/stop_listen/current_song_time", "/live/ext/song/stop_listen/timeline"]);
  // the script was reloaded inside a running Live: everything is subscribed again
  const n = sent.length;
  deliver(encode("/live/ext/ping", ["ok", "0.5.0", "new-session"]));
  assert.ok(sent.slice(n).some((m) => m.address === "/live/ext/song/start_listen/tracks"));
});

test("device list: six to a page, paged with the arrow keys", () => {
  const { live, sent } = setup();
  live.state.connected = true;
  live.state.devices.list = Array.from({ length: 8 }, (_, i) => ({ type: `Dev ${i}`, name: `Dev ${i}`, active: true })) as any;
  live.state.devices.selected = 0;
  const k = new DeviceKey(live), slot = (i: number) => k.render(ctx({ fn: "slot", slot: i })) as any;
  const next = ctx({ fn: "list-next" }), prev = ctx({ fn: "list-prev" });
  assert.deepEqual(slot(5).device, { type: "Dev 5", place: "6", name: undefined }, "no preset: the name would repeat the type");
  assert.equal((k.render(prev) as any).dim, true);
  k.gesture(next, "press");
  assert.deepEqual([slot(0).device.type, slot(1).device.type, slot(2).blank], ["Dev 6", "Dev 7", true]);
  assert.deepEqual([(k.render(next) as any).label, (k.render(next) as any).dim], ["2/2", true]);
  k.gesture(ctx({ fn: "slot", slot: 1 }), "press");
  assert.ok(sent.at(-1)!.args.includes(7), "selects the eighth device");
});

test("touch and hold on a marker renames or deletes it through the window; cancel or no marker changes nothing", async () => {
  const { live, sent, push } = setup();
  const f = (value: number) => ({ type: "f" as const, value });
  push("/live/ext/song/get/timeline", [f(4), f(64), "1", f(4)]);
  push("/live/song/get/current_song_time", [f(4)]);
  const run = async (answer: any) => { sent.length = 0; live.ask = async () => answer; await live.renameMarker(); return sent.map((m) => [m.address, ...m.args]); };
  assert.deepEqual(await run({ button: "ok", text: " Verse 2 " }), [["/live/ext/song/marker/rename", 4, "Verse 2"]]);
  assert.deepEqual(await run({ button: "delete", text: "1" }), [["/live/ext/song/marker/delete", 4]]);
  assert.deepEqual(await run(null), []);
  push("/live/song/get/current_song_time", [f(9)]);
  assert.deepEqual(await run({ button: "ok", text: "x" }), []);
  assert.equal(await live.renameMarker(), false);
});

test("track page device list: press selects, hold opens; pages past six, starts over on another track", () => {
  const { live, sent } = setup();
  live.state.connected = true;
  const fill = (n: number, trackRef: string) => { live.state.devices = { ...live.state.devices, trackRef, selected: 0,
    list: Array.from({ length: n }, (_, i) => ({ type: `Dev ${i}`, name: "x", rack: false, active: i !== 1 })) }; };
  const k = new DeviceKey(live), at = (slot: number) => ctx({ fn: "open", slot }), show = (i: number) => k.render(at(i)) as any;
  fill(3, "t:0");
  assert.deepEqual([show(0).lit, show(0).off, show(1).off, show(1).lit, show(2).device.type, show(3).blank], [true, false, true, false, "Dev 2", true]);
  let opened = 0;
  const key = { ...at(2), action: { get device() { opened++; return { id: "deck" }; } } as never };
  k.gesture(key, "press");
  assert.deepEqual([sent.at(-1), opened], [{ address: "/live/ext/device/select", args: [2] }, 0], "a press stays on Track");
  k.gesture(key, "long");
  assert.deepEqual([sent.at(-1)!.args, opened], [[2], 1]);
  fill(8, "t:0");
  assert.deepEqual([show(5).glyph, show(5).label, k.hasLong(at(4)), k.hasLong(at(5)), k.hasDouble(at(4))], ["right", "2/2", true, false, false]);
  k.gesture(at(5), "press");
  assert.deepEqual([show(0).glyph, show(1).device.type, show(3).device.type, show(4).blank], ["left", "Dev 5", "Dev 7", true]);
  fill(8, "t:1");
  assert.equal(show(0).device.type, "Dev 0");
});

test("a key that appeared before its device was known still takes a hold", async () => {
  const { live } = setup();
  live.state.connected = true;
  const k = new DeviceKey(live), got: string[] = [];
  k.gesture = (_c, g) => { got.push(g); };
  const action = { id: "k1", isDial: () => false, isKey: () => true } as any;
  await k.onWillAppear({ action, payload: { settings: { fn: "open", slot: 0 } } } as any);
  live.state.devices = { ...live.state.devices, trackRef: "t:0", selected: 0, list: [{ type: "Reverb", name: "Reverb", rack: false, active: true }] };
  k.onKeyDown({ action } as any);
  await new Promise((r) => setTimeout(r, 560));
  k.onKeyUp({ action } as any);
  assert.deepEqual(got, ["long"]);
  k.onWillDisappear({ action } as any);
});

test("device dial: press switches it on or off, double-press deletes the device it names", () => {
  const { live, sent } = setup();
  const d = new SongDial(live), c = ctx({ fn: "device" });
  assert.deepEqual([d.hasLong(c), d.hasDouble(c)], [false, true]);
  live.state.devices = { ...live.state.devices, trackRef: "t:0", selected: 0, list: [{ type: "Reverb", name: "Reverb", rack: false, active: true }] };
  d.gesture(c, "press");
  assert.equal(sent.at(-1)!.address, "/live/ext/device/toggle_active");
  d.gesture(c, "double");
  assert.equal(sent.at(-1)!.address, "/live/ext/device/delete");
  live.state.devices.selected = -1;
  const n = sent.length;
  d.gesture(c, "double");
  assert.equal(sent.length, n, "nothing named, nothing deleted");
});

test("Group: the script wraps the device; the shortcut only when it asks for it, once, after our own press", async () => {
  const { live, sent, push } = setup();
  const keys: string[] = [];
  live.keystroke = (name) => { keys.push(name); };
  live.state.devices = { ...live.state.devices, trackRef: "t:0", selected: 0, list: [{ type: "Analog", name: "Analog", rack: false, active: true }] };
  const press = () => new DeviceKey(live).gesture(ctx({ fn: "macros" }), "press");
  const answer = async (a: string) => { push("/live/ext/device/wrap", [a]); await new Promise((r) => setTimeout(r, 200)); };
  await answer("shortcut");
  assert.deepEqual(keys, [], "nobody pressed");
  press();
  assert.equal(sent.at(-1)!.address, "/live/ext/device/wrap");
  await answer("wrapped");
  assert.deepEqual(keys, []);
  press();
  await answer("shortcut");
  await answer("shortcut");
  assert.deepEqual(keys, ["group"]);
});

test("plug-in window key: opens or closes the window, and is lit while it is open", () => {
  const { live, sent } = setup();
  const k = new DeviceKey(live), c = ctx({ fn: "plugin-window" });
  const state = (open: number) => live.state.apply("/live/ext/device/get/state", ["t:0", 0, 1, "Diva", "Diva", 0, 1, 1, 0, 0, 0, "VST", open]);
  state(0);
  assert.deepEqual([k.render(c).lit, k.render(c).dim], [false, false]);
  state(1);
  assert.equal(k.render(c).lit, true);
  k.gesture(c, "press");
  assert.equal(sent.at(-1)!.address, "/live/ext/device/toggle_editor");
});

test("zoom keys repeat while held, one at a time, and stop on release; other keys run once", async () => {
  const { live } = setup();
  live.menus.checked = async () => false;
  let clicks = 0, running = 0, most = 0;
  live.menu = async () => { clicks++; most = Math.max(most, ++running); await new Promise((r) => setTimeout(r, 20)); running--; return true; };
  const k = new TransportKey(live);
  const event = (id: string, fn: string) => ({ action: { id, isKey: () => true, isDial: () => false, setImage: async () => {}, setTitle: async () => {} }, payload: { settings: { fn } } }) as any;
  const zoom = event("z", "display-zoom-in"), once = event("w", "second-window");
  k.onWillAppear(zoom); k.onWillAppear(once);
  k.onKeyDown(once);
  await new Promise((r) => setTimeout(r, 600));
  k.onKeyUp(once);
  assert.equal(clicks, 1);
  k.onKeyDown(zoom); k.onKeyUp(zoom);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(clicks, 2, "a tap is one step");
  k.onKeyDown(zoom);
  await new Promise((r) => setTimeout(r, 800));
  k.onKeyUp(zoom);
  const held = clicks;
  assert.ok(held >= 5, String(held));
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(clicks <= held + 1 && most === 1);
  k.onWillDisappear(zoom); k.onWillDisappear(once);
});

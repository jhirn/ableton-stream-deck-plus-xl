/**
 * Every key command the deck knows, by name. Transport keys use one; Command keys map press / double /
 * long-press to any of them. Names are also what the generator writes into settings.
 */
import type { Live } from "./live.js";
import type { LiveState } from "./state.js";
import { COLORS, type Glyph } from "../render/svg.js";
import { rangeLabel, canMove } from "../logic/block.js";
import { Live as LiveClass } from "./live.js";

/** How a key looks: an icon, or text when Live's own control is text. */
interface Look {
  glyph?: Glyph;
  label?: string;
  /** Fill while lit. */
  accent?: string;
  /** Icon colour while not lit. */
  tint?: string;
  /** Raised button (Play, Stop, Record). */
  raised?: boolean;
}

export interface Command extends Look {
  run(live: Live): void | Promise<unknown>;
  /** Runs again while the key is held (each time once the last one is done). */
  repeat?: boolean;
  /** Momentary commands also get the key release. */
  release?(live: Live): void;
  lit?(s: LiveState, live: Live): boolean;
  /** Like `lit`, but only the icon changes colour, to `active` (Live's Play button). */
  on?(s: LiveState, live: Live): boolean;
  active?: string;
  dim?(s: LiveState, live: Live): boolean;
  /** Dynamic bottom label. */
  info?(s: LiveState, live: Live): string;
  /** Track listeners the command's state needs (Live.trackKey). */
  needs?(live: Live): string[];
  /** Polled state it shows ("cpu", "midi-keyboard"). */
  poll?: string;
}

const toggle = (prop: Parameters<Live["toggleSong"]>[0], look: Look): Command => ({
  ...look, run: (l) => l.toggleSong(prop), lit: (s) => !!s.song[prop],
});
const flag = (f: Parameters<Live["toggleFlag"]>[0], look: Look): Command => ({
  ...look, run: (l) => l.toggleFlag(f), lit: (s) => !!s.flags[f],
});
const method = (m: string, look: Look): Command => ({ ...look, run: (l) => l.song(m) });
const show = (view: string, look: Look): Command => ({ ...look, run: (l) => l.osc.send("/live/ext/view/show", view) });

/** Keys with a Live-style icon carry no text; a `label` next to a glyph becomes a small caption, only where the
 * icon alone would be ambiguous. */
export const COMMANDS: Record<string, Command> = {
  // transport
  play: { glyph: "play", raised: true, accent: COLORS.play, tint: COLORS.play, lit: (s) => !!s.song.is_playing,
    run: (l) => (l.state.song.is_playing ? l.song("stop_playing") : l.play()) },
  stop: method("stop_playing", { glyph: "stop", raised: true }),
  continue: { glyph: "play", label: "Continue", active: COLORS.play, on: (s) => !!s.song.is_playing,
    run: (l) => l.song("continue_playing") },
  record: toggle("record_mode", { glyph: "record", raised: true, accent: COLORS.rec, tint: COLORS.rec }),
  "session-record": toggle("session_record", { glyph: "session-record", label: "Session", accent: COLORS.rec }),
  loop: toggle("loop", { glyph: "loop" }),
  metronome: toggle("metronome", { glyph: "metronome" }),
  overdub: toggle("arrangement_overdub", { glyph: "plus" }),
  "punch-in": toggle("punch_in", { glyph: "punch-in" }),
  "punch-out": toggle("punch_out", { glyph: "punch-out" }),
  link: toggle("is_ableton_link_enabled", { label: "Link", accent: COLORS.alt }),
  capture: method("capture_midi", { glyph: "capture" }),
  "capture-scene": method("capture_and_insert_scene", { glyph: "capture", label: "Scene" }),
  "tap-tempo": { label: "Tap", run: (l) => l.song("tap_tempo"),
    info: (s) => (s.song.tempo ? s.song.tempo.toFixed(2) : "") },
  "nudge-up": { label: "Nudge +", run: (l) => l.setSong("nudge_up", 1),
    release: (l) => l.setSong("nudge_up", 0), lit: (s) => !!s.song.nudge_up },
  "nudge-down": { label: "Nudge −", run: (l) => l.setSong("nudge_down", 1),
    release: (l) => l.setSong("nudge_down", 0), lit: (s) => !!s.song.nudge_down },
  "stop-all-clips": method("stop_all_clips", { glyph: "stop", label: "Stop Clips" }),
  "back-to-arranger": { glyph: "back-to-arranger", label: "Arrangement", accent: COLORS.alert, lit: (s) => !!s.song.back_to_arranger,
    run: (l) => l.setSong("back_to_arranger", 0) },
  "set-cue": method("set_or_delete_cue", { label: "Set" }),
  "prev-cue": method("jump_to_prev_cue", { glyph: "left", label: "Locator" }),
  "next-cue": method("jump_to_next_cue", { glyph: "right", label: "Locator" }),
  undo: method("undo", { glyph: "undo" }),
  redo: method("redo", { glyph: "redo" }),
  "new-audio-track": { glyph: "new-audio", run: (l) => l.createTrack("audio") },
  "new-midi-track": { glyph: "new-midi", run: (l) => l.createTrack("midi") },
  "new-return-track": { glyph: "plus", label: "Return", run: (l) => l.createTrack("return") },
  "duplicate-track": { glyph: "duplicate", run: (l) => l.duplicateTrack(l.state.selected?.ref ?? null),
    dim: (s) => !s.selected || !s.selected.ref.startsWith("t:") },
  // Freeze / Flatten: menu only in Live (no API, no shortcut): clicked through System Events
  freeze: { glyph: "freeze", accent: COLORS.freeze, lit: (s) => frozen(s),
    run: (l) => void l.menu(["Freeze Track", "Freeze Tracks", "Unfreeze Track", "Unfreeze Tracks"]),
    needs: (l) => (l.state.selected ? [LiveClass.trackKey("is_frozen", l.state.selected.ref)] : []) },
  flatten: { glyph: "flatten", label: "Flatten", dim: (s) => !frozen(s),
    run: (l) => void l.menu(["Flatten Track", "Flatten Tracks"]),
    needs: (l) => (l.state.selected ? [LiveClass.trackKey("is_frozen", l.state.selected.ref)] : []) },
  "midi-keyboard": menuToggle("midi-keyboard", "Computer MIDI Keyboard", "midi-keys"),
  "automation-mode": menuToggle("automation-mode", "Automation Mode", "automation-mode"),     // show/hide automation
  "second-window": menuToggle("second-window", "Second Window", "windows"),
  "display-zoom-in": { glyph: "zoom-in", repeat: true, run: (l) => l.menu(["Zoom>Zoom In"]) },          // View > Zoom: all of Live's window
  "display-zoom-out": { glyph: "zoom-out", repeat: true, run: (l) => l.menu(["Zoom>Zoom Out"]) },

  // song / view flags (extension)
  "draw-mode": flag("draw_mode", { glyph: "draw" }),
  follow: flag("follow_song", { glyph: "follow" }),
  "automation-arm": flag("session_automation_record", { glyph: "automation-arm" }),
  "start-stop-sync": flag("start_stop_sync", { glyph: "start-stop-sync", accent: COLORS.alt }),
  "re-enable-automation": { glyph: "re-enable-automation", accent: COLORS.alert, run: (l) => l.song("re_enable_automation"),
    lit: (s) => !!s.flags.re_enable_automation_enabled },
  "session-arrangement": { glyph: "session", label: "Session / Arr.", run: (l) => l.toggleView("Session", "Arranger") },
  "clip-device": { glyph: "device", label: "Clip / Device", run: (l) => l.toggleView("Detail/Clip", "Detail/DeviceChain") },
  "scroll-left": { glyph: "left", label: "Scroll", run: (l) => l.scroll("h", -4) },
  "scroll-right": { glyph: "right", label: "Scroll", run: (l) => l.scroll("h", 4) },
  "scroll-up": { glyph: "up", label: "Scroll", run: (l) => l.scroll("v", -4) },
  "scroll-down": { glyph: "down", label: "Scroll", run: (l) => l.scroll("v", 4) },
  "browser-toggle": { glyph: "browser", run: (l) => l.toggleView("Browser") },
  "mixer-view": { glyph: "mixer", run: (l) => l.keystroke("cmd+alt+m") },
  cpu: { label: "CPU", run: () => {}, info: (s) => `${Math.round(s.cpu * 100)} %`,
    lit: (s) => s.cpu > 0.8, accent: COLORS.rec, poll: "cpu" },

  // keystroke-only commands (need the macOS keystroke permission)
  "undo-history": { glyph: "history", run: (l) => l.keystroke("undo-history") },
  "plugin-windows": { glyph: "window", run: (l) => l.keystroke("plugin-windows") },
  "take-lanes": { glyph: "list", label: "Take Lanes", run: (l) => l.keystroke("take-lanes") },
  group: { glyph: "rack", label: "Group", run: (l) => l.keystroke("group") },

  // selection / navigation
  "track-prev": { glyph: "left", label: "Track", run: (l) => l.selectTrackDelta(-1) },
  "track-next": { glyph: "right", label: "Track", run: (l) => l.selectTrackDelta(1) },
  "device-prev": { glyph: "left", label: "Device", run: (l) => l.selectDeviceDelta(-1) },
  "device-next": { glyph: "right", label: "Device", run: (l) => l.selectDeviceDelta(1) },
  "tracks-left": blockCmd(-1, "left"),
  "tracks-right": blockCmd(1, "right"),
  "tracks-page-left": blockCmd("-block", "left2"),
  "tracks-page-right": blockCmd("block", "right2"),
  "bank-prev": { glyph: "left", label: "Bank", run: (l) => l.bankDelta(-1) },
  "bank-next": { glyph: "right", label: "Bank", run: (l) => l.bankDelta(1) },
  "hot-swap": { glyph: "hot-swap", accent: COLORS.rec, run: (l) => l.toggleHotswap(), lit: (s) => s.hotswap.active },
  "show-browser": show("Browser", { glyph: "browser" }),
  "show-devices": show("Detail/DeviceChain", { glyph: "device" }),
  "show-clip": show("Detail/Clip", { glyph: "clips" }),
  "show-session": show("Session", { glyph: "session" }),
  "show-arranger": show("Arranger", { glyph: "arrangement" }),
};

/** A menu item with a checkmark (live.ts MENU_CHECKS); dim while its state can't be read. */
function menuToggle(key: string, item: string, glyph: Glyph): Command {
  return { glyph, lit: (s) => s.checks[key] === true, dim: (s) => s.checks[key] == null, run: (l) => void l.menu([item]), poll: key };
}

function frozen(s: LiveState): boolean {
  return !!s.selected && Number(s.prop(s.selected.ref, "is_frozen") ?? 0) === 1;
}

function blockCmd(delta: number | "block" | "-block", glyph: Glyph): Command {
  const step = (live: Live) => (delta === "block" ? live.blockWidth : delta === "-block" ? -live.blockWidth : delta);
  return {
    glyph,
    run: (l) => l.moveBlock(delta),
    dim: (s, l) => !canMove(s.offset, step(l), l.blockWidth, s.tracks.length),
    info: (s, l) => rangeLabel(s.offset, l.blockWidth, s.tracks.length),
  };
}

/** Commands of the form "keys:cmd+alt+z" send that keystroke; "load:<path>" loads a browser item. */
export function commandFor(name: string | undefined): Command | null {
  if (!name) return null;
  if (COMMANDS[name]) return COMMANDS[name];
  if (name.startsWith("keys:")) {
    const combo = name.slice(5);
    return { label: combo, run: (l) => l.keystroke(combo) };
  }
  if (name.startsWith("load:")) {
    const path = name.slice(5);
    return { label: path.split("/").pop() ?? path, run: (l) => l.load(path) };
  }
  return null;
}

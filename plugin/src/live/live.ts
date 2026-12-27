/** Live: the OSC client, the state it feeds, and the commands the actions call. */
import { OscClient } from "../osc/client.js";
import type { OscArg } from "../osc/codec.js";
import { LiveState, ON_DEMAND_SONG_PROPS, SONG_FLAGS, SONG_PROPS, type SongFlag, type SongProp } from "./state.js";
import { moveOffset, clampOffset } from "../logic/block.js";
import { resolveTarget, type Ref } from "../logic/refs.js";
import { controlProp, type Control } from "../logic/mixer.js";
import { halves } from "../logic/params.js";
import { UNITY } from "../logic/format.js";
import { askMarkerName } from "./ask.js";
import { Scroller } from "./scroll.js";
import { sendKeystroke } from "./keystroke.js";
import { Menus } from "./menus.js";
import { compareVersions } from "./installer.js";

/** Song methods in stock AbletonOSC (/live/song/<name>). */
export const SONG_METHODS = ["start_playing", "stop_playing", "continue_playing", "undo", "redo", "tap_tempo",
  "stop_all_clips", "capture_midi", "trigger_session_record", "set_or_delete_cue", "jump_to_next_cue",
  "jump_to_prev_cue", "re_enable_automation", "capture_and_insert_scene", "create_audio_track",
  "create_midi_track", "duplicate_track"] as const;

/** Settings Live only shows as a checkmark in its menus: poll name -> menu item. */
const MENU_CHECKS: Record<string, string> = { "midi-keyboard": "Computer MIDI Keyboard", "automation-mode": "Automation Mode",
  "second-window": "Second Window" };

export class Live {
  readonly state = new LiveState();
  /** Desired track listeners: "prop|ref|extra" -> args. */
  private active = new Set<string>();
  log: (m: string) => void = () => {};
  /** Block width, set by the action registry from the slots in use. */
  blockWidth = 6;
  devicePageWidth = 6;

  constructor(readonly osc: OscClient) {
    osc.on("message", (m: { address: string; args: never[] }) => {
      if (this.state.apply(m.address, m.args)) {
        if (m.address === "/live/ext/song/get/tracks") this.clampBlock();
        if (m.address === "/live/ext/track/get/color") this.learnColor(String(m.args[0]), Number(m.args[1]));
        if (this.state.devicePageFollow) {
          this.state.devicePageFollow = false;
          const sel = this.state.devices.selected;
          if (sel >= 0) this.state.devicePage = Math.floor(sel / this.devicePageWidth);
        }
        this.state.changed(m.address);
      }
    });
    osc.on("/live/ext/ping", (args: unknown[]) => {
      const running = String(args[1] ?? "");
      const setup = this.state.setup;
      if (running !== setup.running) {
        setup.running = running;
        // Live runs the bundled script (or newer): the install/restart instructions are done.
        if (!setup.bundled || compareVersions(running, setup.bundled) >= 0) setup.message = "";
        this.state.changed("setup");
      }
    });
    osc.on("/live/ext/device/wrap", (args: unknown[]) => this.wrapAnswer(String(args[0])));
    osc.on("connected", () => this.state.setConnected(true));
    osc.on("disconnected", () => this.state.setConnected(false));
    for (const p of SONG_PROPS) if (!ON_DEMAND_SONG_PROPS.has(p)) osc.listen(`/live/song/start_listen/${p}`);
    osc.listen("/live/ext/song/start_listen/tracks");
    osc.listen("/live/ext/view/start_listen/selected_track");
    osc.listen("/live/ext/device/start_listen/state");
    osc.listen("/live/ext/browser/start_listen/hotswap");
    for (const f of SONG_FLAGS) osc.listen(`/live/ext/song/start_listen/${f}`);
    osc.listen("/live/ext/loudness/start_listen");
  }

  /** Things Live has no listener for, polled every 2 s only while a key shows them: "cpu" and the MENU_CHECKS. */
  private pollTimer: NodeJS.Timeout | undefined;
  private polled = new Set<string>();
  setPolls(wanted: Set<string>): void {
    this.polled = wanted;
    if (wanted.size && !this.pollTimer) {
      this.pollTimer = setInterval(() => this.poll(), 2000);
      this.pollTimer.unref?.();
      this.poll();
    } else if (!wanted.size && this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
  }

  private poll(): void {
    if (!this.state.connected) return;
    if (this.polled.has("cpu")) this.osc.send("/live/application/get/average_process_usage");
    for (const key of Object.keys(MENU_CHECKS)) if (this.polled.has(key)) void this.readCheck(key);
  }

  private async readCheck(key: string): Promise<void> {
    const on = await this.menus.checked(MENU_CHECKS[key]);
    if (on !== this.state.checks[key]) {
      this.state.checks[key] = on;
      this.state.changed(key);
    }
  }

  readonly menus = new Menus((m) => this.log(m));
  /** Click one of Live's menu items (first name found). */
  async menu(names: string[]): Promise<boolean> {
    const ok = await this.menus.click(names);
    for (const [key, item] of Object.entries(MENU_CHECKS)) if (names.includes(item)) setTimeout(() => void this.readCheck(key), 150);
    return ok;
  }

  // --- track colour and name -------------------------------------------------------------------
  private pendingColor: { ref: string; index: number } | null = null;
  /** Called when the palette learns a colour (the plugin persists it). */
  onPaletteLearned: (learned: Record<number, number>) => void = () => {};

  setTrackColor(ref: Ref | null, index: number): void {
    if (!ref) return;
    this.pendingColor = { ref, index };
    this.osc.send("/live/ext/track/set_color", ref, index);
  }

  private learnColor(ref: string, rgb: number): void {
    const p = this.pendingColor;
    if (!p || p.ref !== ref) return;
    this.pendingColor = null;
    if (this.state.palette.learn(p.index, rgb)) this.onPaletteLearned(this.state.palette.learned);
  }

  renameTrack(ref: Ref | null, name: string): void {
    if (ref && name) this.osc.send("/live/ext/track/set/name", ref, name);
  }

  duplicateTrack(ref: Ref | null): void {
    if (ref) this.osc.send("/live/ext/track/duplicate", ref);
  }

  createTrack(kind: "midi" | "audio" | "return"): void {
    this.osc.send("/live/ext/song/create_track", kind);
  }

  toggleFlag(flag: SongFlag): void {
    this.osc.send(`/live/ext/song/set/${flag}`, this.state.flags[flag] ? 0 : 1);
  }

  toggleView(name: string, other?: string): void {
    if (other) this.osc.send("/live/ext/view/toggle", name, other);
    else this.osc.send("/live/ext/view/toggle", name);
  }

  /** What the deck should say about the control surface, or "" when Live runs the bundled version. */
  setupNotice(): string {
    const s = this.state.setup;
    if (!this.state.connected) return s.message;
    if (s.bundled && s.running && compareVersions(s.bundled, s.running) > 0) return `Restart Live to load LiveDeck ${s.bundled}.`;
    return "";
  }

  // --- references -----------------------------------------------------------------------------
  ref(target: string | undefined): Ref | null {
    const s = this.state;
    return resolveTarget(target, { selected: s.selected?.ref ?? null, offset: s.offset,
      nTracks: s.tracks.length, nReturns: s.returns.length });
  }

  get nSends(): number {
    return this.state.returns.length;
  }

  // --- listener bookkeeping -------------------------------------------------------------------
  /** Make the on-demand listeners exactly `wanted` (keys from trackKey / songKey). */
  syncTrackListeners(wanted: Set<string>): void {
    for (const k of this.active) if (!wanted.has(k)) {
      const { address, args } = Live.listenOf(k);
      this.osc.unlisten(address, ...args);
      this.active.delete(k);
      if (address.endsWith("/meters")) this.state.meters.delete(String(args[0]));   // a level goes stale at once
    }
    for (const k of wanted) if (!this.active.has(k)) {
      const { address, args } = Live.listenOf(k);
      this.osc.listen(address, ...args);
      this.active.add(k);
    }
  }

  static readonly TIMELINE = JSON.stringify(["@timeline"]);

  /** A song property listened to only while shown (current_song_time pushes ~100×/s while playing). */
  static songKey(prop: string): string {
    return JSON.stringify(["@song", prop]);
  }

  static listenOf(key: string): { address: string; args: OscArg[] } {
    const [head, ...rest] = JSON.parse(key) as [string, ...OscArg[]];
    if (head === "@timeline") return { address: "/live/ext/song/start_listen/timeline", args: [] };
    if (head === "@song") return { address: `/live/song/start_listen/${rest[0]}`, args: [] };
    return { address: `/live/ext/track/start_listen/${head}`, args: rest };
  }

  static trackKey(prop: string, ref: Ref, ...extra: number[]): string {
    return JSON.stringify([prop, ref, ...extra]);
  }

  // --- song -----------------------------------------------------------------------------------
  song(method: (typeof SONG_METHODS)[number] | string): void {
    this.osc.send(`/live/song/${method}`);
  }

  setSong(prop: SongProp | string, value: number | boolean): void {
    const v = typeof value === "boolean" ? (value ? 1 : 0) : value;
    this.osc.send(`/live/song/set/${prop}`, prop === "tempo" || prop.startsWith("loop_") || prop === "current_song_time"
      ? { type: "f", value: v } : v);
  }

  toggleSong(prop: SongProp): void {
    this.setSong(prop, this.state.song[prop] ? 0 : 1);
  }

  // --- tracks ---------------------------------------------------------------------------------
  /** Toggled in Live from Live's own value: the deck's copy can lag behind (new tracks, moved indexes). */
  toggleTrack(ref: Ref | null, prop: "mute" | "solo" | "arm"): void {
    if (ref) this.osc.send(`/live/ext/track/toggle/${prop}`, ref);
  }

  /** Monitor: In → Auto → Off → In (Live: 0 = In, 1 = Auto, 2 = Off), cycled in Live. */
  cycleMonitor(ref: Ref | null): void {
    if (ref) this.osc.send("/live/ext/track/cycle_monitoring", ref);
  }

  stopTrack(ref: Ref | null): void {
    if (ref) this.osc.send("/live/ext/track/stop_all_clips", ref);
  }

  selectTrack(ref: Ref | null): void {
    if (ref) this.osc.send("/live/ext/view/set/selected_track", ref);
  }

  selectTrackDelta(delta: number, includeReturns = true): void {
    this.osc.send("/live/ext/view/select_track_delta", delta, includeReturns ? 1 : 0);
  }

  nudgeControl(ref: Ref | null, control: Control, delta: number): void {
    if (!ref) return;
    const { prop, extra } = controlProp(control);
    this.osc.send(`/live/ext/track/nudge/${prop}`, ref, ...extra, { type: "f", value: delta });
  }

  setControl(ref: Ref | null, control: Control, value: number): void {
    if (!ref) return;
    const { prop, extra } = controlProp(control);
    this.osc.send(`/live/ext/track/set/${prop}`, ref, ...extra, { type: "f", value });
  }

  /** Move the playhead: by the grid the Arrangement shows, by bars, or from locator to locator. The start point
   *  stays; playback goes on from the new place. */
  stepStart(kind: "grid" | "bar" | "marker", steps: number): void {
    this.osc.send("/live/ext/song/start_point/step", kind, steps);
  }

  /** Move the start point to the playhead: Play begins there from now on. */
  startHere(): void {
    this.osc.send("/live/ext/song/start_point/here");
  }

  /** Play from the start point, wherever the playhead is. */
  play(): void {
    this.osc.send("/live/ext/song/play");
  }

  ask = askMarkerName;
  private asking = false;
  /** Stopped on a locator: remove it. Anywhere else: a new one at the playhead. */
  toggleMarker(): void {
    this.osc.send("/live/ext/song/marker/toggle");
  }

  /** Stopped on a locator: a window to rename (or delete) it. False if there is none. */
  async renameMarker(): Promise<boolean> {
    const { song, timeline } = this.state;
    const cue = song.is_playing ? undefined : timeline.locators.find((l) => Math.abs(l.time - (song.current_song_time ?? 0)) < 1e-3);
    if (!cue) return false;
    if (this.asking) return true;
    this.asking = true;
    try {
      const a = await this.ask(cue.name, this.log), time = { type: "f" as const, value: cue.time };
      if (a?.button === "delete") this.osc.send("/live/ext/song/marker/delete", time);
      else if (a?.text.trim()) this.osc.send("/live/ext/song/marker/rename", time, a.text.trim());
    } finally { this.asking = false; }
    return true;
  }

  /** 0 dB ⇄ −inf for volume-like controls (a send's 0 dB is its maximum); centre for pan. */
  toggleUnity(ref: Ref | null, control: Control): void {
    const v = this.state.mixerValue(ref, control);
    if (control === "panning") return this.setControl(ref, control, 0);
    const unity = control.startsWith("send:") ? v?.max ?? 1 : UNITY;
    this.setControl(ref, control, v && Math.abs(v.value - unity) < 1e-3 ? 0 : unity);
  }

  // --- block ----------------------------------------------------------------------------------
  moveBlock(delta: number | "block" | "-block"): void {
    const s = this.state;
    const o = moveOffset(s.offset, delta, this.blockWidth, s.tracks.length);
    if (o !== s.offset) {
      s.offset = o;
      s.changed("block");
    }
  }

  clampBlock(): void {
    const s = this.state;
    s.offset = clampOffset(s.offset, this.blockWidth, s.tracks.length);
  }

  // --- devices --------------------------------------------------------------------------------
  device(cmd: "toggle_active" | "toggle_chains" | "collapse" | "delete" | "toggle_editor"): void {
    this.osc.send(`/live/ext/device/${cmd}`);
  }

  selectDevice(index: number): void {
    this.osc.send("/live/ext/device/select", index);
  }

  selectDeviceDelta(d: number): void {
    this.osc.send("/live/ext/device/select_delta", d);
  }

  moveDevice(d: number): void {
    this.osc.send("/live/ext/device/move", d);
  }

  private wrapAsked = 0;
  /** Wrap in Rack. The script does it, or asks for Live's own Group (instruments) once the device chain has the focus. */
  groupDevice(): void {
    this.wrapAsked = Date.now();
    this.osc.send("/live/ext/device/wrap");
  }
  private wrapAnswer(answer: string): void {
    const asked = Date.now() - this.wrapAsked < 2000;        // only for our own press, and only once
    this.wrapAsked = 0;
    if (asked && answer === "shortcut") setTimeout(() => this.keystroke("group"), 150);
  }

  /** Bank key: select bank `b`; pressing the current bank again flips to its second half. */
  pressBank(b: number): void {
    const s = this.state;
    if (s.bank && s.bank.index === b && halves(s.bank) > 1) {
      s.half = s.half ? 0 : 1;
      s.changed("bank");
      return;
    }
    s.half = 0;
    this.osc.send("/live/ext/device/start_listen/bank", b);
  }

  bankDelta(d: number): void {
    const bank = this.state.bank;
    if (!bank) return;
    const next = Math.max(0, Math.min(bank.count - 1, bank.index + d));
    if (next !== bank.index) this.pressBank(next);
  }

  nudgeParam(index: number, delta: number): void {
    this.osc.send("/live/ext/device/param/nudge", index, { type: "f", value: delta });
  }

  resetParam(index: number): void {
    this.osc.send("/live/ext/device/param/reset", index);
  }

  moveDevicePage(d: number): void {
    const s = this.state;
    const pages = Math.max(1, Math.ceil(s.devices.list.length / this.devicePageWidth));
    const p = Math.max(0, Math.min(pages - 1, s.devicePage + d));
    if (p !== s.devicePage) {
      s.devicePage = p;
      s.changed("devicePage");
    }
  }

  // --- browser --------------------------------------------------------------------------------
  load(path: string): void {
    if (path.trim()) this.osc.send("/live/ext/browser/load", path.trim());
  }

  toggleHotswap(): void {
    this.osc.send("/live/ext/browser/toggle_hotswap");
  }

  hotswapStep(d: number): void {
    this.osc.send("/live/ext/browser/hotswap_step", d);
  }

  // --- view -----------------------------------------------------------------------------------
  zoom(axis: "h" | "v", ticks: number, modifier = false): void {
    this.osc.send("/live/ext/view/zoom", axis, ticks, modifier ? 1 : 0);
  }

  /** Scroll the Arrangement by a bit per tick, whatever the zoom. */
  readonly scroller = new Scroller((m) => this.log(m), () => this.state.changed("scroll"));
  scroll(axis: "h" | "v", ticks: number): void {
    if (axis === "h") this.scroller.scroll(ticks * 60, 0);
    else this.scroller.scroll(0, ticks * 40);
  }

  /** Live's own "fit" (its W and H keys): the whole song across, or all tracks down. Again = back to how it was. */
  async fit(axis: "h" | "v"): Promise<void> {
    this.osc.send("/live/ext/view/focus", "Arranger");
    const key = axis === "h" ? "w" : "h";
    // while the computer keyboard plays notes, Live wants Shift with its single-letter shortcuts
    this.keystroke((await this.menus.checked("Computer MIDI Keyboard")) ? `shift+${key}` : key);
  }

  keystroke(name: string): void {
    sendKeystroke(name, this.log);
  }
}

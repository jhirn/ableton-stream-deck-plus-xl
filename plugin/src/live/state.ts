/** Live's state as the deck sees it, built from AbletonOSC replies and pushes. `apply` is pure enough to test. */
import { EventEmitter } from "node:events";
import type { OscValue } from "../osc/codec.js";
import { parseBank, type Bank } from "../logic/params.js";
import { Palette } from "../logic/palette.js";

export interface MixerValue { value: number; min: number; max: number; display: string }
export interface DeviceInfo { type: string; name: string; rack: boolean; active: boolean;
  /** Plug-ins: "VST" or "AU". */
  format?: string }
export interface SelectedTrack { ref: string; name: string; type: string; color: number; canArm: boolean; nSends: number }

export const SONG_PROPS = [
  "is_playing", "record_mode", "session_record", "metronome", "loop", "loop_start", "loop_length", "tempo",
  "current_song_time", "signature_numerator", "signature_denominator", "arrangement_overdub", "punch_in",
  "punch_out", "back_to_arranger", "nudge_up", "nudge_down", "is_ableton_link_enabled",
] as const;
export type SongProp = (typeof SONG_PROPS)[number];
/** Song props listened to only while a key or dial shows them (they push often). */
export const ON_DEMAND_SONG_PROPS = new Set<string>(["current_song_time"]);
/** Song / song.view flags from the extension (/live/ext/song/get/<flag>). */
export const SONG_FLAGS = ["follow_song", "draw_mode", "session_automation_record", "re_enable_automation_enabled",
  "start_stop_sync"] as const;
export type SongFlag = (typeof SONG_FLAGS)[number];

export class LiveState extends EventEmitter {
  connected = false;
  song: Partial<Record<SongProp, number>> = {};
  flags: Partial<Record<SongFlag, number>> = {};
  /** Live's average CPU load, 0..1 (polled). */
  cpu = 0;
  /** Computer MIDI Keyboard on/off, read from Live's Options menu (polled); null = unknown. */
  /** Menu items with a checkmark (live.ts MENU_CHECKS): on, off, or null when unknown. */
  checks: Record<string, boolean | null> = {};
  readonly palette = new Palette();
  /** The optional loudness device on the Main track (LUFS). */
  loudness = { present: false, name: "", momentary: null as number | null, short: null as number | null,
    integrated: null as number | null };
  tracks: { name: string; type: string }[] = [];
  returns: string[] = [];
  /** Track, return and Main colours, in Live's order. */
  colors: number[] = [];
  /** Start point (where Play begins), end of the Set's content and locators, in beats. */
  timeline = { start: 0, end: 0, locators: [] as { name: string; time: number }[] };
  selected: SelectedTrack | null = null;
  /** "ref|prop" or "ref|send|i" -> mixer parameter. */
  mixer = new Map<string, MixerValue>();
  /** "ref|prop" -> plain value (mute, solo, arm, current_monitoring_state, name, color, output_meter_level). */
  props = new Map<string, number | string>();
  /** ref -> left and right output level, 0..1; not `audio`: a MIDI track's level, which isn't in dB. */
  meters = new Map<string, { l: number; r: number; audio: boolean }>();
  devices = { trackRef: "", selected: -1, list: [] as DeviceInfo[], isPlugin: false, editorOpen: false, macroCount: 0, showingChains: false };
  bank: Bank | null = null;
  half = 0;
  hotswap = { active: false, name: "", item: null as null | { index: number; count: number; name: string } };
  /** Mixer track block offset and device-list page (owned by the deck, not Live). */
  offset = 0;
  devicePage = 0;
  lastLoad = "";
  /** Control-surface setup: the version the plugin bundles, the one Live runs, and what to tell the user. */
  setup = { bundled: "", running: "", message: "" };

  constructor() {
    super();
    this.setMaxListeners(100);
  }

  changed(topic = "state"): void {
    this.emit("change", topic);
  }

  setConnected(c: boolean): void {
    if (this.connected !== c) {
      this.connected = c;
      this.changed("conn");
    }
  }

  /** Apply one OSC message. Returns true when it changed something the deck shows. */
  apply(address: string, args: OscValue[]): boolean {
    const a = args;
    let m: RegExpExecArray | null;
    if ((m = /^\/live\/song\/get\/(\w+)$/.exec(address))) {
      const prop = m[1] as SongProp;
      if (!(SONG_PROPS as readonly string[]).includes(prop)) return false;
      const v = Number(a[0] === true ? 1 : a[0] === false ? 0 : a[0]);
      if (this.song[prop] === v) return false;
      this.song[prop] = v;
      return true;
    }
    if ((m = /^\/live\/ext\/song\/get\/(\w+)$/.exec(address)) && (SONG_FLAGS as readonly string[]).includes(m[1])) {
      const v = Number(a[0] === true ? 1 : a[0] === false ? 0 : a[0]);
      if (this.flags[m[1] as SongFlag] === v) return false;
      this.flags[m[1] as SongFlag] = v;
      return true;
    }
    switch (address) {
      case "/live/application/get/average_process_usage": {
        const v = Number(a[0]) / 100;
        if (Math.abs(v - this.cpu) < 0.01) return false;
        this.cpu = v;
        return true;
      }
      case "/live/ext/song/get/tracks": {
        const nT = Number(a[0]), nR = Number(a[1]);
        const tracks = [];
        for (let i = 0; i < nT; i++) tracks.push({ name: String(a[2 + i * 2]), type: String(a[3 + i * 2]) });
        this.tracks = tracks;
        this.returns = a.slice(2 + nT * 2, 2 + nT * 2 + nR).map(String);
        this.colors = a.slice(2 + nT * 2 + nR).map(Number);
        return true;
      }
      case "/live/ext/song/get/timeline": {
        const locators = [];
        for (let i = 2; i + 1 < a.length; i += 2) locators.push({ name: String(a[i]), time: Number(a[i + 1]) });
        this.timeline = { start: Number(a[0]), end: Number(a[1]), locators };
        return true;
      }
      case "/live/ext/view/get/selected_track":
        this.selected = { ref: String(a[0]), name: String(a[1]), type: String(a[2]), color: Number(a[3]),
          canArm: Boolean(Number(a[4])), nSends: Number(a[5]) };
        return true;
      case "/live/ext/device/get/state": {
        const n = Number(a[2]);
        const list: DeviceInfo[] = [];
        for (let i = 0; i < n; i++) {
          const o = 3 + i * 4;
          list.push({ type: String(a[o]), name: String(a[o + 1]), rack: Boolean(Number(a[o + 2])), active: Boolean(Number(a[o + 3])) });
        }
        const t = 3 + n * 4;
        list.forEach((d, i) => { const f = a[t + 4 + i]; if (f) d.format = String(f); });
        const prevKey = `${this.devices.trackRef}|${this.devices.selected}`;
        this.devices = { trackRef: String(a[0]), selected: Number(a[1]), list, isPlugin: Boolean(Number(a[t])), editorOpen: Boolean(Number(a[t + 4 + n] ?? 0)),
          macroCount: Number(a[t + 1] ?? 0), showingChains: Boolean(Number(a[t + 2])) };
        this.hotswap.active = Boolean(Number(a[t + 3]));
        if (prevKey !== `${this.devices.trackRef}|${this.devices.selected}`) {
          this.half = 0;
          // keep the selected device visible in the device list
          this.devicePageFollow = true;
        }
        return true;
      }
      case "/live/ext/device/get/bank": {
        const prev = this.bank?.index;
        this.bank = parseBank(a);
        if (prev !== this.bank.index) this.half = 0;
        return true;
      }
      case "/live/ext/device/get/param": {
        const p = this.bank?.params.find((x) => x.index === Number(a[0]));
        if (!p) return false;
        p.value = Number(a[1]);
        p.display = String(a[2]);
        return true;
      }
      case "/live/ext/browser/get/hotswap":
        this.hotswap.active = Boolean(Number(a[0]));
        this.hotswap.name = String(a[1] ?? "");
        if (!this.hotswap.active) this.hotswap.item = null;
        return true;
      case "/live/ext/browser/get/hotswap_item":
        this.hotswap.item = { index: Number(a[0]), count: Number(a[1]), name: String(a[2]) };
        return true;
      case "/live/ext/loudness/get": {
        const num = (v: unknown) => (typeof v === "number" ? v : null);
        this.loudness = { present: Boolean(Number(a[0])), name: String(a[1] ?? ""), momentary: num(a[2]),
          short: num(a[3]), integrated: num(a[4]) };
        return true;
      }
      case "/live/ext/browser/load":
        this.lastLoad = Number(a[0]) ? String(a[1]) : `✕ ${String(a[1])}`;
        return true;
    }
    if ((m = /^\/live\/ext\/track\/get\/(\w+)$/.exec(address))) {
      const prop = m[1];
      const ref = String(a[0]);
      if (["volume", "panning", "cue_volume", "send"].includes(prop)) {
        const o = prop === "send" ? 2 : 1;
        const key = prop === "send" ? `${ref}|send|${a[1]}` : `${ref}|${prop}`;
        const v = { value: Number(a[o]), min: Number(a[o + 1]), max: Number(a[o + 2]),
          display: String(a[o + 3]).replace(/^(-?\d+\.\d)\d+ dB$/, "$1 dB") };   // Live adds digits between steps
        const old = this.mixer.get(key);
        if (old && old.value === v.value && old.display === v.display) return false;
        this.mixer.set(key, v);
        return true;
      }
      if (prop === "meters") {
        const l = Number(a[1] ?? 0), r = Number(a[2] ?? 0), audio = Number(a[3] ?? 1) !== 0, old = this.meters.get(ref);
        if (old && old.l === l && old.r === r && old.audio === audio) return false;
        this.meters.set(ref, { l, r, audio });
        return true;
      }
      const raw = a[1];
      const v = typeof raw === "string" ? raw : Number(raw === true ? 1 : raw === false ? 0 : raw ?? 0);
      const key = `${ref}|${prop}`;
      if (this.props.get(key) === v) return false;
      this.props.set(key, v);
      return true;
    }
    return false;
  }

  /** Set when the selected device changed: the device list jumps to the page holding it. */
  devicePageFollow = false;

  mixerValue(ref: string | null, control: string): MixerValue | undefined {
    if (!ref) return undefined;
    if (control.startsWith("send:")) return this.mixer.get(`${ref}|send|${control.slice(5)}`);
    return this.mixer.get(`${ref}|${control}`);
  }

  prop(ref: string | null, prop: string): number | string | undefined {
    return ref ? this.props.get(`${ref}|${prop}`) : undefined;
  }

  trackName(ref: string | null): string {
    if (!ref) return "";
    if (ref === "m") return "Main";
    const i = Number(ref.slice(2));
    if (ref.startsWith("r:")) return this.returns[i] ?? `Return ${String.fromCharCode(65 + i)}`;
    return this.tracks[i]?.name ?? `Track ${i + 1}`;
  }

  /** Every selectable track in Live's order (tracks, returns, Main) with its colour. */
  allTracks(): { ref: string; color: number }[] {
    const refs = [...this.tracks.map((_, i) => `t:${i}`), ...this.returns.map((_, i) => `r:${i}`), "m"];
    return refs.map((ref, i) => ({ ref, color: this.colors[i] ?? -1 }));
  }

  trackType(ref: string | null): string {
    if (!ref) return "";
    if (ref === "m") return "master";
    if (ref.startsWith("r:")) return "return";
    return this.tracks[Number(ref.slice(2))]?.type ?? "audio";
  }
}

/** Dial actions: Song, Mixer, Main/Cue, Device Parameter, Browser (Hot-Swap). */
import streamDeck, { action } from "@elgato/streamdeck";
import { LiveAction, registry, type Ctx, type Settings } from "./base.js";
import { Live } from "../live/live.js";
import type { Gesture } from "../logic/gestures.js";
import { COLORS, type DialModel } from "../render/svg.js";
import { barsBeats, compact, lengthLabel, liveColor, norm01, tempoLabel, tickDelta, UNITY } from "../logic/format.js";
import { Accelerator } from "../logic/accel.js";
import { MeterModel, peakLabel } from "../logic/meter.js";
import { PAN_TICKS, SEND_TICKS, volumePos, VOLUME_TICKS } from "../logic/scale.js";
import { controlLabel, controlProp, controlsFor, nextControl, type Control } from "../logic/mixer.js";
import { slotOf } from "../logic/refs.js";
import { pageLabel, paramForSlot } from "../logic/params.js";
import { PAGES, PROFILE } from "./track-edit.js";

const NO_LIVE: DialModel = { title: "Live", value: "Not connected", dim: true };
const now = () => performance.now() / 1000;
/** "2.1.1" -> "2", "2.3.1" -> "2.3". */
const short = (pos: string) => pos.replace(/\.1$/, "").replace(/\.1$/, "");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// -------------------------------------------------------------------------------------------------
// Song Dial
// -------------------------------------------------------------------------------------------------
export type SongFn = "position" | "loop" | "loop-length" | "track" | "device" | "zoom" | "scroll" | "tempo" | "browse";

@action({ UUID: "io.github.livedeck.song-dial" })
export class SongDial extends LiveAction<Settings & { fn?: SongFn }> {
  override needs(ctx: Ctx): string[] {
    const fn = this.fn(ctx);
    return fn === "position" ? [Live.songKey("current_song_time"), Live.TIMELINE] : [];
  }

  private fn(ctx: Ctx): SongFn {
    return (ctx.settings.fn as SongFn) ?? "position";
  }

  override hasDouble(ctx: Ctx): boolean { return ["position", "zoom", "device"].includes(this.fn(ctx)); }

  override hasLong(ctx: Ctx): boolean { return this.hasDouble(ctx) && this.fn(ctx) !== "device"; }

  private timeline(playhead: number): DialModel["timeline"] {
    const { song, timeline: t } = this.live.state;
    const loop = { start: song.loop_start ?? 0, end: (song.loop_start ?? 0) + (song.loop_length ?? 0), on: !!song.loop };
    return { start: t.start, loop, playhead, markers: t.locators.map((l) => l.time), end: Math.max(t.end, t.start, loop.end, playhead, 16) };
  }

  private barBeats(): number {
    const s = this.live.state.song;
    return (s.signature_numerator ?? 4) * (4 / (s.signature_denominator ?? 4));
  }

  override render(ctx: Ctx): DialModel {
    const s = this.live.state;
    if (!s.connected) return NO_LIVE;
    const song = s.song;
    const num = song.signature_numerator ?? 4, den = song.signature_denominator ?? 4;
    switch (this.fn(ctx)) {
      case "position":
      {
        // the title says what turning does: move the playhead by the grid, or from marker to marker. Small: the start point
        const t = s.timeline, head = song.current_song_time ?? 0, markers = !!ctx.local.markers;
        const here = (time: number) => Math.abs(time - head) < 1e-3, loop = song.loop_start ?? 0;
        // marker mode also stops at the loop's ends; a locator in the same place shows its own name
        const at = t.locators.find((l) => here(l.time))?.name
          ?? (!markers || !song.loop_length ? undefined : here(loop) ? "L. Start" : here(loop + song.loop_length) ? "L. End" : undefined);
        return { title: markers ? "Marker" : "Playhead", icon: "start-point", owner: at,
          value: barsBeats(head, num, den), aside: barsBeats(t.start, num, den),
          timeline: this.timeline(head) };
      }
      case "loop":
      {
        const start = song.loop_start ?? 0, length = song.loop_length ?? 0, at = (b: number) => short(barsBeats(b, num, den));
        return { title: "Loop", icon: "loop", owner: song.loop ? "On" : "Off", lit: !!song.loop,
          value: `${at(start)} – ${at(start + length)}`, sub: lengthLabel(length, num, den) };
      }
      case "loop-length":
        return { title: "Loop length", icon: "loop", owner: song.loop ? "On" : "Off", lit: !!song.loop,
          value: lengthLabel(song.loop_length ?? 0, num, den) };
      case "track": {
        const sel = s.selected;
        if (!sel) return { title: "Track", value: "—", dim: true };
        const all = s.allTracks();
        return { title: "Track", value: sel.name, picker: { colors: all.map((t) => liveColor(t.color)), pinned: s.returns.length + 1,
          index: Math.max(0, all.findIndex((t) => t.ref === sel.ref)), color: liveColor(sel.color),
          kind: sel.type === "midi" ? "MIDI" : sel.type === "master" ? "Main" : cap(sel.type) } };
      }
      case "device": {
        const { list, selected } = s.devices, d = list[selected];
        // Live has something selected on any track with devices: if not one of these, one inside a rack
        return { title: "Device", icon: "device", owner: d ? `${selected + 1}/${list.length}` : "",
          value: d ? compact(d.rack ? d.name : d.type, 16) : list.length ? "Inside a rack" : "No devices", dim: !d };
      }
      case "zoom":
        return { title: this.live.scroller.denied ? "Zoom" : "Scroll", icon: "zoom", value: ctx.local.vertical ? "Vertical" : "Horizontal",
          hint: this.live.scroller.denied ? "Scroll needs permission"
            : !ctx.local.vertical ? "Hold and turn: zoom" : ctx.local.one ? "Zoom: selected track" : "Zoom: all tracks" };
      case "scroll":
        return { title: "Scroll", icon: "follow", value: "View", hint: "Hold: up and down" };
      case "tempo":
        return { title: "Tempo", icon: "metronome", owner: "Press: tap", value: tempoLabel(song.tempo ?? 120),
          progress: norm01(song.tempo ?? 120, 60, 200) };
      case "browse": {
        const h = s.hotswap;
        return { title: "Browse", icon: "hot-swap", owner: h.active ? "Hot-Swap" : "Press: swap", accent: h.active ? COLORS.rec : undefined,
          value: h.item ? compact(h.item.name.replace(/\.(adv|adg)$/i, ""), 18) : h.active ? compact(h.name, 18) : "—",
          progress: h.item && h.item.count > 1 ? h.item.index / (h.item.count - 1) : undefined };
      }
    }
  }

  override rotate(ctx: Ctx, ticks: number, pressed: boolean): void {
    const l = this.live, song = l.state.song;
    switch (this.fn(ctx)) {
      case "position": {
        if (ctx.local.markers && !pressed) { l.stepStart("marker", ticks); break; }      // one marker per click
        l.stepStart(pressed ? "bar" : "grid", (ctx.local.accel ??= new Accelerator()).steps(ticks));
        break;
      }
      case "loop": {
        const bar = this.barBeats();
        if (pressed) l.setSong("loop_length", Math.max(bar, (song.loop_length ?? bar) + ticks * bar));
        else l.setSong("loop_start", Math.max(0, (song.loop_start ?? 0) + ticks * bar));
        break;
      }
      case "loop-length": {
        const step = pressed ? 4 / (song.signature_denominator ?? 4) : this.barBeats();
        l.setSong("loop_length", Math.max(step, (song.loop_length ?? 4) + ticks * step));
        break;
      }
      case "track": l.selectTrackDelta(Math.sign(ticks)); break;
      case "device": l.selectDeviceDelta(Math.sign(ticks)); break;
      case "zoom": {
        const axis = ctx.local.vertical ? "v" : "h";
        const refused = l.scroller.denied;                 // macOS doesn't let us scroll: zoom, as good as it gets
        if (refused && !pressed) l.scroller.askAgain();
        if (pressed || refused) l.zoom(axis, ticks, axis === "v" && !ctx.local.one);
        else l.scroll(axis, ticks);
        break;
      }
      case "scroll": l.scroll(pressed ? "v" : "h", ticks); break;
      case "tempo": l.setSong("tempo", Math.min(999, Math.max(20, (song.tempo ?? 120) + ticks * (pressed ? 0.1 : 1)))); break;
      case "browse": l.hotswapStep(Math.sign(ticks)); break;
    }
  }

  override gesture(ctx: Ctx, g: Gesture): void {
    const l = this.live;
    if (this.fn(ctx) === "position") {
      if (g === "double") ctx.local.markers = !ctx.local.markers;       // turn by the visible grid ⇄ from marker to marker
      else if (g === "long") this.rename(ctx);
      else if (ctx.local.markers) l.toggleMarker();
      else l.startHere();
      return;
    }
    if (this.fn(ctx) === "zoom") {
      if (g === "double") ctx.local.vertical = !ctx.local.vertical;
      else if (g === "long") void l.fit(ctx.local.vertical ? "v" : "h");
      else if (ctx.local.vertical) ctx.local.one = !ctx.local.one;       // zoom all tracks ⇄ the selected one
      return;
    }
    if (this.fn(ctx) === "device") {
      const shown = l.state.devices.selected >= 0;
      if (g === "press") l.device("toggle_active");
      else if (g === "double" && shown) l.device("delete");
      return;
    }
    if (g !== "press") return;
    switch (this.fn(ctx)) {
      case "loop": case "loop-length": l.toggleSong("loop"); break;
      case "tempo": l.song("tap_tempo"); break;
      case "track": l.osc.send("/live/ext/view/show", "Detail/DeviceChain"); break;
      case "browse": l.toggleHotswap(); break;
      default: break;
    }
  }

  /** Rename the marker the playhead is stopped on; the dial flashes a warning if there is none. */
  private rename(ctx: Ctx): void {
    void this.live.renameMarker().then((on) => { if (!on && ctx.action.isDial()) void ctx.action.showAlert(); });
  }

  /** Playhead: tap = start here in either mode, hold = rename the marker.
   *  Scroll: the same as pressing the dial. */
  override tap(ctx: Ctx, hold: boolean): void {
    const l = this.live;
    switch (this.fn(ctx)) {
      case "position":
        if (hold) this.rename(ctx);
        else l.startHere();
        break;
      case "zoom":
        this.gesture(ctx, hold ? "long" : "press");
        registryRefresh();
        break;
      default: this.gesture(ctx, "press");
    }
  }
}

// -------------------------------------------------------------------------------------------------
// Mixer Dial
// -------------------------------------------------------------------------------------------------
interface MixerSettings extends Settings {
  track?: string;          // "selected" | "slot:N" | "r:N" | "m" | "t:N"
  controls?: string[];     // subset of volume, panning, sends
  trackPage?: number;      // page to open on a strip double-tap (0-based, in the plugin's profile)
}

@action({ UUID: "io.github.livedeck.mixer-dial" })
export class MixerDial extends LiveAction<MixerSettings> {
  private ref(ctx: Ctx<MixerSettings>) {
    return this.live.ref(ctx.settings.track);
  }

  private controls(ctx: Ctx<MixerSettings>): Control[] {
    return controlsFor(this.ref(ctx), this.live.nSends, ctx.settings.controls);
  }

  private control(ctx: Ctx<MixerSettings>): Control {
    const list = this.controls(ctx);
    const c = ctx.local.control as Control | undefined;
    return c && list.includes(c) ? c : list[0] ?? "volume";
  }

  override blockSlot(ctx: Ctx<MixerSettings>): number | null {
    return slotOf(ctx.settings.track);
  }

  override needs(ctx: Ctx<MixerSettings>): string[] {
    const ref = this.ref(ctx);
    if (!ref) return [];
    const c = this.control(ctx);
    const { prop, extra } = controlProp(c);
    const keys = [Live.trackKey(prop, ref, ...extra), Live.trackKey("color", ref)];
    if (c === "volume") keys.push(Live.trackKey("meters", ref));
    return keys;
  }

  /** The dial's meter, restarted when it moves to another track. */
  private meter(ctx: Ctx<MixerSettings>, ref: string): MeterModel {
    if (ctx.local.meterRef !== ref) Object.assign(ctx.local, { meterRef: ref, meter: new MeterModel() });
    return ctx.local.meter;
  }

  override animating(ctx: Ctx<MixerSettings>): boolean {
    return this.live.state.connected && this.control(ctx) === "volume" && !!ctx.local.meter?.active();
  }

  override hasDouble(): boolean { return true; }

  override render(ctx: Ctx<MixerSettings>): DialModel {
    const s = this.live.state;
    if (!s.connected) return NO_LIVE;
    const ref = this.ref(ctx);
    if (!ref) return { title: "—", value: "", dim: true };
    const c = this.control(ctx);
    const v = s.mixerValue(ref, c);
    const color = liveColor(Number(s.prop(ref, "color") ?? -1), COLORS.line);
    // the selected track is named once, by the track picker; dials that stay on one track carry its name
    const follows = !ctx.settings.track || ctx.settings.track === "selected";
    const pos = v ? norm01(v.value, v.min, v.max) : 0;
    let meter: DialModel["meter"], peak: DialModel["peak"];
    if (c === "volume") {
      const m = this.meter(ctx, ref), t = now(), { l, r, audio } = s.meters.get(ref) ?? { l: 0, r: 0, audio: true };
      m.update(l, r, t, !!s.song.is_playing);
      const snap = m.snapshot(t);
      meter = snap;
      if (audio) peak = { label: peakLabel(snap.peak), over: snap.peak > 0 };
    }
    return {
      title: follows && meter ? "Trk Vol" : controlLabel(c), owner: follows ? "" : s.trackName(ref), value: v ? v.display : "…",
      progress: meter ? volumePos(pos) : pos, bipolar: c === "panning", meter, peak,
      ticks: meter ? VOLUME_TICKS : c === "panning" ? PAN_TICKS : SEND_TICKS,
      track: color,
    };
  }

  override rotate(ctx: Ctx<MixerSettings>, ticks: number, pressed: boolean): void {
    this.live.nudgeControl(this.ref(ctx), this.control(ctx), levelDelta(ctx, ticks, pressed));
  }

  /** Press: next control. Double-press: unity ⇄ −inf (pan: centre). */
  override gesture(ctx: Ctx<MixerSettings>, g: Gesture): void {
    if (g === "press") {
      ctx.local.meter?.reset();
      ctx.local.control = nextControl(this.controls(ctx), this.control(ctx));
      registryRefresh();
    } else if (g === "double") {
      this.live.toggleUnity(this.ref(ctx), this.control(ctx));
    }
  }

  /** Strip tap: select the track. Double-tap: select it and open the Track page. */
  override tap(ctx: Ctx<MixerSettings>): void {
    const ref = this.ref(ctx);
    if (!ref) return;
    this.live.selectTrack(ref);
    const now = Date.now();
    if (now - (ctx.local.lastTap ?? 0) < 350) {
      ctx.local.lastTap = 0;
      const page = Number(ctx.settings.trackPage ?? PAGES.track);
      const device = ctx.action.device.id;
      streamDeck.profiles.switchToProfile(device, PROFILE, page).catch((e: unknown) =>
        streamDeck.logger.warn(`switchToProfile: ${String(e)}`));
    } else {
      ctx.local.lastTap = now;
    }
  }
}

/** Volume, pan and sends: faster turns move further; holding the dial stays fine. */
export function levelDelta(ctx: Ctx<any>, ticks: number, fine: boolean): number {
  return fine ? tickDelta(ticks, true) : tickDelta((ctx.local.accel ??= Accelerator.level()).steps(ticks), false);
}

/** A control change alters the listeners an instance needs. */
function registryRefresh(): void {
  registry.schedule(true);
}

// -------------------------------------------------------------------------------------------------
// Main / Cue dial
// -------------------------------------------------------------------------------------------------
@action({ UUID: "io.github.livedeck.main-cue-dial" })
export class MainCueDial extends LiveAction {
  private target(ctx: Ctx): Control {
    return ctx.local.cue ? "cue_volume" : "volume";
  }

  override needs(): string[] {
    return [Live.trackKey("volume", "m"), Live.trackKey("cue_volume", "m")];
  }

  override hasDouble(): boolean { return true; }

  override render(ctx: Ctx): DialModel {
    const s = this.live.state;
    if (!s.connected) return NO_LIVE;
    const main = s.mixerValue("m", "volume"), cue = s.mixerValue("m", "cue_volume");
    const t = this.target(ctx);
    return {
      title: t === "volume" ? "Main" : "Cue", owner: "Press: switch", value: "",
      rows: [
        { label: "Main", value: main?.display ?? "…", progress: main ? norm01(main.value, main.min, main.max) : 0, active: t === "volume" },
        { label: "Cue", value: cue?.display ?? "…", progress: cue ? norm01(cue.value, cue.min, cue.max) : 0, active: t === "cue_volume" },
      ],
    };
  }

  override rotate(ctx: Ctx, ticks: number, pressed: boolean): void {
    this.live.nudgeControl("m", this.target(ctx), levelDelta(ctx, ticks, pressed));
  }

  override gesture(ctx: Ctx, g: Gesture): void {
    if (g === "press") ctx.local.cue = !ctx.local.cue;
    else if (g === "double") {
      const t = this.target(ctx);
      const v = this.live.state.mixerValue("m", t);
      this.live.setControl("m", t, v && Math.abs(v.value - UNITY) < 1e-3 ? 0 : UNITY);
    }
  }

  override tap(ctx: Ctx): void {
    this.gesture(ctx, "press");
  }
}

// -------------------------------------------------------------------------------------------------
// Device Parameter Dial (follows the selected device)
// -------------------------------------------------------------------------------------------------
@action({ UUID: "io.github.livedeck.param-dial" })
export class ParamDial extends LiveAction<Settings & { slot?: number }> {
  override render(ctx: Ctx): DialModel {
    const s = this.live.state;
    if (!s.connected) return NO_LIVE;
    const slot = Number(ctx.settings.slot ?? 0);
    const p = paramForSlot(s.bank, s.half, slot);
    const dev = s.devices.list[s.devices.selected];
    const owner = slot === 0 && dev ? compact(dev.type, 12) : compact(pageLabel(s.bank, s.half), 12);
    if (!p) return { title: "—", owner, value: "", dim: true };
    return { title: compact(p.name, 12), owner, value: compact(p.display, 14),
      progress: norm01(p.value, p.min, p.max) };
  }

  override rotate(ctx: Ctx, ticks: number, pressed: boolean): void {
    const s = this.live.state;
    const p = paramForSlot(s.bank, s.half, Number(ctx.settings.slot ?? 0));
    if (!p) return;
    if (p.quantized) {
      for (let i = 0; i < Math.min(Math.abs(ticks), 4); i++) this.live.nudgeParam(p.index, Math.sign(ticks));
    } else {
      this.live.nudgeParam(p.index, tickDelta(ticks, pressed));
    }
  }

  /** Press: back to the default value. */
  override gesture(ctx: Ctx, g: Gesture): void {
    if (g !== "press") return;
    const s = this.live.state;
    const p = paramForSlot(s.bank, s.half, Number(ctx.settings.slot ?? 0));
    if (p) this.live.resetParam(p.index);
  }
}

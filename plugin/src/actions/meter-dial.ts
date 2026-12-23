/**
 * Meter Dial: a track's volume (Main by default) with its meters: level bars with the peak, stereo, plus
 * LUFS when the loudness add-on is on the Main track. Turn: volume, in every view (hold and turn: fine).
 * Press: next view, and a new peak reading. Double-press: 0 dB ⇄ −inf.
 */
import { action } from "@elgato/streamdeck";
import { levelDelta } from "./dials.js";
import { LiveAction, registry, type Ctx, type Settings } from "./base.js";
import { Live } from "../live/live.js";
import type { Gesture } from "../logic/gestures.js";
import { levelsSvg, lufsSvg, stereoSvg, type DialModel, type MeterFrame } from "../render/svg.js";
import { lufsLabel, MeterModel, meterViews, type MeterView } from "../logic/meter.js";
import { liveColor, norm01 } from "../logic/format.js";
import { volumePos } from "../logic/scale.js";

interface MeterSettings extends Settings {
  track?: string;      // default "m" (Main)
  views?: string[];    // subset of peak, stereo, lufs
}

const now = () => performance.now() / 1000;

@action({ UUID: "io.github.livedeck.meter-dial" })
export class MeterDial extends LiveAction<MeterSettings> {
  private ref(ctx: Ctx<MeterSettings>) { return this.live.ref(ctx.settings.track ?? "m"); }
  private model(ctx: Ctx<MeterSettings>): MeterModel { return (ctx.local.meter ??= new MeterModel()); }

  private views(ctx: Ctx<MeterSettings>): MeterView[] {
    return meterViews(this.live.state.loudness.present, ctx.settings.views);
  }

  private view(ctx: Ctx<MeterSettings>): MeterView {
    const list = this.views(ctx);
    return list.includes(ctx.local.view) ? ctx.local.view : list[0];
  }

  override needs(ctx: Ctx<MeterSettings>): string[] {
    const ref = this.ref(ctx);
    return ref ? [Live.trackKey("volume", ref), Live.trackKey("color", ref),
      Live.trackKey("meters", ref)] : [];
  }

  override hasDouble(): boolean { return true; }

  override animating(ctx: Ctx<MeterSettings>): boolean {
    return this.live.state.connected && this.model(ctx).active();
  }

  override render(ctx: Ctx<MeterSettings>): DialModel {
    const s = this.live.state;
    if (!s.connected) return { title: "Live", value: "Not connected", dim: true };
    const ref = this.ref(ctx);
    if (!ref) return { title: "Meter", value: "—", dim: true };
    const m = this.model(ctx);
    const t = now();
    const lr = s.meters.get(ref);
    m.update(lr?.l ?? 0, lr?.r ?? 0, t, !!s.song.is_playing);
    const snap = m.snapshot(t);
    const v = s.mixerValue(ref, "volume");
    const color = Number(s.prop(ref, "color") ?? -1);
    const f: MeterFrame = { owner: s.trackName(ref), track: color >= 0 ? liveColor(color) : undefined,
      volume: v && { display: v.display, pos: volumePos(norm01(v.value, v.min, v.max)) } };
    switch (this.view(ctx)) {
      case "peak": return { title: "Levels", value: "", svg: levelsSvg(snap, f) };
      case "stereo": return { title: "Stereo", value: "", svg: stereoSvg(snap, f) };
      case "lufs": {
        const l = s.loudness;
        return { title: "LUFS", value: "", svg: lufsSvg({ momentary: lufsLabel(l.momentary), short: lufsLabel(l.short),
          integrated: lufsLabel(l.integrated) }, f) };
      }
    }
  }

  override rotate(ctx: Ctx<MeterSettings>, ticks: number, pressed: boolean): void {
    this.live.nudgeControl(this.ref(ctx), "volume", levelDelta(ctx, ticks, pressed));
  }

  override gesture(ctx: Ctx<MeterSettings>, g: Gesture): void {
    if (g === "press") {
      const list = this.views(ctx);
      ctx.local.view = list[(list.indexOf(this.view(ctx)) + 1) % list.length];
      this.model(ctx).reset();
    } else if (g === "double") {
      this.live.toggleUnity(this.ref(ctx), "volume");
    }
    registry.schedule();
  }

  override tap(ctx: Ctx<MeterSettings>): void {
    this.gesture(ctx, "press");
  }
}

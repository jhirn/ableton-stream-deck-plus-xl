/** Key actions: Transport, Command (multi-gesture), Track, Track-block navigation, Device, Bank, Loader. */
import streamDeck, { action } from "@elgato/streamdeck";
import { LiveAction, registry, type Ctx, type Settings } from "./base.js";
import { Live } from "../live/live.js";
import { commandFor, type Command } from "../live/commands.js";
import type { Gesture } from "../logic/gestures.js";
import type { DeviceInfo } from "../live/state.js";
import { COLORS, type KeyModel } from "../render/svg.js";
import { slotOf, kindOf } from "../logic/refs.js";
import { canMove, rangeLabel } from "../logic/block.js";
import { halves } from "../logic/params.js";
import { paged } from "../logic/catalog.js";
import { openPage, PAGES, PROFILE } from "./track-edit.js";

const REPEAT_AFTER = 350, REPEAT_EVERY = 80, REPEAT_MAX = 10_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const OFFLINE: KeyModel = { title: "Live", dim: true };

function commandKey(cmd: Command | null, live: Live, title?: string): KeyModel {
  if (!cmd) return { title: title || "?", dim: true };
  const s = live.state;
  return {
    title: title || cmd.label, glyph: cmd.glyph, accent: cmd.accent, raised: cmd.raised,
    tint: cmd.on?.(s, live) ? cmd.active : cmd.tint,
    lit: cmd.lit?.(s, live) ?? false, dim: !s.connected || (cmd.dim?.(s, live) ?? false), label: cmd.info?.(s, live),
  };
}

// -------------------------------------------------------------------------------------------------
@action({ UUID: "io.github.livedeck.transport" })
export class TransportKey extends LiveAction<Settings & { fn?: string; title?: string }> {
  override polls(ctx: Ctx): string[] { const p = commandFor(ctx.settings.fn)?.poll; return p ? [p] : []; }
  override needs(ctx: Ctx): string[] { return commandFor(ctx.settings.fn)?.needs?.(this.live) ?? []; }

  override render(ctx: Ctx): KeyModel {
    return commandKey(commandFor(ctx.settings.fn ?? "play"), this.live, ctx.settings.title);
  }

  override gesture(ctx: Ctx, g: Gesture): void {
    if (g === "press") commandFor(ctx.settings.fn ?? "play")?.run(this.live);
  }

  override onKeyDown(ev: Parameters<LiveAction["onKeyDown"]>[0]): void {
    // transport fires on key-down (no gesture wait) for tight timing
    const ctx = this.ctxs.get(ev.action.id);
    const cmd = ctx && commandFor(ctx.settings.fn ?? "play");
    if (!cmd) return;
    if (cmd.repeat) void this.hold(ctx, cmd);
    else this.safe(() => void cmd.run(this.live));
  }

  /** Run now, then again and again until the key is up (or gone, or the release got lost). */
  private async hold(ctx: Ctx, cmd: Command): Promise<void> {
    const mine = (ctx.local.held = {}), end = Date.now() + REPEAT_MAX;
    try {
      await cmd.run(this.live);
      await sleep(REPEAT_AFTER);
      while (ctx.local.held === mine && this.ctxs.has(ctx.id) && Date.now() < end) {
        await cmd.run(this.live);
        await sleep(REPEAT_EVERY);
      }
    } catch (e) {
      streamDeck.logger.warn(`repeat: ${String(e)}`);
    }
  }

  override onKeyUp(ev: Parameters<LiveAction["onKeyUp"]>[0]): void {
    const ctx = this.ctxs.get(ev.action.id);
    if (ctx) ctx.local.held = undefined;
    const cmd = ctx && commandFor(ctx.settings.fn ?? "play");
    if (cmd?.release) this.safe(() => cmd.release!(this.live));
  }
}

// -------------------------------------------------------------------------------------------------
/** Opens our profile. Stream Deck only goes back to the profile before it (Registry.leave, when Live is closed) if the
 *  plugin was the one to open it: its own Switch Profile action doesn't count. */
const OPEN_PROFILE = "open-live-deck";

/** Any command on press, double-press and long-press (e.g. Undo: press = undo, hold = Undo History). */
@action({ UUID: "io.github.livedeck.command" })
export class CommandKey extends LiveAction<Settings & { press?: string; double?: string; long?: string; title?: string }> {
  override polls(ctx: Ctx): string[] {
    return [ctx.settings.press, ctx.settings.double, ctx.settings.long].flatMap((n) => commandFor(n)?.poll ?? []);
  }
  override needs(ctx: Ctx): string[] {
    return [ctx.settings.press, ctx.settings.double, ctx.settings.long].flatMap((n) => commandFor(n)?.needs?.(this.live) ?? []);
  }
  override hasDouble(ctx: Ctx): boolean { return !!ctx.settings.double; }
  override hasLong(ctx: Ctx): boolean { return !!ctx.settings.long; }

  /** Sits on the user's own profile (or in a multi-action there), so it isn't part of ours. */
  override outside(ctx: Ctx): boolean { return ctx.settings.press === OPEN_PROFILE; }

  override render(ctx: Ctx): KeyModel {
    if (this.outside(ctx)) return { title: ctx.settings.title || "Live Deck" };
    return commandKey(commandFor(ctx.settings.press), this.live, ctx.settings.title);
  }

  override gesture(ctx: Ctx, g: Gesture): void {
    const name = g === "press" ? ctx.settings.press : g === "double" ? ctx.settings.double : ctx.settings.long;
    if (name === OPEN_PROFILE) {
      streamDeck.logger.info("Opening the Live Deck profile");
      streamDeck.profiles.switchToProfile(ctx.action.device.id, PROFILE, 0)
        .catch((e: unknown) => streamDeck.logger.warn(`switchToProfile: ${String(e)}`));
      return;
    }
    commandFor(name)?.run(this.live);
  }
}

// -------------------------------------------------------------------------------------------------
const trackLabel = (ref: string) => kindOf(ref) === "master" ? "Main"
  : kindOf(ref) === "return" ? String.fromCharCode(65 + Number(ref.slice(2))) : String(Number(ref.slice(2)) + 1);

type TrackFn = "mute" | "solo" | "arm" | "monitor" | "select" | "stop";
const MONITOR = ["In", "Auto", "Off"];

/** Track state keys. They show state only (the dials show names). */
@action({ UUID: "io.github.livedeck.track" })
export class TrackKey extends LiveAction<Settings & { fn?: TrackFn; track?: string }> {
  private fn(ctx: Ctx): TrackFn { return (ctx.settings.fn as TrackFn) ?? "mute"; }
  private ref(ctx: Ctx) { return this.live.ref(ctx.settings.track); }

  override blockSlot(ctx: Ctx): number | null { return slotOf(ctx.settings.track); }

  override needs(ctx: Ctx): string[] {
    const ref = this.ref(ctx);
    const fn = this.fn(ctx);
    if (!ref || fn === "select" || fn === "stop") return [];
    if (kindOf(ref) === "master") return [];
    const monitor = Live.trackKey("current_monitoring_state", ref);
    if (fn === "monitor") return [monitor];
    // the activator's colour depends on monitoring too (returns and groups have none)
    return fn === "mute" && kindOf(ref) === "track" && this.live.state.trackType(ref) !== "group"
      ? [Live.trackKey(fn, ref), monitor] : [Live.trackKey(fn, ref)];
  }

  override render(ctx: Ctx): KeyModel {
    const s = this.live.state;
    if (!s.connected) return OFFLINE;
    const ref = this.ref(ctx);
    if (!ref) return { blank: true };
    const fn = this.fn(ctx);
    const kind = kindOf(ref), type = s.trackType(ref);
    const canArm = kind === "track" && type !== "group";
    switch (fn) {
      case "mute": {
        const muted = Number(s.prop(ref, "mute") ?? 0) === 1;
        // Live's Track Activator: the track's number (returns: letter), filled while the track is on; in the
        // second colour while its monitoring is set to In
        const input = canArm && Number(s.prop(ref, "current_monitoring_state") ?? 1) === 0;
        return kind === "master" ? { blank: true }
          : { heading: muted ? "Muted" : "Activated", title: trackLabel(ref), lit: !muted, accent: input ? COLORS.alt : undefined, tint: COLORS.dim };
      }
      case "solo": return kind === "master" ? { blank: true }
        : { heading: "Solo", title: "S", accent: COLORS.solo, lit: Number(s.prop(ref, "solo") ?? 0) === 1 };
      case "arm": return canArm ? { heading: "Arm", glyph: "record", accent: COLORS.rec, lit: Number(s.prop(ref, "arm") ?? 0) === 1 } : { blank: true };
      case "monitor": {
        if (!canArm) return { blank: true };
        const m = Number(s.prop(ref, "current_monitoring_state") ?? 1);
        return { heading: "Monitor", title: MONITOR[m] ?? "Auto", accent: COLORS.alt, lit: m === 0 };
      }
      case "select": {
        const sel = s.selected?.ref === ref;
        return { title: trackLabel(ref), lit: sel };
      }
      case "stop": return { glyph: "stop" };
    }
  }

  override gesture(ctx: Ctx, g: Gesture): void {
    if (g !== "press") return;
    const ref = this.ref(ctx);
    switch (this.fn(ctx)) {
      case "mute": this.live.toggleTrack(ref, "mute"); break;
      case "solo": this.live.toggleTrack(ref, "solo"); break;
      case "arm": this.live.toggleTrack(ref, "arm"); break;
      case "monitor": this.live.cycleMonitor(ref); break;
      case "select": this.live.selectTrack(ref); break;
      case "stop": this.live.stopTrack(ref); break;
    }
  }
}

// -------------------------------------------------------------------------------------------------
/** Moves the Mixer's track block. Press: `step` tracks; double-press / hold: a whole block. */
@action({ UUID: "io.github.livedeck.block-nav" })
export class BlockNavKey extends LiveAction<Settings & { dir?: "left" | "right"; step?: "1" | "block"; gestures?: boolean }> {
  private sign(ctx: Ctx): number { return ctx.settings.dir === "left" ? -1 : 1; }
  override hasDouble(ctx: Ctx): boolean { return ctx.settings.gestures !== false && ctx.settings.step !== "block"; }
  override hasLong(ctx: Ctx): boolean { return this.hasDouble(ctx); }

  override render(ctx: Ctx): KeyModel {
    const s = this.live.state, l = this.live;
    if (!s.connected) return OFFLINE;
    const block = ctx.settings.step === "block";
    const sign = this.sign(ctx);
    const step = block ? l.blockWidth * sign : sign;
    return { glyph: block ? (sign < 0 ? "left2" : "right2") : sign < 0 ? "left" : "right",
      dim: !canMove(s.offset, step, l.blockWidth, s.tracks.length), label: rangeLabel(s.offset, l.blockWidth, s.tracks.length) };
  }

  override gesture(ctx: Ctx, g: Gesture): void {
    const sign = this.sign(ctx);
    const whole = g !== "press" || ctx.settings.step === "block";
    this.live.moveBlock(whole ? (sign < 0 ? "-block" : "block") : sign);
  }
}

// -------------------------------------------------------------------------------------------------
type DeviceFn = "onoff" | "prev" | "next" | "move-left" | "move-right" | "slot" | "list-prev" | "list-next"
  | "macros" | "plugin-window" | "hotswap" | "collapse" | "delete" | "open";

/** Keys on the Track page that list the track's devices. */
export const TRACK_DEVICES = 6;
const SHORT: Record<string, string> = { "Instrument Rack": "Inst Rack", "Audio Effect Rack": "Audio Rack", "MIDI Effect Rack": "MIDI Rack",
  "Max Instrument": "Max Inst", "Max Audio Effect": "Max Effect", "Max MIDI Effect": "Max MIDI" };
/** A device in three rows: "Inst Rack", its place on the track, "Bending Boom". Live names a device after its preset;
 *  until one is loaded that is just the type again. A plug-in's presets aren't Live's to know: "VST", 2, "AIR Delay Pro". */
const deviceKey = (d: DeviceInfo, index: number, selected: boolean): KeyModel =>
  ({ lit: selected, off: !d.active, device: { type: d.format ?? SHORT[d.type] ?? d.type, place: String(index + 1),
    name: d.format || (d.name && d.name !== d.type) ? d.name : undefined } });

@action({ UUID: "io.github.livedeck.device" })
export class DeviceKey extends LiveAction<Settings & { fn?: DeviceFn; slot?: number }> {
  private fn(ctx: Ctx): DeviceFn { return (ctx.settings.fn as DeviceFn) ?? "onoff"; }

  /** Page of the Track page's device list; another track starts at its first. */
  private listed = { track: "", page: 0 };
  private listSlot(ctx: Ctx) {
    const d = this.live.state.devices;
    if (this.listed.track !== d.trackRef) this.listed = { track: d.trackRef, page: 0 };
    return paged(d.list.length, TRACK_DEVICES, this.listed.page)[Number(ctx.settings.slot ?? 0)] ?? null;
  }

  override deviceSlot(ctx: Ctx): number | null {
    return this.fn(ctx) === "slot" ? Number(ctx.settings.slot ?? 0) : null;
  }

  /** A hold and not a double-press, which would make every single press wait for a second one. */
  override hasLong(ctx: Ctx): boolean {
    const slot = this.fn(ctx) === "open" ? this.listSlot(ctx) : null;
    return this.fn(ctx) === "macros" || (!!slot && "i" in slot);
  }

  override render(ctx: Ctx): KeyModel {
    const s = this.live.state, l = this.live;
    if (!s.connected) return OFFLINE;
    const d = s.devices, cur = d.list[d.selected];
    switch (this.fn(ctx)) {
      case "onoff":
        return cur ? deviceKey(cur, d.selected, true) : { glyph: "power", dim: true };
      case "prev": return { glyph: "left", title: "Device", dim: d.selected <= 0 };
      case "next": return { glyph: "right", title: "Device", dim: d.selected < 0 || d.selected >= d.list.length - 1 };
      case "move-left": return { glyph: "move-left", dim: d.selected <= 0 };
      case "move-right": return { glyph: "move-right", dim: d.selected < 0 || d.selected >= d.list.length - 1 };
      case "slot": {
        const i = s.devicePage * l.devicePageWidth + Number(ctx.settings.slot ?? 0);
        const dev = d.list[i];
        if (!dev) return { blank: true };
        return deviceKey(dev, i, i === d.selected);
      }
      case "open": {
        const slot = this.listSlot(ctx);
        if (!slot) return { blank: true };
        if ("go" in slot) return { glyph: slot.go < 0 ? "left" : "right", label: `${slot.to + 1}/${slot.of}` };
        return deviceKey(d.list[slot.i], slot.i, slot.i === d.selected);
      }
      case "list-prev": case "list-next": {
        const pages = Math.max(1, Math.ceil(d.list.length / l.devicePageWidth));
        const next = this.fn(ctx) === "list-next";
        return { glyph: next ? "right" : "left", label: `${s.devicePage + 1}/${pages}`,
          dim: next ? s.devicePage >= pages - 1 : s.devicePage <= 0 };
      }
      case "macros":
        if (!cur) return { glyph: "rack", dim: true };
        return cur.rack
          ? { glyph: "macros", title: "Macros", lit: s.bank?.index === 0 }
          : { glyph: "rack", title: "Group" };
      case "plugin-window": return { glyph: "window", dim: !d.isPlugin, lit: d.editorOpen };
      case "hotswap": return { glyph: "hot-swap", accent: COLORS.rec, lit: s.hotswap.active, dim: !cur };
      case "collapse": return { glyph: "collapse", dim: !cur };
      case "delete": return { glyph: "delete", dim: !cur };
    }
  }

  override gesture(ctx: Ctx, g: Gesture): void {
    const l = this.live, s = l.state;
    const cur = s.devices.list[s.devices.selected];
    switch (this.fn(ctx)) {
      case "onoff": l.device("toggle_active"); break;
      case "prev": l.selectDeviceDelta(-1); break;
      case "next": l.selectDeviceDelta(1); break;
      case "move-left": l.moveDevice(-1); break;
      case "move-right": l.moveDevice(1); break;
      case "slot": {
        const i = s.devicePage * l.devicePageWidth + Number(ctx.settings.slot ?? 0);
        if (s.devices.list[i]) l.selectDevice(i);
        break;
      }
      case "open": {
        const slot = this.listSlot(ctx);
        if (!slot) break;
        if ("go" in slot) { this.listed.page = slot.to; registry.schedule(); break; }
        l.selectDevice(slot.i);
        if (g === "long") openPage(ctx, PAGES.device);
        break;
      }
      case "list-prev": l.moveDevicePage(-1); break;
      case "list-next": l.moveDevicePage(1); break;
      case "macros":
        if (!cur) break;
        if (!cur.rack) l.groupDevice();
        else if (g === "long") l.device("toggle_chains");
        else l.pressBank(0);                              // macros on the parameter dials
        break;
      case "plugin-window": l.device("toggle_editor"); break;
      case "hotswap": l.toggleHotswap(); break;
      case "collapse": l.device("collapse"); break;
      case "delete": l.device("delete"); break;
    }
  }
}

// -------------------------------------------------------------------------------------------------
/** Parameter bank of the selected device. Press the lit bank again for parameters 7–8. */
@action({ UUID: "io.github.livedeck.bank" })
export class BankKey extends LiveAction<Settings & { bank?: number }> {
  override render(ctx: Ctx): KeyModel {
    const s = this.live.state;
    if (!s.connected) return OFFLINE;
    const b = Number(ctx.settings.bank ?? 0);
    const bank = s.bank;
    if (!bank || b >= bank.count) return { blank: true };
    const current = bank.index === b;
    return { title: bank.names[b] ?? `Bank ${b + 1}`, lit: current,
      label: current && halves(bank) > 1 ? `${s.half + 1}/2` : "" };
  }

  override gesture(ctx: Ctx, g: Gesture): void {
    if (g === "press") this.live.pressBank(Number(ctx.settings.bank ?? 0));
  }
}

// -------------------------------------------------------------------------------------------------
/** Live's own devices: these places in its browser. */
const BUILT_IN = new Set(["instruments", "drums", "audio effects", "midi effects"]);

/** Loads a browser item (device, plug-in, preset) onto the selected track. */
@action({ UUID: "io.github.livedeck.loader" })
export class LoaderKey extends LiveAction<Settings & { path?: string; title?: string; onlyFor?: string }> {
  private hidden(ctx: Ctx): boolean {
    const only = ctx.settings.onlyFor;
    if (!only) return false;
    const type = this.live.state.selected?.type;
    return !!type && !String(only).split(",").map((x) => x.trim()).includes(type);
  }

  override render(ctx: Ctx): KeyModel {
    if (this.hidden(ctx)) return { blank: true };
    const path = String(ctx.settings.path ?? "");
    const parts = path.split("/").filter(Boolean);
    const root = (parts[0] ?? "").toLowerCase();
    return { title: ctx.settings.title || parts[parts.length - 1] || "Load",
      label: root === "plugins" ? (parts[1] ?? "") : BUILT_IN.has(root) ? "Ableton" : "", dim: !this.live.state.connected };
  }

  override gesture(ctx: Ctx, g: Gesture): void {
    if (g === "press" && !this.hidden(ctx)) this.live.load(String(ctx.settings.path ?? ""));
  }
}

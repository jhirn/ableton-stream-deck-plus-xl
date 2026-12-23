/**
 * Shared machinery for every action: per-instance contexts, gestures, coalesced rendering (only changed
 * images are sent) and the listener set the deck needs right now.
 */
import { readFileSync, statSync } from "node:fs";
import streamDeck, {
  SingletonAction, type Action, type DialDownEvent, type DialRotateEvent, type DialUpEvent,
  type DidReceiveSettingsEvent, type KeyDownEvent, type KeyUpEvent, type TouchTapEvent,
  type WillAppearEvent, type WillDisappearEvent,
} from "@elgato/streamdeck";
import type { JsonObject } from "@elgato/utils";
import type { Live } from "../live/live.js";
import { GestureDetector, type Gesture } from "../logic/gestures.js";
import { dataUrl, dialSvg, keySvg, type DialModel, type KeyModel } from "../render/svg.js";
import { blockWidth } from "../logic/block.js";

/** A PNG file as a data URL; null (the key is drawn instead) without one or if it is gone. Read again when it changed. */
const pictures = new Map<string, { at: number; url: string }>();
function pictureUrl(file: string | undefined): string | null {
  if (!file) return null;
  try {
    const at = statSync(file).mtimeMs, known = pictures.get(file);
    if (known?.at === at) return known.url;
    const url = `data:image/png;base64,${readFileSync(file).toString("base64")}`;
    pictures.set(file, { at, url });
    return url;
  } catch { return null; }
}

export type Settings = JsonObject & Record<string, any>;

export interface Ctx<S extends Settings = Settings> {
  id: string;
  action: Action<S>;
  settings: S;
  dial: boolean;
  gesture: GestureDetector;
  rotatedWhileDown: boolean;
  last?: string;
  /** Per-instance UI state that isn't saved (e.g. which control a Mixer dial is on). */
  local: Record<string, any>;
}

export abstract class LiveAction<S extends Settings = Settings> extends SingletonAction<S> {
  readonly ctxs = new Map<string, Ctx<S>>();

  constructor(protected readonly live: Live) {
    super();
    registry.add(this as unknown as LiveAction);
  }

  // --- what subclasses provide ----------------------------------------------------------------
  abstract render(ctx: Ctx<S>): KeyModel | DialModel;
  /** Track listener keys (Live.trackKey) this instance needs. */
  needs(_ctx: Ctx<S>): string[] { return []; }
  /** Mixer block slot this instance shows, if any (sets the block width). */
  blockSlot(_ctx: Ctx<S>): number | null { return null; }
  /** True while the instance animates without new data from Live (meter decay): keeps redrawing. */
  animating(_ctx: Ctx<S>): boolean { return false; }
  /** Polled state this instance shows ("cpu", "midi-keyboard"): Live has no listener for those. */
  polls(_ctx: Ctx<S>): string[] { return []; }
  /** Device-list slot, if any (sets the device page width). */
  deviceSlot(_ctx: Ctx<S>): number | null { return null; }
  /** True for a key that sits outside our profile. */
  outside(_ctx: Ctx<S>): boolean { return false; }
  hasDouble(_ctx: Ctx<S>): boolean { return false; }
  hasLong(_ctx: Ctx<S>): boolean { return false; }
  gesture(_ctx: Ctx<S>, _g: Gesture): void {}
  rotate(_ctx: Ctx<S>, _ticks: number, _pressed: boolean): void {}
  tap(_ctx: Ctx<S>, _hold: boolean): void {}
  /** Key released (after any gesture), for momentary commands. */
  released(_ctx: Ctx<S>): void {}

  // --- Stream Deck events ---------------------------------------------------------------------
  override async onWillAppear(ev: WillAppearEvent<S>): Promise<void> {
    const dial = ev.action.isDial();
    const ctx: Ctx<S> = {
      id: ev.action.id, action: ev.action, settings: (ev.payload.settings ?? {}) as S, dial,
      rotatedWhileDown: false, local: {},
      gesture: undefined as unknown as GestureDetector,
    };
    ctx.gesture = new GestureDetector((g) => this.safe(() => this.gesture(ctx, g)), { longOnRelease: dial });
    this.configure(ctx);
    this.ctxs.set(ctx.id, ctx);
    if (dial && ev.action.isDial()) await ev.action.setFeedbackLayout("layouts/strip.json");
    registry.schedule(true);
  }

  override onWillDisappear(ev: WillDisappearEvent<S>): void {
    this.ctxs.get(ev.action.id)?.gesture.dispose();
    this.ctxs.delete(ev.action.id);
    registry.schedule(true);
  }

  override onDidReceiveSettings(ev: DidReceiveSettingsEvent<S>): void {
    const ctx = this.ctxs.get(ev.action.id);
    if (!ctx) return;
    ctx.settings = (ev.payload.settings ?? {}) as S;
    ctx.last = undefined;
    this.configure(ctx);
    registry.schedule(true);
  }

  override onKeyDown(ev: KeyDownEvent<S>): void {
    const ctx = this.ctxs.get(ev.action.id);
    if (!ctx) return;
    this.configure(ctx);          // a key's gestures can depend on what it shows now
    ctx.gesture.down();
  }

  override onKeyUp(ev: KeyUpEvent<S>): void {
    const ctx = this.ctxs.get(ev.action.id);
    if (!ctx) return;
    ctx.gesture.up();
    this.safe(() => this.released(ctx));
  }

  override onDialDown(ev: DialDownEvent<S>): void {
    const ctx = this.ctxs.get(ev.action.id);
    if (!ctx) return;
    ctx.rotatedWhileDown = false;
    ctx.gesture.down();
  }

  override onDialUp(ev: DialUpEvent<S>): void {
    const ctx = this.ctxs.get(ev.action.id);
    if (!ctx) return;
    if (ctx.rotatedWhileDown) ctx.gesture.cancel();   // press-and-turn = fine adjust, not a press
    else ctx.gesture.up();
  }

  override onDialRotate(ev: DialRotateEvent<S>): void {
    const ctx = this.ctxs.get(ev.action.id);
    if (!ctx) return;
    if (ev.payload.pressed) {
      ctx.rotatedWhileDown = true;
      ctx.gesture.cancel();
    }
    ctx.gesture.settle();                             // a press just before the turn belongs to where the dial was
    this.safe(() => this.rotate(ctx, ev.payload.ticks, ev.payload.pressed));
  }

  override onTouchTap(ev: TouchTapEvent<S>): void {
    const ctx = this.ctxs.get(ev.action.id);
    if (ctx) this.safe(() => this.tap(ctx, ev.payload.hold));
  }

  // --- helpers --------------------------------------------------------------------------------
  protected configure(ctx: Ctx<S>): void {
    ctx.gesture.configure(this.hasDouble(ctx), this.hasLong(ctx));
  }

  protected safe(f: () => void): void {
    try {
      f();
    } catch (e) {
      streamDeck.logger.error(`${this.manifestId}: ${e instanceof Error ? e.stack : String(e)}`);
    }
    registry.schedule();
  }

  /** Render every instance; send only images that changed. */
  async flush(): Promise<void> {
    const jobs: Promise<void>[] = [];
    for (const ctx of this.ctxs.values()) {
      let svg: string;
      try {
        let model = this.render(ctx);
        const notice = this.live.setupNotice();
        if (notice && ctx.dial) {
          model = this.live.state.connected ? { ...(model as DialModel), note: notice }
            : { title: "Live Deck setup", value: "Restart Live", note: notice };
        } else if (notice && !this.live.state.connected) {
          model = { title: "Set up Live", label: "See the dials" };
        }
        const picture = ctx.dial ? null : pictureUrl((model as KeyModel).image);
        svg = picture ?? (ctx.dial ? dialSvg(model as DialModel) : keySvg(model as KeyModel));
      } catch (e) {
        streamDeck.logger.error(`render ${this.manifestId}: ${String(e)}`);
        continue;
      }
      if (svg === ctx.last) continue;
      ctx.last = svg;
      const url = svg.startsWith("data:") ? svg : dataUrl(svg);
      const a = ctx.action;
      jobs.push((a.isDial() ? a.setFeedback({ canvas: url }) : a.isKey() ? a.setImage(url) : Promise.resolve())
        .catch((e: unknown) => { streamDeck.logger.warn(`setImage: ${String(e)}`); }));
    }
    await Promise.all(jobs);
  }
}

/** All actions; one coalesced render pass ~30 times a second at most. */
class Registry {
  private actions: LiveAction[] = [];
  private timer: NodeJS.Timeout | undefined;
  private layoutDirty = true;
  live: Live | undefined;

  add(a: LiveAction): void {
    this.actions.push(a);
  }

  attach(live: Live): void {
    this.live = live;
    live.state.on("change", () => this.schedule(true));
  }

  /** Live was closed: decks still showing our profile go back to the one it was opened from. */
  leave(): void {
    const decks = new Set<string>();
    for (const a of this.actions) for (const c of a.ctxs.values()) if (!a.outside(c)) decks.add(c.action.device.id);
    for (const id of decks) {
      streamDeck.logger.info("Live closed: back to the previous profile");
      void streamDeck.profiles.switchToProfile(id).catch((e: unknown) => streamDeck.logger.warn(`profile: ${String(e)}`));
    }
  }

  schedule(layout = false): void {
    this.layoutDirty ||= layout;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, 33);
  }

  private async flush(): Promise<void> {
    const live = this.live;
    if (!live) return;
    if (this.layoutDirty) {
      this.layoutDirty = false;
      const blockSlots: number[] = [], devSlots: number[] = [];
      const polls = new Set<string>();
      for (const a of this.actions) for (const c of a.ctxs.values()) {
        for (const p of a.polls(c)) polls.add(p);
        const b = a.blockSlot(c);
        if (b !== null) blockSlots.push(b);
        const d = a.deviceSlot(c);
        if (d !== null) devSlots.push(d);
      }
      live.blockWidth = blockWidth(blockSlots);
      live.devicePageWidth = blockWidth(devSlots);
      live.clampBlock();
      live.setPolls(polls);
      const wanted = new Set<string>();
      for (const a of this.actions) for (const c of a.ctxs.values()) for (const k of a.needs(c)) wanted.add(k);
      live.syncTrackListeners(wanted);
    }
    await Promise.all(this.actions.map((a) => a.flush()));
    if (this.actions.some((a) => [...a.ctxs.values()].some((c) => a.animating(c)))) this.schedule();
  }
}

export const registry = new Registry();

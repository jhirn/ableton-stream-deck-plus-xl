/**
 * COLOR and RENAME: the opener keys (COLOR shows the selected track's colour, live) switch to a pop-up page of the
 * Live Deck profile; each swatch / name key applies itself to the selected track and switches back.
 * Pop-ups are pages, not folders: a plugin can switch pages of its own profile, but can't close a folder.
 */
import streamDeck, { action } from "@elgato/streamdeck";
import { LiveAction, type Ctx, type Settings } from "./base.js";
import { Live } from "../live/live.js";
import type { Gesture } from "../logic/gestures.js";
import type { KeyModel } from "../render/svg.js";
import { liveColor } from "../logic/format.js";

/** Must be the profile's Name in manifest.json, folder included; Stream Deck ignores the switch otherwise. */
export const PROFILE = "profiles/Live Deck";
/** Default page indexes (0-based) in the Live Deck profile built by tools/build_profile.py. */
export const PAGES = { device: 2, track: 3, color: 6, rename: 7 };

/** Shows a page of our profile on the key's deck (or on `deck`). */
export function openPage(ctx: Ctx, page: number, deck?: string): void {
  const failed = (e: unknown) => streamDeck.logger.warn(`switchToProfile ${PROFILE} page ${page}: ${String(e)}`);
  try {
    streamDeck.profiles.switchToProfile(deck ?? ctx.action.device.id, PROFILE, page).catch(failed);
  } catch (e) { failed(e); }
}

type Fn = "color-menu" | "rename-menu" | "color" | "rename" | "back";
interface EditSettings extends Settings {
  fn?: Fn;
  color?: number;      // fn = color: Live colour index
  name?: string;       // fn = rename
  page?: number;       // fn = *-menu: pop-up page
  returnPage?: number; // after picking
  device?: string;     // name of another connected deck whose page to switch (a key on a second deck)
}

@action({ UUID: "io.github.livedeck.track-edit" })
export class TrackEditKey extends LiveAction<EditSettings> {
  private fn(ctx: Ctx<EditSettings>): Fn { return (ctx.settings.fn as Fn) ?? "color-menu"; }

  override needs(ctx: Ctx<EditSettings>): string[] {
    const sel = this.live.state.selected?.ref;
    if (!sel) return [];
    const fn = this.fn(ctx);
    if (fn === "color-menu" || fn === "color") return [Live.trackKey("color", sel)];
    if (fn === "rename-menu" || fn === "rename") return [Live.trackKey("name", sel)];
    return [];
  }

  override render(ctx: Ctx<EditSettings>): KeyModel {
    const s = this.live.state;
    const sel = s.selected?.ref ?? null;
    const rgb = sel ? Number(s.prop(sel, "color") ?? s.selected?.color ?? -1) : -1;
    const name = sel ? String(s.prop(sel, "name") ?? s.selected?.name ?? "") : "";
    switch (this.fn(ctx)) {
      case "color-menu":
        return { title: "Color", accent: liveColor(rgb), lit: rgb >= 0, dim: !s.connected };
      case "rename-menu":
        return { title: "Rename", dim: !s.connected };
      case "color": {
        const idx = Number(ctx.settings.color ?? 0);
        const c = s.palette.rgb(idx);
        const current = rgb >= 0 && s.palette.indexOf(rgb) === idx;
        return { accent: liveColor(c), lit: true, glyph: current ? "check" : undefined };
      }
      case "rename": {
        const n = String(ctx.settings.name ?? "");
        return { title: n, lit: n === name };
      }
      case "back":
        return { glyph: "up" };
    }
  }

  override gesture(ctx: Ctx<EditSettings>, g: Gesture): void {
    if (g !== "press") return;
    const sel = this.live.state.selected?.ref ?? null;
    const st = ctx.settings;
    switch (this.fn(ctx)) {
      case "color-menu": return this.go(ctx, Number(st.page ?? PAGES.color));
      case "rename-menu": return this.go(ctx, Number(st.page ?? PAGES.rename));
      case "color":
        this.live.setTrackColor(sel, Number(st.color ?? 0));
        return this.go(ctx, Number(st.returnPage ?? PAGES.track));
      case "rename":
        this.live.renameTrack(sel, String(st.name ?? ""));
        return this.go(ctx, Number(st.returnPage ?? PAGES.track));
      case "back":
        return this.go(ctx, Number(st.returnPage ?? PAGES.track));
    }
  }

  private go(ctx: Ctx<EditSettings>, page: number): void {
    const name = ctx.settings.device;
    const target = name ? [...streamDeck.devices].find((d) => d.name === name) : undefined;
    openPage(ctx, page, target?.id);
  }
}

/** The Insert page: Insert Device opens it, its 36 keys show Live's devices and plug-ins (logic/catalog.ts). */
import streamDeck, { action } from "@elgato/streamdeck";
import { LiveAction, registry, type Ctx, type Settings } from "./base.js";
import { PROFILE } from "./track-edit.js";
import { canScan, readCatalog, scan } from "../live/catalog.js";
import type { Live } from "../live/live.js";
import { InsertView, type Cell, type Family } from "../logic/catalog.js";
import type { Gesture } from "../logic/gestures.js";
import type { Glyph, KeyModel } from "../render/svg.js";

/** 0-based, see tools/pages.py. */
export const INSERT_PAGE = 8;
const FAMILY: Record<Family, { glyph: Glyph; title: string }> = {
  instruments: { glyph: "instruments", title: "Instruments" }, fx: { glyph: "audio-effects", title: "Audio Effects" },
  midi: { glyph: "midi-effects", title: "MIDI Effects" }, racks: { glyph: "rack", title: "Racks" },
};

interface InsertSettings extends Settings {
  fn?: "open" | "cell";
  page?: number;       // open: the page it sits on, to come back to
  n?: number;          // cell: 0-35, row by row
}

@action({ UUID: "io.github.livedeck.insert" })
export class InsertKey extends LiveAction<InsertSettings> {
  readonly view: InsertView;
  private scanning = false;

  constructor(live: Live) {
    super(live);
    this.view = new InsertView(readCatalog((m) => live.log(m)));
  }

  private cell(ctx: Ctx<InsertSettings>): Cell { return this.view.cells()[Number(ctx.settings.n ?? 0)] ?? { kind: "blank" }; }

  override render(ctx: Ctx<InsertSettings>): KeyModel {
    if (ctx.settings.fn !== "cell") return { glyph: "insert", title: "Insert Device" };
    const c = this.cell(ctx);
    switch (c.kind) {
      case "up": return { glyph: "up" };
      case "rescan": return canScan() ? { invert: true, title: this.scanning ? "Scanning…" : "Rescan Plugins" } : { blank: true };
      case "family": return FAMILY[c.family];
      case "mode": return { heading: "Filter", title: { type: "By Type", vendor: "By Vendor", sound: "By Sound" }[c.by] };
      case "filter": return { title: c.name, wash: true, lit: c.lit };
      case "page": return { glyph: c.go < 0 ? "left" : "right", label: `${c.to + 1}/${c.of}`, wash: c.filters };
      case "item": return { title: c.item.name, label: c.item.format, image: c.item.icon, dim: !this.live.state.connected };
      default: return { blank: true };
    }
  }

  override gesture(ctx: Ctx<InsertSettings>, g: Gesture): void {
    if (g !== "press") return;
    if (ctx.settings.fn !== "cell") {
      this.view.open(Number(ctx.settings.page ?? 0));
      return this.go(ctx, INSERT_PAGE);
    }
    const c = this.cell(ctx);
    if (c.kind === "up") this.go(ctx, this.view.host);
    else if (c.kind === "item") this.live.load(c.item.path);
    else if (c.kind === "rescan") void this.rescan(ctx);
    else this.view.press(c);
  }

  private async rescan(ctx: Ctx<InsertSettings>): Promise<void> {
    if (this.scanning || !canScan()) return;
    this.scanning = true;
    try {
      await scan(this.live);
      this.view.use(readCatalog((m) => this.live.log(m)));
      streamDeck.logger.info("plug-ins scanned");
    } catch (e) {
      this.live.log(`scan: ${String(e)}`);
      if (ctx.action.isKey()) void ctx.action.showAlert();
    }
    this.scanning = false;
    registry.schedule();
  }

  private go(ctx: Ctx<InsertSettings>, page: number): void {
    streamDeck.profiles.switchToProfile(ctx.action.device.id, PROFILE, page).catch((e: unknown) =>
      this.live.log(`switchToProfile page ${page}: ${String(e)}`));
  }
}

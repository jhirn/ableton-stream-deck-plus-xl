/** The Insert page: which devices and filters its 36 keys show. The plugin draws the page itself, so paging and
 *  filtering need no Stream Deck folders. */
export interface Item { name: string; vendor: string; path: string; format: string; icon?: string; sounds?: string[] }
export type Family = "instruments" | "fx" | "midi" | "racks";
/** Items by type ("Synths", "Dynamics" …), written by tools/inventory.py. */
export type Catalog = Record<Family, Record<string, Item[]>>;

export const FAMILIES: Family[] = ["instruments", "fx", "midi", "racks"];
export const EMPTY: Catalog = { instruments: {}, fx: {}, midi: {}, racks: {} };

export type Slot = { go: -1 | 1; to: number; of: number } | { i: number } | null;

/** `total` things on `room` keys. When they don't fit, the first key goes back (from page 2) and the last one on. */
export function paged(total: number, room: number, page: number): Slot[] {
  const starts = [0];
  while (total - starts[starts.length - 1] > room - (starts.length > 1 ? 1 : 0)) {
    starts.push(starts[starts.length - 1] + room - (starts.length > 1 ? 2 : 1));
  }
  const of = starts.length, p = Math.max(0, Math.min(page, of - 1)), end = starts[p + 1] ?? total;
  const slots: Slot[] = [];
  if (p > 0) slots.push({ go: -1, to: p - 1, of });
  for (let i = starts[p]; i < end; i++) slots.push({ i });
  while (slots.length < room) slots.push(null);
  if (p < of - 1) slots[room - 1] = { go: 1, to: p + 1, of };
  return slots;
}

/** Without what only tells one maker's product lines apart: "Universal Audio (UADx)", "Universal Audio Sphere". */
export const maker = (vendor: string) => vendor.replace(/\s*\(.*?\)| Sphere$| Corporation$/g, "").trim() || "Other";

const byName = (a: Item, b: Item) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());

export type Cell = { kind: "up" | "blank" | "rescan" } | { kind: "family"; family: Family }
  | { kind: "mode"; by: Mode } | { kind: "filter"; name: string; lit: boolean }
  | { kind: "page"; go: -1 | 1; to: number; of: number; filters: boolean } | { kind: "item"; item: Item };

/** What the filters are: the catalog's types, makers, or (racks, whose maker says nothing) Live's sound categories. */
export type Mode = "type" | "vendor" | "sound";

const FILTERS = 6, LIST = 27;

export class InsertView {
  /** Page (0-based) of the profile to go back to. */
  host = 0;
  family: Family | null = null;
  private mode: Mode = "type";
  private shown: Cell[] | null = null;
  private filter: string | null = null;
  private filterPage = 0;
  private page = 0;

  constructor(private catalog: Catalog = EMPTY) {}

  use(catalog: Catalog): void {
    this.catalog = catalog;
    this.shown = null;
  }

  open(host: number): void {
    this.host = host;
    this.show(null);
  }

  show(family: Family | null): void {
    this.family = family;
    this.mode = family === "racks" ? "sound" : "type";
    this.pick(null);
    this.filterPage = 0;
  }

  private pick(filter: string | null): void {
    this.filter = filter;
    this.page = 0;
    this.shown = null;
  }

  /** Filter name -> items: types in their own order, vendors and sounds with the most first. */
  private groups(mode = this.mode): Map<string, Item[]> {
    const types = Object.entries(this.catalog[this.family!]).filter(([, items]) => items.length);
    if (mode === "type") return new Map(types);
    const out = new Map<string, Item[]>();
    for (const i of types.flatMap(([, items]) => items)) {
      for (const name of mode === "sound" ? i.sounds ?? ["Other"] : [maker(i.vendor)]) {
        const group = out.get(name);
        if (group) group.push(i); else out.set(name, [i]);
      }
    }
    return new Map([...out].sort((a, b) => b[1].length - a[1].length || a[0].toLowerCase().localeCompare(b[0].toLowerCase())));
  }

  /** What key `n` (0-35, row by row) shows. */
  cells(): Cell[] { return (this.shown ??= this.layout()); }

  private other(): Mode { return this.mode !== "type" ? "type" : this.family === "racks" ? "sound" : "vendor"; }

  private layout(): Cell[] {
    const blank: Cell = { kind: "blank" }, out: Cell[] = Array(36).fill(blank);
    out[0] = { kind: "up" };
    out[8] = { kind: "rescan" };
    if (!this.family) {
      FAMILIES.filter((f) => Object.values(this.catalog[f]).some((items) => items.length)).forEach((family, i) => { out[1 + i] = { kind: "family", family }; });
      return out;
    }
    const groups = this.groups(), names = [...groups.keys()];
    const put = (at: number, slots: Slot[], filters: boolean, cell: (i: number) => Cell) => slots.forEach((s, k) => {
      out[at + k] = !s ? blank : "go" in s ? { kind: "page", ...s, filters } : cell(s.i);
    });
    if (names.length > 1 || this.mode !== "type") {
      put(1, paged(names.length, FILTERS, this.filterPage), true, (i) => ({ kind: "filter", name: names[i], lit: names[i] === this.filter }));
    }
    if (this.mode !== "type" || this.groups(this.other()).size > 1) out[7] = { kind: "mode", by: this.mode };
    const items = (this.filter === null ? [...new Set([...groups.values()].flat())] : groups.get(this.filter) ?? []).slice().sort(byName);
    put(9, paged(items.length, LIST, this.page), false, (i) => ({ kind: "item", item: items[i] }));
    return out;
  }

  /** Changes what the page shows. Up, rescan and loading are the caller's. */
  press(cell: Cell): void {
    switch (cell.kind) {
      case "family": return this.show(cell.family);
      case "mode": this.mode = this.other(); this.filterPage = 0; return this.pick(null);
      case "filter": return this.pick(cell.lit ? null : cell.name);
      case "page": if (cell.filters) this.filterPage = cell.to; else this.page = cell.to; this.shown = null; return;
    }
  }
}

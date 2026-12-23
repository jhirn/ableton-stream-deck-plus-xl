import { test } from "node:test";
import assert from "node:assert/strict";
import { InsertView, maker, paged, type Catalog, type Cell, type Item } from "../src/logic/catalog.js";

const item = (name: string, vendor = "Ableton"): Item => ({ name, vendor, path: `X/${name}`, format: "VST3" });
const many = (n: number, vendor: string, tag = vendor) => Array.from({ length: n }, (_, i) => item(`${tag}${String(i).padStart(2, "0")}`, vendor));
const catalog: Catalog = {
  instruments: { Synths: [item("Drift")] },
  fx: { Dynamics: [...many(40, "Waves"), item("Comp")], EQ: Array.from({ length: 9 }, (_, i) => item(`E${i}`, `Maker ${i}`)), Empty: [] },
  midi: { "MIDI Effects": [item("Arp")] },
  racks: { "Instrument Racks": [{ ...item("Sub"), sounds: ["Bass", "Pad"] }, { ...item("Air"), sounds: ["Pad"] }], "Drum Racks": [{ ...item("505"), sounds: ["Drum Kits"] }] },
};
const top = (v: InsertView) => v.cells().slice(1, 7).map((c) => c.kind === "filter" ? c.name + (c.lit ? "*" : "") : c.kind === "page" ? (c.go > 0 ? ">" : "<") : "");
const names = (v: InsertView) => v.cells().slice(9).flatMap((c) => (c.kind === "item" ? [c.item.name] : []));
const press = (v: InsertView, f: (c: Cell) => boolean) => { const c = v.cells().find(f); assert.ok(c); v.press(c); };
const filter = (name: string) => (c: Cell) => c.kind === "filter" && c.name === name;
const turn = (go: number, filters: boolean) => (c: Cell) => c.kind === "page" && c.go === go && c.filters === filters;

test("paged: every thing once, back first and on last", () => {
  for (const room of [6, 27]) for (const n of [0, 1, room, room + 1, room * 2, 200]) {
    const seen: number[] = [];
    let page = 0;
    for (;;) {
      const s = paged(n, room, page);
      assert.equal(s.length, room);
      assert.equal(!!s[0] && "go" in s[0] && s[0].go === -1, page > 0);
      for (const x of s) if (x && "i" in x) seen.push(x.i);
      const last = s[room - 1];
      if (!last || !("go" in last) || last.go !== 1) break;
      page = last.to;
    }
    assert.deepEqual(seen, Array.from({ length: n }, (_, i) => i));
  }
});

test("insert page: families, then everything A-Z under the type filters", () => {
  const v = new InsertView(catalog);
  v.open(3);
  assert.equal(v.host, 3);
  assert.deepEqual(v.cells().slice(1, 5).map((c) => c.kind === "family" && c.family), ["instruments", "fx", "midi", "racks"]);
  v.show("fx");
  assert.deepEqual(top(v), ["Dynamics", "EQ", "", "", "", ""]);
  assert.equal(names(v)[0], "Comp");
  press(v, turn(1, false));
  press(v, filter("EQ"));
  assert.deepEqual([top(v)[1], names(v).length, names(v)[0]], ["EQ*", 9, "E0"], "a filter starts at its first page");
  press(v, filter("EQ"));
  assert.equal(top(v)[1], "EQ", "the lit filter switches off");
});

test("insert page: vendors in the top row, paged; turning filter pages keeps the list", () => {
  const v = new InsertView(catalog);
  v.show("fx");
  press(v, (c) => c.kind === "mode");
  assert.deepEqual(top(v), ["Waves", "Ableton", "Maker 0", "Maker 1", "Maker 2", ">"], "most devices first");
  press(v, filter("Waves"));
  const list = names(v);
  press(v, turn(1, true));
  assert.deepEqual(top(v), ["<", "Maker 3", "Maker 4", "Maker 5", "Maker 6", ">"]);
  assert.deepEqual(names(v), list);
  press(v, turn(1, true));
  assert.deepEqual(top(v), ["<", "Maker 7", "Maker 8", "", "", ""]);
  press(v, filter("Maker 8"));
  assert.deepEqual(names(v), ["E8"]);
  press(v, (c) => c.kind === "mode");
  assert.deepEqual(top(v)[0], "Dynamics");
});

test("insert page: nothing to filter, no filters; one maker's product lines are one vendor", () => {
  const v = new InsertView(catalog);
  v.show("midi");
  assert.deepEqual([top(v).join(""), v.cells()[7].kind], ["", "blank"]);
  assert.deepEqual(["Universal Audio (UADx)", "Universal Audio Sphere", "Yamaha Corporation", ""].map(maker), ["Universal Audio", "Universal Audio", "Yamaha", "Other"]);
});

test("insert page: racks by sound, each once in the whole list; by type on the toggle", () => {
  const v = new InsertView(catalog);
  v.show("racks");
  assert.deepEqual([top(v).slice(0, 3), names(v)], [["Pad", "Bass", "Drum Kits"], ["505", "Air", "Sub"]]);
  press(v, filter("Pad"));
  assert.deepEqual(names(v), ["Air", "Sub"]);
  press(v, (c) => c.kind === "mode");
  assert.deepEqual(top(v).slice(0, 2), ["Instrument Racks", "Drum Racks"]);
  v.use({ ...catalog, racks: {} });
  v.open(0);
  assert.equal(v.cells()[4].kind, "blank", "no racks, no key");
});

"""The INSERT folders: Instruments, Audio Effects and MIDI Effects, filtered by type or by vendor, from the inventory.

Each page that has an INSERT key gets its own set, so Up returns to the page it was opened from.
"""
import re
from keys import ROOT, back, folder, goto, link, loader, manifest, multi, open_file
import pages

HOSTS = {"main": pages.MAIN, "track": pages.TRACK, "device": pages.DEVICE}
INSERT_AT = (6, 3)
DROP = re.compile(r"(\(m\)|\(s\)|\bmono\b)", re.I)                  # mono/stereo variants of the same plug-in
LIST_SLOTS = [(c, r) for r in range(1, 4) for c in range(9)]        # rows 2-4: 27 keys
FILTERS, MODE_AT, RESCAN_AT = 6, (7, 0), (8, 0)                     # top row: Up, six filters, By Type/Vendor, Rescan
OTHERS = "Others"


def vendor(item):
    """Without what tells one maker's product lines apart: "Universal Audio (UADx)", "Universal Audio Sphere"."""
    return re.sub(r"\s*\(.*?\)| Sphere$| Corporation$", "", item["vendor"]).strip() or OTHERS


def by_vendor(items):
    """{vendor: items}, A-Z, at most one key each: what doesn't fit (the smallest) goes under Others."""
    out = {}
    for i in items:
        out.setdefault(vendor(i), []).append(i)
    ranked = sorted((v for v in out if v != OTHERS), key=lambda v: (-len(out[v]), v.lower()))
    for v in ranked[len(LIST_SLOTS) - 1:] if len(out) > len(LIST_SLOTS) else []:
        out.setdefault(OTHERS, []).extend(out.pop(v))
    return {v: out[v] for v in sorted(out, key=lambda v: (v == OTHERS, v.lower()))}


def filter_key(title, lit=False, **more):
    return {"title": title, "wash": True, "lit": lit, **more}


def page_sizes(n):
    """How many items go on each page: from page 2 the first key is Previous; every page but the last has More."""
    sizes, first = [], True
    while True:
        room = len(LIST_SLOTS) - (0 if first else 1)
        if n <= room:
            return sizes + [n]
        sizes.append(room - 1)
        n -= room - 1
        first = False


class Folders:
    """Builds the folder pages. `layer_id(key)` gives a folder's id, the same one on every build."""

    def __init__(self, layer_id, rescan=False):
        self.layer_id, self.layers, self.rescan = layer_id, {}, rescan

    def write(self, key, keys):
        layer = self.layer_id(key)
        self.layers[layer] = manifest(keys)
        return layer

    def item_list(self, key, items, header):
        """Pages of loader keys below `header(page number)`. Returns the first page's id."""
        sizes, rest = page_sizes(len(items)), list(items)
        name = lambda p: key if p == 1 else f"{key}/p{p}"
        for page, size in enumerate(sizes, 1):
            keys, slots = header(page), list(LIST_SLOTS)
            if page > 1:
                keys[slots.pop(0)] = back({"glyph": "left", "label": f"{page - 1}/{len(sizes)}"})
            if page < len(sizes):
                keys[slots.pop()] = folder(self.layer_id(name(page + 1)),
                                           {"glyph": "right", "label": f"{page + 1}/{len(sizes)}"})
            keys.update(zip(slots, (loader(i["path"]) for i in rest[:size])))
            rest = rest[size:]
            self.write(name(page), keys)
        return self.layer_id(key)

    def top_row(self, host, mode=None):
        """`mode`: the By Type / By Vendor key, which shows the current one."""
        out = {(0, 0): goto(host, {"glyph": "up"})}
        if mode:
            out[MODE_AT] = mode
        if self.rescan:
            out[RESCAN_AT] = open_file(ROOT / "tools/rebuild.command", {"title": "Rescan Plugins", "invert": True})
        return out

    def family(self, key, categories, host, filters=True):
        """One family: everything A-Z with a filter per type, and behind By Type / By Vendor a page of vendors.

        everything -> a type            Up leaves for `host`; the lit filter goes back to everything (or the vendors).
                   -> vendors -> a vendor
        """
        everything = sorted((i for items in categories.values() for i in items), key=lambda i: i["name"].lower())
        types = {c: self.layer_id(f"{key}/{c}") for c in categories} if filters else {}
        vendors = by_vendor(everything) if filters else {}
        if len(vendors) < 2:
            vendors = {}
        makers = {v: self.layer_id(f"{key}/vendor/{v}") for v in vendors}
        vendor_page = self.layer_id(f"{key}/vendors")
        shows = lambda name: {"heading": "Filter", "title": name}

        def everything_row(page):
            first = page == 1                                       # the one key per folder that opens it directly
            to = folder if first else link
            out = self.top_row(host, to(vendor_page, shows("By Type")) if vendors else None)
            out.update({(i, 0): to(layer, filter_key(c)) for i, (c, layer) in enumerate(types.items(), 1)})
            return out

        def type_row(active):
            def row(page):
                out = self.top_row(host, link(vendor_page, shows("By Type"), page) if vendors else None)
                for i, (c, layer) in enumerate(types.items(), 1):
                    out[(i, 0)] = multi([back() for _ in range(page)], filter_key(c, True)) if c == active else \
                        link(layer, filter_key(c), page)
                return out
            return row

        def vendor_row(active):
            top = sorted(vendors, key=lambda v: (v == OTHERS, -len(vendors[v]), v.lower()))[:FILTERS]
            if active not in top:
                top[-1] = active

            def row(page):
                out = self.top_row(host, multi([back() for _ in range(page + 1)], shows("By Vendor")))
                for i, v in enumerate(top, 1):
                    out[(i, 0)] = multi([back() for _ in range(page)], filter_key(v, True)) if v == active else \
                        link(makers[v], filter_key(v), page)
                return out
            return row

        for c in types:
            self.item_list(f"{key}/{c}", categories[c], type_row(c))
        if vendors:
            keys = self.top_row(host, multi([back()], shows("By Vendor")))
            keys.update({slot: folder(makers[v], filter_key(v, label=str(len(items))))
                         for slot, (v, items) in zip(LIST_SLOTS, vendors.items())})
            self.write(f"{key}/vendors", keys)
            for v, items in vendors.items():
                self.item_list(f"{key}/vendor/{v}", items, vendor_row(v))
        return self.item_list(key, everything, everything_row)

    def insert(self, mode, inventory):
        """The folder behind one page's INSERT key."""
        host = HOSTS[mode]
        pre = "folder:" if mode == "main" else f"folder:{mode}:"
        families = [("instruments", "Instruments", self.family(f"{pre}instruments", inventory["instruments"], host)),
                    ("audio-effects", "Audio Effects", self.family(f"{pre}fx", inventory["fx"], host)),
                    ("midi-effects", "MIDI Effects", self.family(f"{pre}midi", inventory["midi"], host, filters=False))]
        keys = {(0, 0): back({"glyph": "up"})}
        for c, (glyph, title, layer) in enumerate(families, 1):
            keys[(c, 1)] = folder(layer, {"glyph": glyph, "title": title})
        return self.write(f"{pre}insert", keys)


def usable(inventory, native_only=False):
    keep = lambda i: not DROP.search(i["name"]) and i["vendor"] != "Apple" and (not native_only or i["vendor"] == "Ableton")
    return {fam: {cat: [i for i in items if keep(i)] for cat, items in cats.items()} for fam, cats in inventory.items()}


def build(docs, inventory, layer_id, native_only=False):
    """Adds an INSERT key to the pages in `docs` (page number -> manifest). Returns {folder id: manifest}."""
    f = Folders(layer_id, rescan=not native_only)
    items = usable(inventory, native_only)
    for mode, page in HOSTS.items():
        layer = f.insert(mode, items)
        docs[page]["Controllers"][0]["Actions"]["%d,%d" % INSERT_AT] = folder(layer, {"glyph": "insert", "title": "Insert Device"})
    return f.layers

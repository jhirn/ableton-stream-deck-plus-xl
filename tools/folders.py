"""The INSERT folders: Instruments, Audio Effects and MIDI Effects, with category filters, from the inventory.

Each page that has an INSERT key gets its own set, so Up returns to the page it was opened from.
"""
import re
from keys import back, command, folder, goto, loader, manifest, multi
import pages

HOSTS = {"main": pages.MAIN, "track": pages.TRACK, "device": pages.DEVICE}
INSERT_AT = (6, 3)
DROP = re.compile(r"(\(m\)|\(s\)|\bmono\b)", re.I)                  # mono/stereo variants of the same plug-in
RESERVED = {(7, 3), (8, 3)}                                         # Undo, Redo
LIST_SLOTS = [(c, r) for r in range(1, 4) for c in range(9) if (c, r) not in RESERVED]       # rows 2-4: 25 keys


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

    def __init__(self, layer_id):
        self.layer_id, self.layers = layer_id, {}

    def write(self, key, keys):
        layer = self.layer_id(key)
        self.layers[layer] = manifest({(7, 3): pages.transport("undo"), (8, 3): pages.transport("redo"), **keys})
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

    def family(self, key, categories, host, filters=True):
        """One family: everything A-Z, and a folder per category. The top row has Up, the filters and the browser."""
        everything = sorted((i for items in categories.values() for i in items), key=lambda i: i["name"].lower())
        cat_ids = {c: self.layer_id(f"{key}/{c}") for c in categories} if filters else {}

        def header(active):
            def keys(page):
                out = {(0, 0): goto(host, {"glyph": "up"}), (8, 0): command("browser-toggle")}
                for i, (cat, layer) in enumerate(cat_ids.items(), 1):
                    model = {"title": cat, "lit": cat == active}
                    climb = [back() for _ in range(page)]               # out of this filter's pages, to everything
                    out[(i, 0)] = folder(layer, model) if active is None else \
                        multi(climb if cat == active else [*climb, folder(layer)], model)
                return out
            return keys

        for cat in cat_ids:
            self.item_list(f"{key}/{cat}", categories[cat], header(cat))
        return self.item_list(key, everything, header(None))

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
    f = Folders(layer_id)
    items = usable(inventory, native_only)
    for mode, page in HOSTS.items():
        layer = f.insert(mode, items)
        docs[page]["Controllers"][0]["Actions"]["%d,%d" % INSERT_AT] = folder(layer, {"glyph": "insert", "title": "Insert Device"})
    return f.layers

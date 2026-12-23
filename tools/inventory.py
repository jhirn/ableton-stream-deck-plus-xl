"""Sort what Live's browser lists into the catalog the Insert page shows: by type, one format per plug-in, with pictures.
The plugin runs this for Rescan Plugins (it asks Live for the list), so there is nothing to start by hand.

  inventory.py --paths    [path, source] pairs from Live's browser as JSON on stdin -> ~/Library/Application Support/Live Deck/catalog.json
  inventory.py --bundle   the catalog the plugin ships: Live's own devices out of yours, no pictures or racks

Pictures (optional): {"icons": ["<folder>", ...]} in tools/local.json (not in git). An image named like the device
("Wavetable.jpg") becomes its key. They are read where they are and only used on this Mac: such icons are rarely yours
to pass on. The first folder with a match wins. Needs rsvg-convert (brew install librsvg).
"""
import base64, collections, concurrent.futures, hashlib, json, pathlib, re, shutil, sqlite3, subprocess, sys, tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = pathlib.Path.home() / "Library/Application Support/Live Deck"
SHIPPED = ROOT / "plugin/io.github.livedeck.sdPlugin/catalog.json"
LIVE_DB = pathlib.Path.home() / "Library/Application Support/Ableton/Live Database"

NATIVE_FX = {
    "Dynamics": ["Compressor", "Glue Compressor", "Limiter", "Multiband Dynamics", "Gate"],
    "EQ & Filter": ["EQ Eight", "Channel EQ", "EQ Three", "Auto Filter"],
    "Reverb & Delay": ["Reverb", "Hybrid Reverb", "Delay", "Echo", "Filter Delay", "Grain Delay"],
    "Distortion": ["Saturator", "Roar", "Drum Buss", "Overdrive", "Pedal", "Amp", "Cabinet",
                   "Dynamic Tube", "Erosion", "Redux", "Vinyl Distortion"],
    "Mod & Space": ["Chorus-Ensemble", "Phaser-Flanger", "Auto Pan", "Auto Shift", "Shifter",
                    "Corpus", "Resonators", "Spectral Resonator", "Spectral Time", "Vocoder", "Beat Repeat"],
    "Utility & Other": ["Utility", "Spectrum", "Tuner", "Looper", "Align Delay"],
}
NATIVE_INSTR = {
    "Synths": ["Wavetable", "Drift", "Meld", "Operator", "Analog", "Collision", "Tension"],
    "Keys & Organs": ["Electric"],
    "Samplers & Drums": ["Simpler", "Sampler", "Drum Rack", "Drum Sampler", "Impulse"],
}
FX_PAGES = list(NATIVE_FX)
INSTR_PAGES = ["Synths", "Keys & Organs", "Samplers & Drums", "Workstations"]

# VST3/AU subcategory -> page
SUBCAT_FX = {"Dynamics": "Dynamics", "Channel Strip": "Dynamics", "Mastering": "Dynamics",
             "EQ": "EQ & Filter", "Filter": "EQ & Filter",
             "Reverb": "Reverb & Delay", "Delay": "Reverb & Delay",
             "Distortion": "Distortion", "Guitar": "Distortion",
             "Modulation": "Mod & Space", "Spatial": "Mod & Space", "Pitch Shift": "Mod & Space",
             "Analyzer": "Utility & Other"}
# name keywords for plugins that only say "Fx"
KEYWORDS_FX = [
    (r"comp|limit|gate|dynam|transient|clip|bus|leveler|de-?ess|squeez", "Dynamics"),
    (r"\beq\b|eq\d|equal|filter|pultec|tilt", "EQ & Filter"),
    (r"verb|room|hall|plate|space|delay|echo|tape echo|dub", "Reverb & Delay"),
    (r"satur|dist|drive|tube|tape|crush|fuzz|amp|cab|warm|grit|clipper", "Distortion"),
    (r"chorus|flang|phase|trem|pan|rotary|vibr|ensemble|shift|pitch|width|stereo|double|tune", "Mod & Space"),
]
KEYWORDS_INSTR = [   # checked in order, before the plugin's own category
    (r"kontakt|komplete|analog lab|xpand|structure|splice|studioverse|studio instrument|landr|omnisphere|keyscape", "Workstations"),
    (r"piano|grand|\bep\b|electric|organ|db-33|keys|keyboard|mellotron|solina|clav|rhodes|wurl|velvet", "Keys & Organs"),
    (r"drum|beat|kit|battery|bfd|flex|mpc|boom|strike|sampl|transfuser", "Samplers & Drums"),
]


DROP = re.compile(r"(\(m\)|\(s\)|\bmono\b)", re.I)            # mono/stereo variants of the same plug-in
FORMAT = {"max": "Max for Live", "vst3": "VST3", "vst2": "VST2", "au": "AU"}


def picture(source, tag, to):
    """The image with the format along its lower edge, where it doesn't cover the name."""
    kind = "png" if source.suffix.lower() == ".png" else "jpeg"
    data = base64.b64encode(source.read_bytes()).decode()
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="144" height="144">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-opacity="0"/><stop offset="1" stop-opacity="0.9"/></linearGradient></defs>
<image width="144" height="144" preserveAspectRatio="xMidYMid slice" xlink:href="data:image/{kind};base64,{data}"/>
<rect y="102" width="144" height="42" fill="url(#g)"/>
<text x="72" y="136" font-family="Helvetica Neue, Helvetica, Arial" font-size="15" fill="#fff" fill-opacity="0.8" text-anchor="middle">{tag}</text></svg>'''
    rsvg = shutil.which("rsvg-convert", path="/opt/homebrew/bin:/usr/local/bin:/usr/bin")
    subprocess.run([rsvg, "-o", str(to)], input=svg.encode(), check=True, capture_output=True)


def add_pictures(items, folders, out):
    """Sets item["icon"] where one of `folders` has an image named like the item."""
    key = lambda n: re.sub(r"[^a-z0-9]", "", n.lower())
    found = {}
    for folder in folders:
        for f in sorted(pathlib.Path(folder).expanduser().rglob("*")):
            if f.suffix.lower() in (".png", ".jpg", ".jpeg"):
                found.setdefault(key(f.stem), f)
    out.mkdir(parents=True, exist_ok=True)

    def one(item):
        src = found.get(key(item["name"]))
        if not src:
            return
        name = hashlib.sha1(f"2|{src}|{src.stat().st_mtime}|{item['format']}".encode()).hexdigest()[:16]
        to = out / f"{name}.png"
        try:
            if not to.exists():
                picture(src, item["format"], to)
            item["icon"] = str(to)
        except Exception as e:                              # that key is drawn instead
            print(f"{item['name']}: {e}", file=sys.stderr)
    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        list(pool.map(one, items))


def live_db(name):
    src = next(LIVE_DB.glob(name))
    tmp = pathlib.Path(tempfile.mkdtemp()) / "db"
    sqlite3.connect(f"file:{src}?mode=ro", uri=True).backup(sqlite3.connect(tmp))
    return sqlite3.connect(tmp)


def classify(name, subcats, is_instr):
    parts = (subcats or "").split("|")
    if is_instr:
        for rx, page in KEYWORDS_INSTR:
            if re.search(rx, name, re.I):
                return page
        if "Drum" in parts or "Sampler" in parts:
            return "Samplers & Drums"
        return "Synths"
    for p in parts[1:]:
        if p in SUBCAT_FX:
            return SUBCAT_FX[p]
    for rx, page in KEYWORDS_FX:
        if re.search(rx, name, re.I):
            return page
    return "Utility & Other"


# devices whose name points the wrong way, or nowhere
PLACE = {"Gated Delay": "Reverb & Delay", "Spectral Blur": "Reverb & Delay", "Re-Enveloper": "Dynamics", "CV Triggers": "Samplers & Drums",
         "LFO": "Mod & Space", "Shaper": "Mod & Space", "Envelope Follower": "Mod & Space"}
RACKS = {"Instruments/Instrument Rack": ("Instrument Racks", "Instrument"), "Drums": ("Drum Racks", "Drums"),
         "Audio Effects/Audio Effect Rack": ("Audio Effect Racks", "Audio Effect"),
         "MIDI Effects/MIDI Effect Rack": ("MIDI Effect Racks", "MIDI Effect")}


def pack_devices(found):
    """The devices Live lists next to its own: those of packs, and its own that the tables above don't place.
    -> [(family, type, item)]"""
    placed = {n for t in (NATIVE_FX, NATIVE_INSTR) for names in t.values() for n in names}
    out = []
    for path, source in found:
        root, _, name = path.partition("/")
        if root not in ("Instruments", "Audio Effects") or "/" in name or name in placed or re.search(r"\.(adv|adg|amxd)$", name):
            continue
        instr = root == "Instruments"
        page = PLACE.get(name) or ("Samplers & Drums" if name.startswith("DS ") else classify(name, "", instr))
        out.append(("instruments" if instr else "fx", page, device(name, path, source)))
    return out


def device(name, path, source):
    own = source == "Built-in"
    return {"name": name, "vendor": "Ableton" if own else source.split(" by ")[-1], "path": path,
            "type": "live" if own else "max"}


def racks(found):
    """{kind: [rack]}: each once, with every sound category Live files it under."""
    out = {kind: {} for kind, _ in RACKS.values()}
    for path, source in found:
        place, _, name = path.rpartition("/")
        root, _, sound = (place, "", "") if place in RACKS else place.rpartition("/")
        if root not in RACKS or not name.endswith(".adg"):
            continue
        kind, label = RACKS[root]
        rack = out[kind].setdefault((name, source), {"name": name[:-4], "vendor": source, "path": path, "format": label, "sounds": []})
        sound = "Drum Kits" if root == "Drums" else sound or "Other"
        if sound not in rack["sounds"]:
            rack["sounds"].append(sound)
    return {kind: list(d.values()) for kind, d in out.items()}


def catalog(found):
    """[path, source] pairs -> {family: {type: [item]}}"""
    paths = [p for p, _ in found]
    db = live_db("Live-plugins-*.db")
    meta = {}
    for sub, ven, name, dev in db.execute(
            "select subcategories, vendor, name, dev_identifier from plugins where enabled=1"):
        meta[(name.lower(), (ven or "").lower())] = (sub, ":instr:" in dev)

    # plugins: Plugins/<fmt>/<vendor>/<name>; prefer VST3 over AU
    best = {}
    for p in paths:
        bits = p.split("/")
        if bits[0] != "Plugins" or len(bits) != 4:
            continue
        fmt, ven, name = bits[1], bits[2], bits[3]
        key = (name.lower(), ven.lower())
        rank = {"VST3": 0, "VST": 1, "AUv2": 2, "AUv3": 3}.get(fmt, 9)  # VST3 > VST2 > AU
        if key not in best or rank < best[key][0]:
            best[key] = (rank, fmt, ven, name, p)

    fx = collections.defaultdict(list); instr = collections.defaultdict(list)
    for (_, fmt, ven, name, p) in best.values():
        sub, is_instr = meta.get((name.lower(), ven.lower()), ("", False))
        item = {"name": name, "vendor": ven, "path": p,
                "type": {"VST3": "vst3", "VST": "vst2"}.get(fmt, "au")}
        (instr if is_instr else fx)[classify(name, sub, is_instr)].append(item)

    have = set(paths)
    for page, names in NATIVE_FX.items():
        for n in reversed(names):
            p = f"Audio Effects/{n}"
            if p in have:
                fx[page].insert(0, {"name": n, "vendor": "Ableton", "path": p, "type": "audiofx"})
    for page, names in NATIVE_INSTR.items():
        for n in names:
            p = f"Instruments/{n}" if f"Instruments/{n}" in have else f"Drums/{n}"
            if p in have:
                instr[page].append({"name": n, "vendor": "Ableton", "path": p,
                                    "type": "drums" if p.startswith("Drums") else "instruments"})

    for family, page, item in pack_devices(found):
        (instr if family == "instruments" else fx)[page].append(item)

    for d in (fx, instr):
        for page in d:
            d[page] = sorted(d[page], key=lambda i: i["name"].lower())

    midi = sorted((device(p.split("/")[1], p, source)
                   for p, source in found if p.startswith("MIDI Effects/") and p.count("/") == 1
                   and not re.search(r"\.(adv|adg|amxd)$", p)), key=lambda i: i["name"].lower())
    out = {"instruments": {p: instr.get(p, []) for p in INSTR_PAGES}, "fx": {p: fx.get(p, []) for p in FX_PAGES},
           "midi": {"MIDI Effects": midi}}
    keep = lambda i: not DROP.search(i["name"]) and i["vendor"] != "Apple"
    devices = {fam: {t: [{"name": i["name"], "vendor": i["vendor"], "path": i["path"], "format": FORMAT.get(i["type"], "Ableton")}
                      for i in items if keep(i)] for t, items in types.items()} for fam, types in out.items()}
    return {**devices, "racks": racks(found)}


def save(path, cat):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(cat, indent=1, ensure_ascii=False))
    tmp.replace(path)


def main():
    if sys.argv[1:] == ["--bundle"]:
        cat = json.loads((OUT / "catalog.json").read_text())
        save(SHIPPED, {fam: {t: [{k: v for k, v in i.items() if k != "icon"} for i in items if i["vendor"] == "Ableton"]
                             for t, items in types.items()} for fam, types in cat.items() if fam != "racks"})
    elif sys.argv[1:] == ["--paths"]:
        cat = catalog(json.load(sys.stdin))
        local = ROOT / "tools/local.json"
        folders = json.loads(local.read_text()).get("icons", []) if local.exists() else []
        if folders:
            add_pictures([i for fam, types in cat.items() if fam != "racks" for items in types.values() for i in items],
                         folders, OUT / "icons")
        save(OUT / "catalog.json", cat)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()

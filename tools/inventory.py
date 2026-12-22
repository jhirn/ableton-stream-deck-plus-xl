"""List the instruments and effects Live has, sorted into categories, from Live's browser and its plug-in database.
Writes build/inventory.json, which build_profile.py turns into the INSERT folders.

Usage: python3 tools/inventory.py   (Live running with the Live Deck control surface; quit Stream Deck first, because
                                    the plugin uses the same UDP port 11001)
"""
import collections, json, pathlib, re, sqlite3, sys, tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from osc import Client  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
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


OSC_ROOTS = [("Instruments", 1), ("Drums", 1), ("Audio Effects", 1), ("MIDI Effects", 1), ("Plugins", 3)]


def browser_paths():
    c = Client(timeout=3.0)
    if not c.query("/live/ext/ping"):
        raise SystemExit("no answer from AbletonOSC's Live Deck extension on UDP 11000 (see live/README.md)")
    paths = []
    for root, depth in OSC_ROOTS:
        c.send("/live/ext/browser/list", root, depth)
        for addr, args in c.messages(until=lambda a: a == "/live/ext/browser/list_done", timeout=5.0):
            if addr == "/live/ext/browser/item":
                paths.append(args[1])
    return paths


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


def main():
    paths = browser_paths()
    db = live_db("Live-plugins-*.db")
    meta = {}
    for sub, ven, name, dev in db.execute(
            "select subcategories, vendor, name, dev_identifier from plugins where enabled=1"):
        meta[(name.lower(), (ven or "").lower())] = (sub, ":instr:" in dev)
    fav_db = live_db("Live-files-*.db")
    favs = {n.rsplit(".", 1)[0] for (n,) in fav_db.execute("select name from files where colors<>1")}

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
                "type": {"VST3": "vst3", "VST": "vst2"}.get(fmt, "au"),
                "favorite": name in favs}
        (instr if is_instr else fx)[classify(name, sub, is_instr)].append(item)

    have = set(paths)
    for page, names in NATIVE_FX.items():
        for n in reversed(names):
            p = f"Audio Effects/{n}"
            if p in have:
                fx[page].insert(0, {"name": n, "vendor": "Ableton", "path": p, "type": "audiofx",
                                    "favorite": n in favs})
    for page, names in NATIVE_INSTR.items():
        for n in names:
            p = f"Instruments/{n}" if f"Instruments/{n}" in have else f"Drums/{n}"
            if p in have:
                instr[page].append({"name": n, "vendor": "Ableton", "path": p,
                                    "type": "drums" if p.startswith("Drums") else "instruments",
                                    "favorite": n in favs})

    for d in (fx, instr):
        for page in d:
            d[page] = sorted(d[page], key=lambda i: i["name"].lower())

    midi = sorted(({"name": p.split("/")[1], "vendor": "Ableton", "path": p, "type": "midifx",
                    "favorite": p.split("/")[1] in favs}
                   for p in paths if p.startswith("MIDI Effects/") and p.count("/") == 1
                   and not re.search(r"\.(adv|adg|amxd)$", p)), key=lambda i: i["name"].lower())
    out = {"fx": {p: fx.get(p, []) for p in FX_PAGES},
           "instruments": {p: instr.get(p, []) for p in INSTR_PAGES},
           "midi": {"MIDI Effects": midi}}
    (ROOT / "build").mkdir(exist_ok=True)
    (ROOT / "build/inventory.json").write_text(json.dumps(out, indent=1))
    for kind, pages in out.items():
        for p, items in pages.items():
            print(f"{kind:12} {p:18} {len(items)}")


if __name__ == "__main__":
    main()

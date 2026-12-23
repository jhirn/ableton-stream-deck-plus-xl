"""Stream Deck actions as profile JSON: the Live Deck plugin's own, and Stream Deck's folders, pages and multi actions.

Stream Deck draws its own keys from an image, so those take a KeyModel (plugin/src/render/svg.ts): `picture()` collects
the models and build_profile.py renders them with the plugin's renderer, so every key looks the same.
"""
import hashlib, json, pathlib, uuid

ROOT = pathlib.Path(__file__).resolve().parent.parent
PLUGIN = {"Name": "Live Deck", "UUID": "io.github.livedeck", "Version": "0.1.0"}
SD = "com.elgato.streamdeck"
MODELS = {}          # image name -> KeyModel


def _raw(uuid_, name, plugin, settings, state=None, children=None):
    a = {"ActionID": str(uuid.uuid4()), "LinkedTitle": True, "Name": name, "Plugin": plugin, "Resources": None,
         "Settings": settings, "State": 0, "States": [state or {}], "UUID": uuid_}
    if children is not None:
        a["Actions"] = [{"Actions": children}]
    return a


# --- the plugin's actions ------------------------------------------------------------------------

def action(kind, settings, name):
    return _raw(f"{PLUGIN['UUID']}.{kind}", name, dict(PLUGIN), settings, {"ShowTitle": False})


def transport(fn):              return action("transport", {"fn": fn}, "Transport")
def track(fn, ref):             return action("track", {"fn": fn, "track": ref}, "Track Key")
def device(fn, **more):         return action("device", {"fn": fn, **more}, "Device Key")
def bank(n):                    return action("bank", {"bank": n}, "Parameter Bank")
def block_nav(direction):       return action("block-nav", {"dir": direction, "step": "1"}, "Track Block")
def track_edit(fn, **more):     return action("track-edit", {"fn": fn, **more}, "Track Color / Rename")
def loader(path):               return action("loader", {"path": path}, "Loader")
def command(press, **gestures): return action("command", {"press": press, **gestures}, "Command")

def song_dial(fn):              return action("song-dial", {"fn": fn}, "Song Dial")
def param_dial(slot):           return action("param-dial", {"slot": slot}, "Device Parameter Dial")
def main_cue_dial():            return action("main-cue-dial", {}, "Main / Cue Dial")
def meter_dial(ref):            return action("meter-dial", {"track": ref}, "Meter Dial")
def mixer_dial(ref, *controls):
    return action("mixer-dial", {"track": ref, **({"controls": list(controls)} if controls else {})}, "Mixer Dial")


# --- Stream Deck's own actions -------------------------------------------------------------------

def picture(model):
    name = "key-" + hashlib.sha1(json.dumps(model, sort_keys=True).encode()).hexdigest()[:12]
    MODELS[name] = model
    return {"Image": f"Images/{name}.png", "Title": "", "ShowTitle": False}


def _sd(kind, name, settings, model=None, plugin_name=None):
    return _raw(f"{SD}.{kind}", name, {"Name": plugin_name or name, "UUID": f"{SD}.{kind}", "Version": "1.0"}, settings,
                picture(model) if model else None)


def folder(layer, model=None):
    """The key that opens a folder. Stream Deck keeps only one such key per folder: anywhere else use `link`."""
    return _sd("profile.openchild", "Create Folder", {"ProfileUUID": layer.lower()}, model)


def back(model=None):
    return _sd("profile.backtoparent", "Parent Folder", {}, model, "Open Parent Folder")


def multi(children, model):
    return _raw(f"{SD}.multiactions.routine", "Multi Action",
                {"Name": "Multi Action", "UUID": f"{SD}.multiactions", "Version": "1.0"}, {}, picture(model), children)


def link(layer, model, climb=0):
    """Up `climb` folders, then into this one. Inside a multi action a folder may be opened from several keys."""
    return multi([*(back() for _ in range(climb)), folder(layer)], model)


def goto(page, model):
    """Go to a page (1-based). A multi action, because Stream Deck paints the page number on a bare Go to Page key."""
    return multi([_sd("page.goto", "Go to Page", {"PageIndex": page})], model)


def open_file(path, model):
    return _sd("system.open", "Open", {"path": f'"{path}"'}, model)


def switch_profile(device_id, profile, model):
    return _sd("profile.rotate", "Switch Profile",
               {"DeviceUUID": device_id, "PageIndex": 0, "ProfileUUID": profile}, model)


def manifest(keys, dials=None, name=""):
    at = lambda d: {f"{c},{r}": a for (c, r), a in (d or {}).items()}
    return {"Controllers": [{"Actions": at(keys), "Type": "Keypad"}, {"Actions": at(dials), "Type": "Encoder"}],
            "Icon": "", "Name": name}

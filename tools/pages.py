"""The pages of the Live Deck profile: what sits on every key (column, row) and dial. Change the layout here.

A page function returns (keys, dials). Every page also gets the mode block (top right) and Undo/Redo (bottom right);
The plugin draws the Insert page itself (plugin/src/actions/insert.ts). Track references: "selected", "slot:N" (Mixer block column), "r:N" (return),
"m" (Main). Function and command names: plugin/src/live/commands.ts and the property inspector (ui/settings.html).
"""
from keys import (bank, block_nav, command, device, goto, insert, main_cue_dial, manifest, meter_dial, mixer_dial, param_dial,
                  song_dial, switch_profile, track, track_edit, transport)

MAIN, MIXER, DEVICE, TRACK, CLIPS, RETURNS, COLOR, RENAME, INSERT = range(1, 10)      # 1-based, in profile order
NAMES = {MAIN: "Main", MIXER: "Mixer", DEVICE: "Device", TRACK: "Track", CLIPS: "Clips", RETURNS: "Returns",
         COLOR: "Color", RENAME: "Rename", INSERT: "Insert"}
# COLOR, RENAME and INSERT are also in the plugin: actions/track-edit.ts PAGES, actions/insert.ts INSERT_PAGE
RENAME_PRESETS = ["Kick", "Snare", "Hats", "Perc", "Drums", "Bass", "Sub Bass", "808",
                  "Guitar 1", "Guitar 2", "Keys", "Piano", "Synth", "Pad", "Lead", "Arp",
                  "Pluck", "Strings", "Brass", "Vocal 1", "Vocal 2", "Adlibs 1", "Adlibs 2", "BG Vox",
                  "Chops", "FX", "Riser", "Impact", "Atmos", "Bus", "Reverb", "Delay"]

MODE_BLOCK = {(7, 0): ("mixer", MIXER), (8, 0): ("main", MAIN), (7, 1): ("clips", CLIPS), (8, 1): ("track", TRACK)}
LIT = {MAIN: "main", MIXER: "mixer", RETURNS: "mixer", CLIPS: "clips", TRACK: "track", DEVICE: "track"}


def mode_block(page, home=None):
    """Mode selectors; the current one is lit. TRACK switches between Track and Device while on either. MAIN on Main
    leaves for the profile in `home` (tools/local.json), if there is one."""
    keys = {}
    for pos, (name, target) in MODE_BLOCK.items():
        look, lit = name, name == LIT[page]
        if name == "track" and page == TRACK:
            target = DEVICE
        elif name == "track" and page == DEVICE:
            look = "device"
        model = {"glyph": look, "title": look.capitalize(), **({"lit": True} if lit else {})}
        leave = name == "main" and page == MAIN and home
        keys[pos] = switch_profile(home["device"], home["profile"], model) if leave else goto(target, model)
    return keys


# A track's state keys, top to bottom, wherever a column is a track
STATE = ("mute", "monitor", "solo", "arm")


def undo_redo():
    return {(7, 3): command("undo", long="undo-history"), (8, 3): transport("redo")}


def transport_keys(top=False):
    """Play, Stop, Record: keys 5-7 of the top row on Main and Track; down column 7 where tracks fill the top row."""
    spots = [(4, 0), (5, 0), (6, 0)] if top else [(6, 0), (6, 1), (6, 2)]
    return dict(zip(spots, map(transport, ("play", "stop", "record"))))


def main_page():
    """One job per row: time and view, then (under the transport) loop and punch, automation, recording."""
    rows = [["link", "metronome", "follow"],
            [None, None, None, None, "loop", "punch-in", "punch-out"],
            ["automation-mode", "draw-mode", "automation-arm", "re-enable-automation"],
            ["midi-keyboard", "capture", "overdub", "session-record"]]
    keys = {(c, r): transport(fn) for r, row in enumerate(rows) for c, fn in enumerate(row) if fn}
    keys.update(transport_keys(top=True))
    dials = [song_dial("track"), song_dial("zoom"), song_dial("position"), song_dial("loop"), mixer_dial("selected"),
             meter_dial("m")]
    return keys, {(i, 0): d for i, d in enumerate(dials)}


def mixer_page():
    keys = {(c, r): track(fn, f"slot:{c}") for c in range(6) for r, fn in enumerate(STATE)}
    keys.update(transport_keys())
    keys[(6, 3)] = goto(RETURNS, {"glyph": "returns", "title": "Returns"})
    keys[(7, 2)], keys[(8, 2)] = block_nav("left"), block_nav("right")       # press: one track, double or hold: six
    return keys, {(i, 0): mixer_dial(f"slot:{i}", "volume", "panning", "sends") for i in range(6)}


def returns_page():
    keys = {(c, r): track(fn, f"r:{c}") for c in range(2) for r, fn in enumerate(STATE) if fn in ("mute", "solo")}
    keys.update(transport_keys())
    keys[(6, 3)] = goto(MIXER, {"glyph": "tracks", "title": "Tracks"})
    return keys, {(0, 0): mixer_dial("r:0", "volume", "panning"), (1, 0): mixer_dial("r:1", "volume", "panning"),
                  (2, 0): mixer_dial("m", "volume"), (3, 0): main_cue_dial()}


def track_page():
    """The selected track: its state (column 1), what can be done to it (rows 1-2), its devices (rows 3-4: a press opens
    the Device page on that one)."""
    keys = {(0, r): track(fn, "selected") for r, fn in enumerate(STATE)}
    spots = [*((c, 2) for c in range(1, 7)), *((c, 3) for c in range(1, 6))]
    keys.update({pos: device("open", slot=i) for i, pos in enumerate(spots)})
    keys.update({(1, 0): track_edit("color-menu"), (2, 0): track_edit("rename-menu"),
                 (6, 1): transport("back-to-arranger"),                       # lit while clips override the Arrangement
                 (1, 1): transport("freeze"), (2, 1): transport("duplicate-track"), **transport_keys(top=True)})
    dials = [song_dial("track"), *(mixer_dial("selected", c) for c in ("volume", "send:0", "send:1", "panning")),
             song_dial("device")]
    return keys, {(i, 0): d for i, d in enumerate(dials)}


def device_page():
    """The selected device: its state and rack keys, the track's device list (row 3), its parameter banks above the
    dials (row 4), six parameters on the dials."""
    row = ["onoff", "prev", "next", "move-left", "move-right", "plugin-window", "hotswap"]
    keys = {(c, 0): device(fn) for c, fn in enumerate(row)}
    keys[(0, 1)] = device("macros")
    keys.update({(c, 2): device("slot", slot=c) for c in range(6)})
    keys[(6, 1)], keys[(6, 2)] = device("list-prev"), device("list-next")
    keys.update({(c, 3): bank(c) for c in range(6)})
    return keys, {(i, 0): param_dial(i) for i in range(6)}


def clips_page():
    return {}, {}


def popup_page(page):
    """COLOR / RENAME: back at the top left, then Live's colours or the name presets; each returns to Track."""
    to_track = {"returnPage": TRACK - 1}
    slots = [(c, r) for r in range(4) for c in range(9)][1:]
    items = [track_edit("color", color=i, **to_track) for i in range(len(slots))] if page == COLOR else \
            [track_edit("rename", name=n, **to_track) for n in RENAME_PRESETS]
    return {(0, 0): track_edit("back", **to_track), **dict(zip(slots, items))}


PAGES = {MAIN: main_page, MIXER: mixer_page, DEVICE: device_page, TRACK: track_page, CLIPS: clips_page,
         RETURNS: returns_page}


def build(page, home=None):
    if page == INSERT:
        return manifest({(n % 9, n // 9): insert("cell", n=n) for n in range(36)}, name=NAMES[page])
    if page in (COLOR, RENAME):
        return manifest(popup_page(page), name=NAMES[page])
    keys, dials = PAGES[page]()
    if page in (MAIN, TRACK, DEVICE):
        keys[(6, 3)] = insert("open", page=page - 1)                   # comes back to this page
    return manifest({**undo_redo(), **keys, **mode_block(page, home)}, dials, NAMES[page])

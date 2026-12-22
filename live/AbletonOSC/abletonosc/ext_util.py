"""Pure helpers for the Stream Deck extension handler (ext.py).

Nothing here imports Live, so it can be unit tested outside Live (see live/tests/).
"""
import re

# ---------------------------------------------------------------------------------------------
# Track references: "t:3" (regular track 3), "r:0" (return A), "m" (Main / master)
# ---------------------------------------------------------------------------------------------

def parse_ref(ref):
    """Return (kind, index) for a track reference. kind is 'track', 'return' or 'master'."""
    if isinstance(ref, bool):
        raise ValueError("bad track ref: %r" % (ref,))
    if isinstance(ref, (int, float)):
        return ("track", int(ref))
    s = str(ref).strip().lower()
    if s in ("m", "main", "master"):
        return ("master", 0)
    m = re.match(r"^(t|r)\s*:\s*(\d+)$", s)
    if m:
        return ("track" if m.group(1) == "t" else "return", int(m.group(2)))
    if s.isdigit():
        return ("track", int(s))
    raise ValueError("bad track ref: %r" % (ref,))


def make_ref(kind, index=0):
    if kind == "master":
        return "m"
    return ("t:%d" if kind == "track" else "r:%d") % int(index)


def ordered_refs(n_tracks, n_returns, include_returns=True):
    """Track selection order, as in Live: tracks, then returns, then Main."""
    refs = [make_ref("track", i) for i in range(n_tracks)]
    if include_returns:
        refs += [make_ref("return", i) for i in range(n_returns)]
        refs.append("m")
    return refs


def step_ref(current, delta, n_tracks, n_returns, include_returns=True):
    """Move the selection by `delta`, clamped at both ends (never wraps)."""
    refs = ordered_refs(n_tracks, n_returns, include_returns)
    if not refs:
        return None
    try:
        kind, idx = parse_ref(current)
        cur = refs.index(make_ref(kind, idx))
    except ValueError:
        cur = 0
    return refs[max(0, min(len(refs) - 1, cur + int(delta)))]


def track_type(has_midi_input, is_foldable, kind="track"):
    if kind == "return":
        return "return"
    if kind == "master":
        return "master"
    if is_foldable:
        return "group"
    return "midi" if has_midi_input else "audio"


# ---------------------------------------------------------------------------------------------
# Values
# ---------------------------------------------------------------------------------------------

def clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


def nudge(value, lo, hi, delta_fraction, quantized=False):
    """Move `value` by a fraction of its range. Quantized parameters move by whole steps."""
    if quantized:
        step = 1 if delta_fraction > 0 else -1 if delta_fraction < 0 else 0
        return clamp(round(value) + step, lo, hi)
    return clamp(value + (hi - lo) * delta_fraction, lo, hi)


# ---------------------------------------------------------------------------------------------
# Browser paths
# ---------------------------------------------------------------------------------------------

# Path roots (normalized) -> Live.Browser attribute
ROOTS = {
    "instruments": "instruments", "audioeffects": "audio_effects", "audiofx": "audio_effects",
    "midieffects": "midi_effects", "midifx": "midi_effects", "drums": "drums", "plugins": "plugins",
    "sounds": "sounds", "samples": "samples", "packs": "packs", "userlibrary": "user_library",
    "maxforlive": "max_for_live", "m4l": "max_for_live", "clips": "clips",
    "currentproject": "current_project", "userfolders": "user_folders",
}
EXT = re.compile(r"\.(adv|adg|aupreset|vstpreset|fxp|amxd|alc|als)$", re.I)


def norm(name):
    return re.sub(r"[^a-z0-9]", "", str(name).lower())


def split_path(path):
    """'Audio Effects/EQ Eight' or ['Audio Effects', 'EQ Eight'] -> ['Audio Effects', 'EQ Eight']."""
    if isinstance(path, (list, tuple)):
        parts = []
        for p in path:
            parts += split_path(p) if "/" in str(p) and len(path) == 1 else [str(p)]
        return [p for p in parts if p.strip()]
    return [p for p in str(path).split("/") if p.strip()]


def root_attr(name):
    return ROOTS.get(norm(name))


def match_child(children, name, name_of=lambda c: c.name):
    """Best match for `name` among children: exact, then case/punctuation-insensitive, then
    ignoring a preset extension (.adv, .adg, ...)."""
    children = list(children)
    for c in children:
        if name_of(c) == name:
            return c
    n = norm(name)
    for c in children:
        if norm(name_of(c)) == n:
            return c
    n = norm(EXT.sub("", name))
    for c in children:
        if norm(EXT.sub("", name_of(c))) == n:
            return c
    return None


def walk(root, parts, children_of=lambda i: i.children, name_of=lambda c: c.name):
    """Follow `parts` from `root`. Returns the item or None."""
    item = root
    for p in parts:
        item = match_child(children_of(item), p, name_of)
        if item is None:
            return None
    return item


def flatten(item, children_of=lambda i: i.children, is_loadable=lambda i: i.is_loadable,
            max_depth=3, limit=1000, include_self=False):
    """Loadable descendants of `item`, depth first (used for Hot-Swap preset lists)."""
    out = []

    def rec(it, depth):
        if len(out) >= limit:
            return
        if (include_self or depth > 0) and is_loadable(it):
            out.append(it)
        if depth < max_depth:
            for c in children_of(it):
                rec(c, depth + 1)
    rec(item, 0)
    return out


# ---------------------------------------------------------------------------------------------
# Devices
# ---------------------------------------------------------------------------------------------

def fallback_banks(n_params, size=8):
    """Banks when Live's bank definitions aren't available: parameter 0 (Device On) skipped,
    then chunks of `size`. Returns [(name, [param indices])]."""
    idx = list(range(1, n_params))
    banks = []
    for b in range(0, len(idx), size):
        banks.append(("Bank %d" % (b // size + 1), idx[b:b + size]))
    return banks or [("Bank 1", [])]


def move_position(index, delta, count):
    """Target position for Song.move_device within the same chain."""
    return clamp(index + delta, 0, max(0, count - 1))


# ---------------------------------------------------------------------------------------------
# Loudness add-on
# ---------------------------------------------------------------------------------------------

# Parameter names the loudness device publishes (LUFS values), matched case/punctuation-insensitively.
LOUDNESS_PARAMS = {
    "momentary": ("lufs m", "lufsm", "momentary", "momentary lufs"),
    "short": ("lufs s", "lufss", "short term", "shortterm", "short-term lufs"),
    "integrated": ("lufs i", "lufsi", "integrated", "integrated lufs"),
}


def find_loudness_params(names):
    """{'momentary': index, ...} for a device's parameter names; {} unless at least momentary or short-term exists."""
    wanted = {k: {norm(a) for a in v} for k, v in LOUDNESS_PARAMS.items()}
    found = {}
    for i, n in enumerate(names):
        for k, aliases in wanted.items():
            if k not in found and norm(n) in aliases:
                found[k] = i
    return found if ("momentary" in found or "short" in found) else {}


def step_grid(t, step, n):
    """`n` grid steps from `t`: from between two lines, the first step only reaches the next line."""
    import math
    q = t / step
    base = math.floor(q + 1e-6) if n > 0 else math.ceil(q - 1e-6)
    return max(0.0, (base + n) * step)


def step_stops(t, stops, n):
    """`n` stops before or after `t` (stays on the first or last one)."""
    stops = sorted(set(round(float(x), 6) for x in stops))
    if n > 0:
        ahead = [x for x in stops if x > t + 1e-6]
        return ahead[min(n, len(ahead)) - 1] if ahead else t
    behind = [x for x in stops if x < t - 1e-6]
    return behind[max(n, -len(behind))] if behind and n else t

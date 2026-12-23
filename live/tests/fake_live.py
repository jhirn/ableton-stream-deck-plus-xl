"""A small fake of Live's Python API, enough to run abletonosc/ext.py outside Live.

Objects notify listeners like Live: add_<prop>_listener / remove_<prop>_listener, called when the property is set.
"""
import importlib.util, pathlib, sys, types

ROOT = pathlib.Path(__file__).resolve().parent.parent / "AbletonOSC/abletonosc"


class Observable:
    def __init__(self, **props):
        object.__setattr__(self, "_listeners", {})
        for k, v in props.items():
            object.__setattr__(self, k, v)

    def __getattr__(self, name):
        for verb in ("add", "remove"):
            if name.startswith(verb + "_") and name.endswith("_listener"):
                prop = name[len(verb) + 1:-len("_listener")]
                if prop not in self.__dict__ and prop not in type(self).__dict__:
                    raise AttributeError(name)
                lst = self._listeners.setdefault(prop, [])
                if verb == "add":
                    def add(cb):
                        if cb in lst:
                            raise RuntimeError("Observer already connected")
                        lst.append(cb)
                    return add
                return lambda cb: lst.remove(cb)
        raise AttributeError(name)

    def __setattr__(self, name, value):
        object.__setattr__(self, name, value)
        self.notify(name)

    def notify(self, prop):
        for cb in list(self._listeners.get(prop, [])):
            cb()

    def listeners(self, prop):
        return len(self._listeners.get(prop, []))


class Param(Observable):
    def __init__(self, name, value=0.0, lo=0.0, hi=1.0, default=0.0):
        super().__init__(name=name, value=value, min=lo, max=hi, is_quantized=False, default_value=default)

    def str_for_value(self, v):
        return "%.2f" % v


class Track(Observable):
    def __init__(self, name, midi=False, master=False):
        super().__init__(name=name, mute=False, solo=False, arm=False, current_monitoring_state=1, color=0,
                         color_index=0, is_frozen=False, has_midi_input=midi, is_foldable=False, has_audio_output=not midi, can_be_armed=not master,
                         output_meter_level=0.0, output_meter_left=0.0, output_meter_right=0.0, devices=[],
                         clip_slots=[], arrangement_clips=[], group_track=None, fold_state=0)
        object.__setattr__(self, "mixer_device", types.SimpleNamespace(
            volume=Param("Volume", 0.85), panning=Param("Pan", 0.0, -1.0, 1.0), sends=[], cue_volume=Param("Cue", 0.85)))
        object.__setattr__(self, "view", Observable(selected_device=None))

    def __repr__(self):
        return "<Track %s>" % self.name


class SongView(Observable):
    def __setattr__(self, name, value):
        group = value.group_track if name == "selected_track" else None
        while group:
            if group.fold_state:
                raise RuntimeError("The given Track is invisible")
            group = group.group_track
        super().__setattr__(name, value)


class Song(Observable):
    def begin_undo_step(self): pass
    def end_undo_step(self): pass

    def __init__(self, names):
        super().__init__(tracks=[Track(n) for n in names], return_tracks=[Track("A-Reverb")], cue_points=[],
                         start_time=0.0, current_song_time=0.0, is_playing=False, record_mode=False, last_event_time=64.0, song_length=128.0,
                         loop_start=8.0, loop_length=16.0, signature_numerator=4, signature_denominator=4)
        object.__setattr__(self, "master_track", Track("Main", master=True))
        object.__setattr__(self, "view", SongView(selected_track=self.tracks[0]))
        object.__setattr__(self, "notify_selection_mid_insert", True)
        object.__setattr__(self, "visible_grid", None)
        object.__setattr__(self, "nothing_selected", False)
        object.__setattr__(self, "late", None)               # {}: positions apply only once the call has returned

    def __setattr__(self, name, value):
        if name == "start_time":                             # Live ignores it: always the loop's start
            return
        if name == "current_song_time" and self.late is not None:
            self.late[name] = value
            return
        super().__setattr__(name, value)

    def apply(self):
        for k, v in self.late.items():
            Observable.__setattr__(self, k, v)
        self.late.clear()

    def _create(self, name, midi, index):
        t = Track(name, midi=midi)
        at = len(self.tracks) if index < 0 else index
        if self.notify_selection_mid_insert:
            # Live selects the new track and notifies before song.tracks contains it
            self.view.selected_track = t
        new = list(self.tracks)
        new.insert(at, t)
        self.tracks = new
        if not self.notify_selection_mid_insert:
            self.view.selected_track = t
        return t

    def play_selection(self):
        self.is_playing = not self.nothing_selected

    def start_playing(self):
        self.is_playing = True
        self.current_song_time = self.loop_start

    def set_or_delete_cue(self):
        t = self.current_song_time
        if self.visible_grid and not any(c.time == t for c in self.cue_points):    # measured in Live 12.4
            t = round(t / self.visible_grid()) * self.visible_grid()
        keep = [c for c in self.cue_points if c.time != t]
        self.cue_points = keep if len(keep) < len(self.cue_points) else keep + [Observable(name="Marker", time=t)]

    def create_midi_track(self, index=-1):
        return self._create("MIDI", True, index)

    def create_audio_track(self, index=-1):
        return self._create("Audio", False, index)


class OSCServer:
    def __init__(self):
        self.sent = []
        self.handlers = {}

    def add_handler(self, address, fn):
        self.handlers[address] = fn

    def send(self, address, params=()):
        self.sent.append((address, tuple(params)))

    def call(self, address, *params):
        return self.handlers[address](tuple(params))

    def last(self, address):
        return next((p for a, p in reversed(self.sent) if a == address), None)


class Manager:
    def __init__(self, song):
        self.osc_server = OSCServer()
        self.song = song
        self.scheduled = []
        self.handlers = []

    def schedule_message(self, ticks, cb):
        self.scheduled.append(cb)

    def run_scheduled(self):
        jobs, self.scheduled = self.scheduled, []
        for cb in jobs:
            cb()


def load_ext(song):
    """Import abletonosc/ext.py against the fakes. Returns (handler, manager)."""
    live = types.ModuleType("Live")
    nav = types.SimpleNamespace(up=0, down=1, left=2, right=3)
    live.Application = types.SimpleNamespace(
        Application=types.SimpleNamespace(View=types.SimpleNamespace(NavDirection=nav)),
        get_application=lambda: types.SimpleNamespace(browser=Observable(hotswap_target=None), view=None))
    live.Device = types.SimpleNamespace(DeviceType=types.SimpleNamespace(undefined=0, instrument=1, audio_effect=2, midi_effect=4))
    sys.modules["Live"] = live

    class Component:
        def __init__(self, *a, **k):
            pass
    for name in ("ableton", "ableton.v2", "ableton.v2.control_surface"):
        sys.modules.setdefault(name, types.ModuleType(name))
    comp = types.ModuleType("ableton.v2.control_surface.component")
    comp.Component = Component
    sys.modules["ableton.v2.control_surface.component"] = comp

    pkg = types.ModuleType("fakeosc")
    pkg.__path__ = [str(ROOT)]
    sys.modules["fakeosc"] = pkg
    srv = types.ModuleType("fakeosc.osc_server")
    srv.OSCServer = OSCServer
    sys.modules["fakeosc.osc_server"] = srv
    for mod in ("ext_util", "handler", "ext"):
        sys.modules.pop("fakeosc." + mod, None)
        spec = importlib.util.spec_from_file_location("fakeosc." + mod, ROOT / (mod + ".py"))
        m = importlib.util.module_from_spec(spec)
        sys.modules["fakeosc." + mod] = m
        spec.loader.exec_module(m)
    ext = sys.modules["fakeosc.ext"]
    ext.AbletonOSCHandler.song = property(lambda self: self.manager.song)
    manager = Manager(song)
    h = ext.ExtHandler(manager)
    manager.handlers.append(h)
    return h, manager

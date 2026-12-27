"""Stream Deck extension handler for AbletonOSC: everything the Stream Deck plugin needs that stock
AbletonOSC doesn't offer. All addresses live under /live/ext/.

Track references are strings: "t:<n>" (regular track), "r:<n>" (return track), "m" (Main).
Push messages (listeners) are sent to the default AbletonOSC response port (11001).

See live/README.md for the full address list.
"""
import contextlib, json, os, time, traceback
import Live
from .handler import AbletonOSCHandler
from . import ext_util as U


def _version():
    """The script's version (livedeck.json): the plugin compares it with the copy it bundles."""
    try:
        with open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "livedeck.json")) as f:
            return str(json.load(f)["version"])
    except Exception:
        return "0"


EXT_VERSION = _version()
# Changes every time the script is (re)loaded: the client re-subscribes when it sees a new one.
SESSION = "%x" % int(time.time() * 1000)
DEV_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "dev")
NAV = Live.Application.Application.View.NavDirection


# name -> (object getter, attribute). All observable in Live's API.
SONG_FLAGS = {
    "follow_song": (lambda h: h.song.view, "follow_song"),
    "draw_mode": (lambda h: h.song.view, "draw_mode"),
    "session_automation_record": (lambda h: h.song, "session_automation_record"),
    "re_enable_automation_enabled": (lambda h: h.song, "re_enable_automation_enabled"),
    "start_stop_sync": (lambda h: h.song, "is_ableton_link_start_stop_sync_enabled"),
}


class _Subs:
    """Listener registry: groups of (subject, prop, callback) that can be dropped together."""

    def __init__(self, logger):
        self.groups = {}
        self.logger = logger

    def add(self, group, subject, prop, cb):
        logger = self.logger

        def safe():
            try:
                cb()
            except Exception as e:   # never let one failing push kill the listener chain
                logger.warning("ext: listener %s/%s failed: %s" % (group, prop, e))
        try:
            getattr(subject, "add_%s_listener" % prop)(safe)
        except Exception as e:
            self.logger.info("ext: can't listen to %s (%s)" % (prop, e))
            return
        self.groups.setdefault(group, []).append((subject, prop, safe))

    def clear(self, group):
        for subject, prop, cb in self.groups.pop(group, []):
            try:
                getattr(subject, "remove_%s_listener" % prop)(cb)
            except Exception:
                pass   # subject already gone (deleted track/device): benign

    def clear_prefix(self, prefix):
        for g in [g for g in self.groups if g.startswith(prefix)]:
            self.clear(g)

    def clear_all(self):
        for g in list(self.groups):
            self.clear(g)

    def has(self, group):
        return group in self.groups


class ExtHandler(AbletonOSCHandler):
    LEASE_SECONDS = 10.0

    def __init__(self, manager):
        self.subs = None
        self.pump = None
        self.structure = None
        self.track_listens = {}          # group -> (prop, params): re-resolved when tracks move
        self.last_ping = None            # client lease: listeners are dropped when the client stops pinging
        self.alive = True
        self.marker = {"at": 0.0, "live": 0.0, "playing": False, "stopped": 0.0, "later": None}     # follow_start
        self.opened = []                                     # collapsed groups we opened to reach a track inside
        self.arr = {"at": 0.0, "set": 0.0,                                   # where
                    "grid": None, "moved": 0.0, "probing": False, "pending": 0}      # grid_step
        self.bank_index = 0
        self.hotswap = {"device": None, "items": [], "index": -1}
        super().__init__(manager)
        self.class_identifier = "ext"

    # -----------------------------------------------------------------------------------------
    # helpers
    # -----------------------------------------------------------------------------------------
    @property
    def app(self):
        return Live.Application.get_application()

    @property
    def browser(self):
        return self.app.browser

    def send(self, address, params=()):
        self.osc_server.send("/live/ext" + address, tuple(params))

    def track(self, ref):
        kind, i = U.parse_ref(ref)
        if kind == "master":
            return self.song.master_track
        if kind == "return":
            return self.song.return_tracks[i]
        return self.song.tracks[i]

    def ref_of(self, track):
        if track == self.song.master_track:
            return "m"
        for i, t in enumerate(self.song.tracks):
            if t == track:
                return U.make_ref("track", i)
        for i, t in enumerate(self.song.return_tracks):
            if t == track:
                return U.make_ref("return", i)
        return ""

    def type_of(self, track):
        kind = U.parse_ref(self.ref_of(track) or "t:0")[0]
        try:
            midi, fold = track.has_midi_input, track.is_foldable
        except Exception:
            midi, fold = False, False
        return U.track_type(midi, fold, kind)

    def selected_track(self):
        return self.song.view.selected_track

    def selected_device(self):
        t = self.selected_track()
        return t.view.selected_device if t is not None else None

    def device_index(self, track, device):
        for i, d in enumerate(track.devices):
            if d == device:
                return i
        return -1

    @staticmethod
    def safe(fn, default=None):
        try:
            return fn()
        except Exception:
            return default

    # -----------------------------------------------------------------------------------------
    # API
    # -----------------------------------------------------------------------------------------
    def init_api(self):
        self.subs = _Subs(self.logger)
        add = self.osc_server.add_handler

        # The manager reads the socket every 100 ms, too coarse for a dial: read it every 20 ms as well.
        self.pump = self.safe(lambda: Live.Base.Timer(callback=self.pump_osc, interval=20, repeat=True))
        if self.pump:
            self.pump.start()

        add("/live/ext/ping", self.ping)
        if os.path.isdir(DEV_DIR):               # only in a script installed by tools/dev.py
            add("/live/ext/dev/run", self.dev_run)
        self.structure = _Subs(self.logger)
        self.structure.add("structure", self.song, "tracks", self.tracks_moved)
        self.structure.add("structure", self.song, "return_tracks", self.tracks_moved)
        self.follow_start()                      # always: the marker can't be looked up later
        self.schedule_lease_check()

        # --- song: track list (count, names, types) --------------------------------------------
        add("/live/ext/song/start_listen/tracks", lambda p: self.listen_tracks())
        add("/live/ext/song/stop_listen/tracks", lambda p: self.subs.clear_prefix("tracks"))
        add("/live/ext/song/get/tracks", lambda p: self.push_tracks())

        # --- song: start point (where Play begins) and locators ---------------------------------
        add("/live/ext/song/start_listen/timeline", lambda p: self.listen_timeline())
        add("/live/ext/song/stop_listen/timeline", lambda p: self.subs.clear_prefix("timeline"))
        add("/live/ext/song/get/timeline", lambda p: self.push_timeline())
        add("/live/ext/song/start_point/step", self.start_point_step)
        add("/live/ext/song/start_point/here", lambda p: self.start_here())
        add("/live/ext/song/play", lambda p: self.play())
        add("/live/ext/song/marker/toggle", lambda p: self.toggle_marker())
        add("/live/ext/song/marker/rename", lambda p: self.rename_marker(float(p[0]), str(p[1])))
        add("/live/ext/song/marker/delete", lambda p: self.delete_marker(float(p[0])))

        # --- view: selected track, zoom/scroll ------------------------------------------------
        add("/live/ext/view/start_listen/selected_track", lambda p: self.listen_selected_track())
        add("/live/ext/view/stop_listen/selected_track", lambda p: self.subs.clear_prefix("seltrack"))
        add("/live/ext/view/get/selected_track", lambda p: self.push_selected_track())
        add("/live/ext/view/set/selected_track", self.set_selected_track)
        add("/live/ext/view/select_track_delta", self.select_track_delta)
        add("/live/ext/view/zoom", lambda p: self.nav("zoom", p))
        add("/live/ext/view/scroll", lambda p: self.nav("scroll", p))
        add("/live/ext/view/show", lambda p: self.app.view.show_view(str(p[0])))
        add("/live/ext/view/focus", lambda p: self.app.view.focus_view(str(p[0])))
        add("/live/ext/view/toggle", self.view_toggle)

        # --- song / song.view flags stock AbletonOSC doesn't expose ---------------------------
        for prop in SONG_FLAGS:
            add("/live/ext/song/get/%s" % prop, (lambda prop: lambda p: (self.flag_value(prop),))(prop))
            add("/live/ext/song/set/%s" % prop, (lambda prop: lambda p: self.flag_set(prop, p))(prop))
            add("/live/ext/song/start_listen/%s" % prop, (lambda prop: lambda p: self.flag_listen(prop))(prop))
            add("/live/ext/song/stop_listen/%s" % prop, (lambda prop: lambda p: self.subs.clear("flag:" + prop))(prop))

        # --- tracks by reference: mixer + state -----------------------------------------------
        for prop in ("volume", "panning", "cue_volume", "send", "mute", "solo", "arm",
                     "current_monitoring_state", "name", "color", "output_meter_level", "output_meter_left",
                     "output_meter_right", "is_frozen", "meters"):
            add("/live/ext/track/get/%s" % prop, (lambda prop: lambda p: self.track_get(prop, p))(prop))
            add("/live/ext/track/set/%s" % prop, (lambda prop: lambda p: self.track_set(prop, p))(prop))
            add("/live/ext/track/start_listen/%s" % prop,
                (lambda prop: lambda p: self.track_listen(prop, p))(prop))
            add("/live/ext/track/stop_listen/%s" % prop,
                (lambda prop: lambda p: self.track_unlisten(prop, p))(prop))
        for prop in ("mute", "solo", "arm"):
            add("/live/ext/track/toggle/%s" % prop, (lambda prop: lambda p: self.track_toggle(prop, p))(prop))
        add("/live/ext/track/cycle_monitoring", self.track_cycle_monitoring)
        for prop in ("volume", "panning", "cue_volume", "send"):
            add("/live/ext/track/nudge/%s" % prop, (lambda prop: lambda p: self.track_nudge(prop, p))(prop))
        add("/live/ext/track/stop_all_clips", lambda p: self.track(p[0]).stop_all_clips())
        add("/live/ext/track/set_color", self.track_set_color)
        add("/live/ext/track/duplicate", self.track_duplicate)
        add("/live/ext/song/create_track", self.create_track)
        add("/live/ext/track/get/info", lambda p: self.track_info(p[0]))

        # --- devices on the selected track ----------------------------------------------------
        add("/live/ext/device/start_listen/state", lambda p: self.listen_device_state())
        add("/live/ext/device/stop_listen/state", lambda p: self.subs.clear_prefix("dev"))
        add("/live/ext/device/get/state", lambda p: self.push_device_state())
        add("/live/ext/device/select", self.device_select)
        add("/live/ext/device/select_delta", self.device_select_delta)
        add("/live/ext/device/toggle_active", self.device_toggle_active)
        add("/live/ext/device/move", self.device_move)
        add("/live/ext/device/toggle_editor", self.device_toggle_editor)
        add("/live/ext/device/wrap", self.device_wrap)
        add("/live/ext/device/toggle_chains", self.device_toggle_chains)
        add("/live/ext/device/collapse", self.device_collapse)
        add("/live/ext/device/delete", self.device_delete)

        # --- parameters of the selected device (banks) ----------------------------------------
        add("/live/ext/device/start_listen/bank", self.listen_bank)
        add("/live/ext/device/param/nudge", self.param_nudge)
        add("/live/ext/device/param/set", self.param_set)
        add("/live/ext/device/param/reset", self.param_reset)

        # --- browser: load by path, Hot-Swap, listing -----------------------------------------
        add("/live/ext/browser/load", self.browser_load)
        add("/live/ext/browser/start_listen/hotswap", lambda p: self.listen_hotswap())
        add("/live/ext/browser/stop_listen/hotswap", lambda p: self.subs.clear("hotswap"))
        add("/live/ext/browser/toggle_hotswap", self.toggle_hotswap)
        add("/live/ext/browser/hotswap_step", self.hotswap_step)
        add("/live/ext/browser/list", self.browser_list)

        # --- loudness add-on (optional device on the Main track) ------------------------------
        add("/live/ext/loudness/start_listen", lambda p: self.listen_loudness())
        add("/live/ext/loudness/stop_listen", lambda p: self.subs.clear_prefix("loud"))

    def pump_osc(self):
        """Opening another Set starts a new copy of this script and closes this one's socket: stop then."""
        if self.osc_server._socket.fileno() == -1:
            self.alive = False
            if self.pump:
                self.pump.stop()
                self.pump = None
            return
        self.osc_server.process()

    def clear_api(self):
        self.alive = False
        if self.pump:
            self.pump.stop()
            self.pump = None
        if self.subs:
            self.subs.clear_all()
        if self.structure:
            self.structure.clear_all()
        self.track_listens = {}
        super().clear_api()

    # -----------------------------------------------------------------------------------------
    # Client lease: a client that pings (the Live Deck plugin) owns the listeners; when it stops pinging for
    # LEASE_SECONDS (quit, crashed, killed), every listener is dropped so Live stops pushing to nobody.
    # -----------------------------------------------------------------------------------------
    def ping(self, p):
        self.last_ping = time.time()
        return ("ok", EXT_VERSION, SESSION)

    def dev_run(self, p):
        """Run dev/run.py inside Live and write what it prints to dev/out.txt (tools/dev.py run)."""
        out = []
        env = {"song": self.song, "app": self.app, "Live": Live, "h": self,
               "print": lambda *a: out.append(" ".join(str(x) for x in a))}
        try:
            with open(os.path.join(DEV_DIR, "run.py")) as f:
                code = f.read()
            try:
                value = eval(compile(code, "run", "eval"), env)
                out.append(repr(value))
            except SyntaxError:
                exec(compile(code, "run", "exec"), env)
        except Exception:
            out.append(traceback.format_exc())
        tmp = os.path.join(DEV_DIR, "out.tmp")
        with open(tmp, "w") as f:
            f.write("\n".join(out) + "\n")
        os.replace(tmp, os.path.join(DEV_DIR, "out.txt"))

    def schedule_lease_check(self):
        try:
            self.manager.schedule_message(20, self.lease_check)       # every ~2 s (ticks are 100 ms)
        except Exception:
            pass

    def lease_check(self):
        if not self.alive:
            return
        if self.last_ping is not None and time.time() - self.last_ping > self.LEASE_SECONDS:
            self.logger.warning("ext: client stopped pinging; dropping all listeners")
            self.drop_all_listeners()
            self.last_ping = None
        self.schedule_lease_check()

    def drop_all_listeners(self):
        self.subs.clear_all()
        self.track_listens = {}
        for h in getattr(self.manager, "handlers", []):
            if h is not self:
                try:
                    h._clear_listeners()
                except Exception as e:
                    self.logger.info("ext: clearing %s listeners failed (%s)" % (type(h).__name__, e))

    def relisten(self, group):
        if group in self.track_listens:
            self.track_listen(*self.track_listens[group])

    # -----------------------------------------------------------------------------------------
    # Tracks inserted, deleted or moved: references are indexes, listeners are bound to track objects, so
    # re-bind every track listener to whatever track now has its index, and re-send the selected track.
    # -----------------------------------------------------------------------------------------
    def tracks_moved(self):
        for group, (prop, params) in list(self.track_listens.items()):
            try:
                self.track_listen(prop, params)
            except Exception:
                self.subs.clear(group)                 # index no longer exists
                del self.track_listens[group]
        if self.subs.has("seltrack"):
            self.push_selected_track()

    # -----------------------------------------------------------------------------------------
    # Track list
    # -----------------------------------------------------------------------------------------
    def push_tracks(self):
        tracks, returns = list(self.song.tracks), list(self.song.return_tracks)
        out = [len(tracks), len(returns)]
        for t in tracks:
            out += [t.name, self.type_of(t)]
        out += [t.name for t in returns]
        out += [self.safe(lambda: t.color, -1) for t in tracks + returns + [self.song.master_track]]
        self.send("/song/get/tracks", out)

    def listen_tracks(self):
        self.subs.clear_prefix("tracks")

        def rebind():
            self.subs.clear("tracks:names")
            for t in list(self.song.tracks) + list(self.song.return_tracks):
                self.subs.add("tracks:names", t, "name", self.push_tracks)
                self.subs.add("tracks:names", t, "color", self.push_tracks)
            self.push_tracks()
        self.subs.add("tracks", self.song, "tracks", rebind)
        self.subs.add("tracks", self.song, "return_tracks", rebind)
        rebind()

    # -----------------------------------------------------------------------------------------
    # Playhead and start marker. Live's Space key starts at its insert marker; the API has that as play_selection()
    # but can't read the marker. (song.start_time and start_playing() are the loop's start, also with Loop off.)
    # Measured in 12.4: stopped, setting the position takes the marker along, also to the position it already has;
    # playing and stopping leave the marker where playback began. So we know the marker by following the position
    # while stopped. While playing, moving the position leaves the marker alone.
    # The start point ("at") is ours: the playhead moves without it, and Play on the deck goes back to it. Live can't do
    # that while stopped, so its own marker ("live", where Space starts) goes with the playhead. A click in Live moves both.
    # -----------------------------------------------------------------------------------------
    SETTLE = 0.3                                         # positions arriving this soon after a stop are the stop's own

    def follow_start(self):
        s, m = self.song, self.marker
        m.update(at=float(s.current_song_time), live=float(s.current_song_time), playing=bool(s.is_playing), later=None)

        def moved():
            if not self.song.is_playing and not m["playing"] and time.time() - m["stopped"] > self.SETTLE:
                at, arr = self.song.current_song_time, self.arr
                m["live"] = at
                if not (arr["probing"] or (time.time() - arr["set"] < 0.5 and abs(at - arr["at"]) < 1e-3)):
                    self.start_is(at)                    # moved in Live, not by our dial

        def played():
            was, m["playing"] = m["playing"], bool(self.song.is_playing)
            if was and not m["playing"]:
                m["stopped"] = time.time()
                if m["later"] is not None:               # not from inside Live's own notification
                    self.manager.schedule_message(1, self.apply_later)
        self.structure.add("structure", s, "is_playing", played)
        self.structure.add("structure", s, "current_song_time", moved)

    def apply_later(self):
        at, self.marker["later"] = self.marker["later"], None
        if at is not None and self.alive and not self.song.is_playing:
            self.move_playhead(at)
            self.start_is(at)

    def start_is(self, at):
        if abs(at - self.marker["at"]) > 1e-6:
            self.marker["at"] = float(at)
            if self.subs.has("timeline"):
                self.push_timeline()

    def start_here(self):
        """The start point to the playhead. While playing, Live's own marker follows at the stop."""
        at = self.where()
        if self.song.is_playing:
            self.marker["later"] = at
        else:
            self.move_playhead(at)
        self.start_is(at)

    def play(self):
        """From the start point, wherever the playhead is. Without anything to start from in the Arrangement: Live's plain Play."""
        m, asked = self.marker, time.time()
        if not self.song.is_playing and abs(m["live"] - m["at"]) > 1e-6:
            self.move_playhead(m["at"])                  # play_selection in the same call starts from there
        self.song.play_selection()

        def check():
            if self.alive and not self.song.is_playing and not m["playing"] and m["stopped"] < asked:
                self.song.start_playing()                # never started; not: started and stopped again at once
        self.manager.schedule_message(3, check)

    def push_timeline(self):
        """start point, end of the Set's content, then name and time of every locator, in order."""
        cues = sorted(((c.time, c.name) for c in self.song.cue_points))
        out = [self.marker["at"], float(self.song.last_event_time)]
        for t, name in cues:
            out += [name, float(t)]
        self.send("/song/get/timeline", out)

    def listen_timeline(self):
        self.subs.clear_prefix("timeline")

        def rebind():
            self.subs.clear("timeline:cues")
            for c in self.song.cue_points:
                self.subs.add("timeline:cues", c, "name", self.push_timeline)
                self.subs.add("timeline:cues", c, "time", self.push_timeline)
            self.push_timeline()
        self.subs.add("timeline", self.song, "cue_points", rebind)
        rebind()

    def where(self, back=0.0):
        """Where to step from: the playhead. Playback runs on between two turns, so going back while playing starts
        `back` beats earlier, or it would keep landing on the line just passed. Live only applies a new position after
        the call returns, so while we are moving it, our own last target counts: otherwise fast turns start from the
        old place again."""
        s, arr = self.song, self.arr
        if arr["probing"] or time.time() - arr["set"] < 0.15:
            return arr["at"]
        return s.current_song_time - (back if s.is_playing else 0.0)

    def move_playhead(self, beats):
        """Stopped or playing (playback jumps there). The start point stays."""
        s = self.song
        beats = float(U.clamp(beats, 0.0, s.song_length))
        self.arr.update(at=beats, set=time.time())
        if not s.is_playing:
            self.marker["live"] = beats
        s.current_song_time = beats

    # What Live's API can do in the Arrangement (measured in 12.4): CuePoint.jump scrolls to the locator at the same
    # zoom and takes the insert marker along. Nothing else scrolls: scroll_view moves the position by one line of the
    # visible grid, and zooming is anchored on the insert marker, which we can't place. So markers scroll; steps
    # between them leave the view alone.
    BURST = 4.0                                          # after a pause this long the user may have zoomed

    def read_grid(self, tries=5):
        s, arr = self.song, self.arr
        if s.is_playing or not self.alive:
            self.take_pending()
            return
        at = arr["at"]
        s.current_song_time = at
        left = at > s.song_length / 2                    # near the end there is no grid line to the right
        self.app.view.scroll_view(NAV.left if left else NAV.right, "Arranger", False)

        def read():
            grid = abs(s.current_song_time - at)
            clean = arr["at"] == at and grid > 0         # not turned meanwhile
            if s.is_playing or not self.alive:
                self.take_pending()
                return
            s.current_song_time = arr["at"]
            arr["set"] = time.time()
            if clean:
                arr["grid"] = grid
            if clean or tries <= 0:
                self.take_pending()
            else:
                self.manager.schedule_message(1, lambda: self.read_grid(tries - 1))
        self.manager.schedule_message(1, read)

    def grid_step(self, n):
        """Steps of the grid the Arrangement shows, so zooming in makes them finer. The first step after a pause
        reads that grid (read_grid); steps turned meanwhile wait for it."""
        s, arr, now = self.song, self.arr, time.time()
        shown = self.app.view.is_view_visible("Arranger", False)
        if not s.is_playing and shown and (arr["probing"] or arr["grid"] is None or now - arr["moved"] > self.BURST):
            arr["pending"] += n
            if not arr["probing"]:
                arr.update(at=self.where(), probing=True)
                self.read_grid()
            return
        arr["moved"] = now
        grid = arr["grid"] or 4.0 / s.signature_denominator
        self.move_playhead(U.step_grid(self.where(grid / 2 if n < 0 else 0.0), grid, n))

    def take_pending(self):
        n = self.arr["pending"]
        self.arr.update(pending=0, probing=False, moved=time.time())
        if n and self.alive:
            s = self.song
            at = U.step_grid(self.arr["at"], self.arr["grid"] or 4.0 / s.signature_denominator, n)
            self.move_playhead(at)

    @contextlib.contextmanager
    def undo_step(self):
        """For edits that add, remove or move things. Live 12.4.17 doesn't record most of these for Undo when a script
        makes them on its own; undoing past a device deleted that way crashed Live ("Unknown receiver")."""
        self.song.begin_undo_step()
        try:
            yield
        finally:
            self.song.end_undo_step()

    # Live's set_or_delete_cue deletes a locator that is exactly at the position; otherwise it adds one on the nearest
    # line of the visible grid, or deletes the locator already on that line. Zooming in for the length of the call
    # makes that grid fine enough to hit the position; the zoom only shows once we return, so nothing moves on screen.
    MARKER_ZOOM, FINE = 8, 1 / 64

    def toggle_marker(self):
        """Stopped on a locator: delete it. Stopped anywhere else: a new one right there. While playing this only
        adds, on the visible grid, and does nothing next to an existing locator."""
        s = self.song
        away = lambda c: abs(c.time - s.current_song_time)
        near = min(s.cue_points, key=away, default=None)
        if s.is_playing:
            bar = 4.0 * s.signature_numerator / s.signature_denominator
            if near is None or away(near) > max(bar, self.arr["grid"] or 0.0):
                with self.undo_step():
                    s.set_or_delete_cue()
        elif near is not None and away(near) < 1e-3:
            if s.current_song_time != near.time:
                s.current_song_time = near.time
            with self.undo_step():
                s.set_or_delete_cue()
        else:
            view = self.app.view
            n = 0 if (self.arr["grid"] or 1.0) <= self.FINE else self.MARKER_ZOOM
            for _ in range(n):
                view.zoom_view(NAV.right, "Arranger", False)
            try:
                with self.undo_step():
                    s.set_or_delete_cue()
            finally:
                for _ in range(n):
                    view.zoom_view(NAV.left, "Arranger", False)

    def cue_at(self, t):
        return next((c for c in self.song.cue_points if abs(c.time - t) < 1e-3), None)

    def rename_marker(self, t, name):
        cue = self.cue_at(t)
        if cue and name:
            cue.name = name

    def delete_marker(self, t):
        """Only the one the playhead is stopped on: Live deletes at the position."""
        if self.cue_at(t) and not self.song.is_playing and abs(self.song.current_song_time - t) < 1e-3:
            self.toggle_marker()

    def start_point_step(self, p):
        """Moves the playhead; not while recording. params: 'grid' | 'bar' | 'beat' | 'marker', steps. Grid: see grid_step. Bars and beats land on the grid;
        markers are the locators plus the start of the song and both ends of the loop."""
        kind, n, s = str(p[0]), int(p[1]), self.song
        beat = 4.0 / s.signature_denominator
        if s.is_playing and s.record_mode:
            return
        if kind == "grid":
            self.grid_step(n)
        elif kind == "marker":
            stops = [0.0, s.loop_start, s.loop_start + s.loop_length] + [c.time for c in s.cue_points]
            at = U.step_stops(self.where(beat if n < 0 else 0.0), stops, n)
            self.move_playhead(at)
            cue = self.cue_at(at)
            if cue and not s.is_playing:              # playing, Live would wait for the next bar
                cue.jump()
        else:
            step = beat * (s.signature_numerator if kind == "bar" else 1)
            self.move_playhead(U.step_grid(self.where(step / 2 if n < 0 else 0.0), step, n))

    # -----------------------------------------------------------------------------------------
    # Selected track
    # -----------------------------------------------------------------------------------------
    def track_info(self, ref):
        t = self.track(ref)
        return (U.make_ref(*U.parse_ref(ref)), t.name, self.type_of(t), self.safe(lambda: t.color, 0),
                int(bool(self.safe(lambda: t.can_be_armed, False))), len(self.song.return_tracks))

    def push_selected_track(self):
        t = self.selected_track()
        if t is None:
            return
        ref = self.ref_of(t)
        if not ref:                                   # mid-insert: not in song.tracks yet; try again next tick
            try:
                self.manager.schedule_message(1, self.push_selected_track)
            except Exception:
                pass
            return
        self.send("/view/get/selected_track", self.track_info(ref))

    def listen_selected_track(self):
        self.subs.clear_prefix("seltrack")

        def changed():
            self.subs.clear("seltrack:t")
            t = self.selected_track()
            if t is not None:
                self.subs.add("seltrack:t", t, "name", self.push_selected_track)
            self.push_selected_track()
        self.subs.add("seltrack", self.song.view, "selected_track", changed)
        changed()

    def set_selected_track(self, p):
        self.select(self.track(p[0]))

    def select(self, track):
        """Live refuses a track inside a collapsed group ("The given Track is invisible"): open its groups first, and
        collapse the ones we opened again once the selection is outside them."""
        inside, group = [], getattr(track, "group_track", None)
        while group:
            inside.append(group)
            group = getattr(group, "group_track", None)
        for group in reversed(inside):                       # outermost first
            if group.fold_state:
                group.fold_state = 0
                self.opened.append(group)
        self.song.view.selected_track = track
        leave = [g for g in self.opened if g not in inside]
        self.opened = [g for g in self.opened if g in inside]
        for group in reversed(leave):
            try:
                group.fold_state = 1
            except Exception:                                # deleted meanwhile
                pass

    def select_track_delta(self, p):
        delta = int(p[0])
        include_returns = bool(int(p[1])) if len(p) > 1 else True
        cur = self.ref_of(self.selected_track())
        ref = U.step_ref(cur, delta, len(self.song.tracks), len(self.song.return_tracks), include_returns)
        if ref:
            self.select(self.track(ref))

    def view_toggle(self, p):
        """(name) shows/hides a view; (name, other) switches between two views."""
        v = self.app.view
        name = str(p[0])
        if len(p) > 1:
            v.show_view(str(p[1]) if v.is_view_visible(name) else name)
        elif v.is_view_visible(name):
            v.hide_view(name)
        else:
            v.show_view(name)

    def flag_value(self, prop):
        getter, attr = SONG_FLAGS[prop]
        return int(bool(getattr(getter(self), attr)))

    def flag_set(self, prop, p):
        getter, attr = SONG_FLAGS[prop]
        setattr(getter(self), attr, bool(int(p[0])))

    def flag_listen(self, prop):
        group = "flag:" + prop
        self.subs.clear(group)
        getter, attr = SONG_FLAGS[prop]
        push = lambda: self.send("/song/get/%s" % prop, [self.flag_value(prop)])
        self.subs.add(group, getter(self), attr, push)
        push()

    def nav(self, kind, p):
        """zoom/scroll: params (axis 'h'|'v', ticks, [modifier 0|1]). Vertical zoom sets the height of the selected
        track, with the modifier of all tracks.
        Zoom always names the Arrangement: with "" Live uses the focused view, and zooming Session (or a detail
        view) only moves the selection. Scroll acts on the focused view."""
        axis, ticks = str(p[0]), int(p[1])
        modifier = bool(int(p[2])) if len(p) > 2 else False
        if axis == "h":
            direction = NAV.right if ticks > 0 else NAV.left
        else:
            direction = NAV.down if ticks > 0 else NAV.up
        if kind == "zoom" and axis == "h":
            self.arr["grid"] = None                                 # grid_step reads it again
        fn, view = (self.app.view.zoom_view, "Arranger") if kind == "zoom" else (self.app.view.scroll_view, "")
        for _ in range(min(abs(ticks), 20)):
            fn(direction, view, modifier)

    # -----------------------------------------------------------------------------------------
    # Tracks by reference
    # -----------------------------------------------------------------------------------------
    PARAMS = ("volume", "panning", "cue_volume", "send")

    def param_of(self, track, prop, p):
        md = track.mixer_device
        if prop == "send":
            return md.sends[int(p[1])]
        return getattr(md, prop)

    def track_group(self, prop, p):
        extra = (":%d" % int(p[1])) if prop == "send" else ""
        return "track:%s:%s%s" % (U.make_ref(*U.parse_ref(p[0])), prop, extra)

    def track_value(self, prop, p):
        """(ref, [send index], value...) for a push or a get reply."""
        ref = U.make_ref(*U.parse_ref(p[0]))
        t = self.track(ref)
        head = (ref, int(p[1])) if prop == "send" else (ref,)
        if prop in self.PARAMS:
            par = self.param_of(t, prop, p)
            return head + (float(par.value), float(par.min), float(par.max), par.str_for_value(par.value))
        if prop == "meters":                          # left, right, 1; or the MIDI level twice, 0
            if self.safe(lambda: t.has_audio_output, True):
                return head + (self.safe(lambda: t.output_meter_left, 0.0), self.safe(lambda: t.output_meter_right, 0.0), 1)
            level = self.safe(lambda: t.output_meter_level, 0.0)
            return head + (level, level, 0)
        v = self.safe(lambda: getattr(t, prop))
        if isinstance(v, bool):
            v = int(v)
        return head + (v,)

    def track_get(self, prop, p):
        return self.track_value(prop, p)

    def track_set(self, prop, p):
        t = self.track(p[0])
        if prop in self.PARAMS:
            par = self.param_of(t, prop, p)
            v = float(p[2] if prop == "send" else p[1])
            par.value = U.clamp(v, par.min, par.max)
            return
        v = p[1]
        if prop in ("mute", "solo", "arm"):
            v = bool(int(v))
        elif prop in ("current_monitoring_state", "color"):
            v = int(v)
        setattr(t, prop, v)

    def track_set_color(self, p):
        """params: ref, Live colour index. Colours the track and its Session and Arrangement clips."""
        t, idx = self.track(p[0]), int(p[1])
        t.color_index = idx
        for slot in self.safe(lambda: list(t.clip_slots), []):
            if slot.has_clip:
                slot.clip.color_index = idx
        for clip in self.safe(lambda: list(t.arrangement_clips), []):
            self.safe(lambda: setattr(clip, "color_index", idx))

    def track_duplicate(self, p):
        kind, i = U.parse_ref(p[0])
        if kind == "track":
            self.song.duplicate_track(i)

    def create_track(self, p):
        """params: 'midi' | 'audio' | 'return'. New tracks go after the selected track and get selected."""
        kind = str(p[0])
        if kind == "return":
            with self.undo_step():
                self.song.create_return_track()
            return
        sel = U.parse_ref(self.ref_of(self.selected_track()) or "t:-1")
        at = sel[1] + 1 if sel[0] == "track" else -1
        fn = self.song.create_midi_track if kind == "midi" else self.song.create_audio_track
        with self.undo_step():
            fn(at)
        self.select(self.song.tracks[at if at >= 0 else len(self.song.tracks) - 1])
        self.push_selected_track()          # Live may have notified mid-insert; send the settled selection

    def track_nudge(self, prop, p):
        """params: ref, [send index], delta (fraction of the full range, e.g. 0.01)."""
        t = self.track(p[0])
        par = self.param_of(t, prop, p)
        delta = float(p[2] if prop == "send" else p[1])
        par.value = U.nudge(par.value, par.min, par.max, delta)

    def track_unlisten(self, prop, p):
        group = self.track_group(prop, p)
        self.subs.clear(group)
        self.track_listens.pop(group, None)

    def track_toggle(self, prop, p):
        """Flip mute/solo/arm from Live's own current value (the client's copy may be stale)."""
        t = self.track(p[0])
        setattr(t, prop, not bool(getattr(t, prop)))

    def track_cycle_monitoring(self, p):
        """In -> Auto -> Off -> In (0, 1, 2)."""
        t = self.track(p[0])
        t.current_monitoring_state = (int(t.current_monitoring_state) + 1) % 3

    def track_listen(self, prop, p):
        group = self.track_group(prop, p)
        self.subs.clear(group)
        params = tuple(p)
        self.track_listens[group] = (prop, params)
        t = self.track(p[0])
        address = "/track/get/%s" % prop

        def push():
            try:
                self.send(address, self.track_value(prop, params))
            except Exception as e:
                self.logger.info("ext: push %s failed (%s)" % (prop, e))
        if prop in self.PARAMS:
            self.subs.add(group, self.param_of(t, prop, params), "value", push)
        elif prop == "meters":
            if self.safe(lambda: t.has_audio_output, True):
                self.subs.add(group, t, "output_meter_left", push)
                self.subs.add(group, t, "output_meter_right", push)
            else:
                self.subs.add(group, t, "output_meter_level", push)
            # an instrument added to or removed from a MIDI track changes which meter it has
            self.subs.add(group, t, "has_audio_output", lambda: self.manager.schedule_message(1, lambda: self.relisten(group)))
        else:
            self.subs.add(group, t, prop, push)
        push()

    # -----------------------------------------------------------------------------------------
    # Devices
    # -----------------------------------------------------------------------------------------
    def push_device_state(self):
        """/live/ext/device/get/state: track_ref, selected index (-1 = none), count, then per
        device: class_display_name, name, can_have_chains, is_active; then for the selected
        device: is_plugin, visible_macro_count, is_showing_chains, hotswap active; then every device's
        plug-in format ("VST", "AU"; "" for Live's own); then whether the selected plug-in's window is open."""
        t = self.selected_track()
        if t is None:
            return
        devs = list(t.devices)
        sel = self.selected_device()
        idx = self.device_index(t, sel) if sel is not None else -1
        out = [self.ref_of(t), idx, len(devs)]
        for d in devs:
            out += [self.safe(lambda: d.class_display_name, d.class_name), d.name,
                    int(bool(self.safe(lambda: d.can_have_chains, False))), int(bool(self.safe(lambda: d.is_active, True)))]
        if sel is not None:
            out += [int("Plugin" in sel.class_name),
                    int(self.safe(lambda: sel.visible_macro_count, 0) or 0),
                    int(bool(self.safe(lambda: sel.view.is_showing_chain_devices, False))),
                    int(self.browser.hotswap_target is not None)]
        else:
            out += [0, 0, 0, int(self.browser.hotswap_target is not None)]
        self.send("/device/get/state", out + [self.plugin_format(d) for d in devs]
                  + [int(bool(self.safe(lambda: sel.is_editor_open, False)))])

    @staticmethod
    def plugin_format(device):
        return "" if "Plugin" not in device.class_name else "AU" if device.class_name.startswith("Au") else "VST"

    def listen_device_state(self):
        self.subs.clear_prefix("dev")

        def device_changed():
            self.subs.clear("dev:sel")
            d = self.selected_device()
            if d is not None:
                self.subs.add("dev:sel", d, "name", self.push_device_state)
                if hasattr(d, "is_editor_open"):
                    self.subs.add("dev:sel", d, "is_editor_open", self.push_device_state)
                if self.safe(lambda: d.can_have_chains, False):
                    self.subs.add("dev:sel", d.view, "is_showing_chain_devices", self.push_device_state)
                    self.subs.add("dev:sel", d, "visible_macro_count", self.push_device_state)
            self.bank_index = 0
            self.push_device_state()
            self.push_bank()

        def devices_changed():
            self.subs.clear("dev:list")
            t = self.selected_track()
            if t is None:
                return
            for d in t.devices:
                self.subs.add("dev:list", d, "name", self.push_device_state)
                self.subs.add("dev:list", d, "is_active", self.push_device_state)
            self.push_device_state()

        def track_changed():
            self.subs.clear("dev:track")
            t = self.selected_track()
            if t is not None:
                self.subs.add("dev:track", t, "devices", devices_changed)
                self.subs.add("dev:track", t.view, "selected_device", device_changed)
            devices_changed()
            device_changed()

        self.subs.add("dev", self.song.view, "selected_track", track_changed)
        track_changed()

    def device_select(self, p):
        t = self.selected_track()
        d = t.devices[int(p[0])]
        self.song.view.select_device(d)
        self.app.view.show_view("Detail/DeviceChain")

    def device_select_delta(self, p):
        t = self.selected_track()
        devs = list(t.devices)
        if not devs:
            return
        cur = self.device_index(t, self.selected_device())
        nxt = U.clamp(cur + int(p[0]), 0, len(devs) - 1)
        self.song.view.select_device(devs[nxt])

    def device_toggle_active(self, p):
        d = self.selected_device()
        if d is not None and d.parameters:
            on = d.parameters[0]          # "Device On"
            on.value = on.min if on.value > on.min else on.max

    def device_move(self, p):
        """Move the selected device left (-1) or right (+1) in its chain."""
        t, d = self.selected_track(), self.selected_device()
        if d is None:
            return
        delta = int(p[0])
        devs = list(t.devices)
        idx = self.device_index(t, d)
        target = U.move_position(idx, delta, len(devs))
        if target == idx:
            return
        with self.undo_step():
            self.song.move_device(d, t, target)
            if delta > 0 and self.device_index(t, d) == idx and target + 1 <= len(devs):
                self.song.move_device(d, t, target + 1)      # position counted before removal
        self.song.view.select_device(d)

    def device_toggle_editor(self, p):
        """Open or close the selected plug-in's window."""
        d = self.selected_device()
        if d is not None and hasattr(d, "is_editor_open"):
            d.is_editor_open = not d.is_editor_open

    RACKS = {Live.Device.DeviceType.audio_effect: "Audio Effect Rack", Live.Device.DeviceType.midi_effect: "MIDI Effect Rack"}

    def device_wrap(self, p):
        """Put the selected device in a new Rack, as one undo step. Answers "wrapped", or "shortcut" when only Live's own
        Group will do; the device chain has the focus then. That is so for instruments: a track can't hold the empty
        Instrument Rack next to the instrument, and going through another track would lose the device's automation. Also
        for Live before 12.3, which can't insert devices."""
        t, d = self.selected_track(), self.selected_device()
        i = self.device_index(t, d) if d is not None else -1
        if i < 0:
            return ("none",)
        rack = self.RACKS.get(d.type)
        if rack is None or not hasattr(t, "insert_device"):
            self.song.view.select_device(d)
            self.app.view.show_view("Detail/DeviceChain")
            self.app.view.focus_view("Detail/DeviceChain")
            return ("shortcut",)
        with self.undo_step():
            r = t.insert_device(rack, i)
            try:
                r.insert_chain()
                self.song.move_device(d, r.chains[0], 0)
            except Exception:
                t.delete_device(i)              # no empty Rack left behind
                raise
        self.song.view.select_device(r)
        return ("wrapped",)

    def device_toggle_chains(self, p):
        d = self.selected_device()
        if d is not None and self.safe(lambda: d.can_have_chains, False):
            d.view.is_showing_chain_devices = not d.view.is_showing_chain_devices

    def device_collapse(self, p):
        d = self.selected_device()
        if d is not None:
            d.view.is_collapsed = not d.view.is_collapsed

    def device_delete(self, p):
        """Only a device on the track itself: the deck doesn't name one inside a rack, so it mustn't delete it."""
        t, d = self.selected_track(), self.selected_device()
        i = self.device_index(t, d) if d is not None else -1
        if i >= 0:
            with self.undo_step():
                t.delete_device(i)

    # -----------------------------------------------------------------------------------------
    # Parameter banks
    # -----------------------------------------------------------------------------------------
    def banks_of(self, device):
        """[(name, [parameter indices])], from Live's own bank definitions when available."""
        params = list(device.parameters)
        try:
            from _Generic.Devices import parameter_banks, parameter_bank_names
            names = list(parameter_bank_names(device))
            banks = parameter_banks(device)
            out = []
            for name, bank in zip(names, banks):
                idx = []
                for par in bank:
                    if par is None:
                        continue
                    for i, q in enumerate(params):
                        if q == par:
                            idx.append(i)
                            break
                out.append((str(name), idx))
            if out and any(b[1] for b in out):
                return out
        except Exception as e:
            self.logger.info("ext: bank definitions unavailable (%s)" % e)
        return U.fallback_banks(len(params))

    def push_bank(self):
        """/live/ext/device/get/bank: bank index, bank count, then bank names, then per parameter:
        index, name, value, min, max, is_quantized, display string."""
        self.subs.clear("bank")
        d = self.selected_device()
        if d is None:
            self.send("/device/get/bank", [0, 0])
            return
        banks = self.banks_of(d)
        b = U.clamp(self.bank_index, 0, len(banks) - 1)
        self.bank_index = b
        params = list(d.parameters)
        out = [b, len(banks)] + [name for name, _ in banks]
        for i in banks[b][1]:
            par = params[i]
            out += [i, par.name, float(par.value), float(par.min), float(par.max), int(par.is_quantized),
                    par.str_for_value(par.value)]
            self.subs.add("bank", par, "value", (lambda i, par: lambda: self.send(
                "/device/get/param", [i, float(par.value), par.str_for_value(par.value)]))(i, par))
        self.send("/device/get/bank", out)

    def listen_bank(self, p):
        self.bank_index = int(p[0]) if p else 0
        self.push_bank()

    def param(self, p):
        d = self.selected_device()
        return d.parameters[int(p[0])] if d is not None else None

    def param_nudge(self, p):
        par = self.param(p)
        if par is not None:
            par.value = U.nudge(par.value, par.min, par.max, float(p[1]), bool(par.is_quantized))

    def param_set(self, p):
        par = self.param(p)
        if par is not None:
            par.value = U.clamp(float(p[1]), par.min, par.max)

    def param_reset(self, p):
        par = self.param(p)
        if par is not None and not par.is_quantized:
            par.value = par.default_value

    # -----------------------------------------------------------------------------------------
    # Loudness add-on: any device on the Main track whose parameters are named like U.LOUDNESS_PARAMS
    # (the "Live Deck Loudness" Max for Live device, see live/loudness/README.md)
    # -----------------------------------------------------------------------------------------
    def loudness_params(self):
        for d in self.song.master_track.devices:
            found = U.find_loudness_params([p.name for p in d.parameters])
            if found:
                return d, {k: d.parameters[i] for k, i in found.items()}
        return None, {}

    def push_loudness(self):
        """/live/ext/loudness/get: present (0/1), device name, then momentary, short-term, integrated (LUFS;
        None when the device doesn't publish that one)."""
        d, params = self.loudness_params()
        vals = [float(params[k].value) if k in params else None for k in ("momentary", "short", "integrated")]
        self.send("/loudness/get", [int(d is not None), d.name if d is not None else ""] + vals)

    def listen_loudness(self):
        self.subs.clear_prefix("loud")

        def rebind():
            self.subs.clear("loud:params")
            d, params = self.loudness_params()
            for par in params.values():
                self.subs.add("loud:params", par, "value", self.push_loudness)
            self.push_loudness()
        self.subs.add("loud", self.song.master_track, "devices", rebind)
        rebind()

    # -----------------------------------------------------------------------------------------
    # Browser
    # -----------------------------------------------------------------------------------------
    def browser_root(self, name):
        attr = U.root_attr(name)
        return getattr(self.browser, attr) if attr else None

    def browser_load(self, p):
        """params: a path ('Audio Effects/EQ Eight', 'Plugins/VST3/Vendor/Name') or its parts."""
        parts = U.split_path(list(p))
        if not parts:
            return (0, "empty path")
        root = self.browser_root(parts[0])
        if root is None:
            return (0, "unknown root: %s" % parts[0])
        item = U.walk(root, parts[1:])
        if item is None or not item.is_loadable:
            return (0, "not found: %s" % "/".join(parts))
        self.browser.load_item(item)
        return (1, item.name)

    def browser_list(self, p):
        """Every loadable item under a place ("Plugins", "Instruments/Instrument Rack"), params: place, [max depth].
        Streams /live/ext/browser/items (place, path, source, path, source, ...), many to a message so that thousands
        arrive whole, then /live/ext/browser/list_done (place, count). source: "Built-in", or the pack it came with."""
        place = str(p[0])
        depth = int(p[1]) if len(p) > 1 else 4
        parts = U.split_path(place)
        root = self.browser_root(parts[0]) if parts else None
        root = U.walk(root, parts[1:]) if root is not None else None
        if root is None:
            self.send("/browser/list_done", [place, 0])
            return
        batch, count = [], 0

        def rec(item, path, d):
            nonlocal batch, count
            for c in item.children:
                cpath = path + "/" + c.name
                if c.is_loadable:
                    batch += [cpath, str(c.source)]
                    count += 1
                    if len(batch) >= 40:
                        self.send("/browser/items", [place] + batch)
                        batch = []
                if d < depth and (c.is_folder or not c.is_loadable):
                    rec(c, cpath, d + 1)
        rec(root, place, 1)
        if batch:
            self.send("/browser/items", [place] + batch)
        self.send("/browser/list_done", [place, count])

    # --- Hot-Swap -----------------------------------------------------------------------------
    def push_hotswap(self):
        target = self.browser.hotswap_target
        self.send("/browser/get/hotswap", [int(target is not None), target.name if target is not None else ""])
        self.push_device_state()

    def listen_hotswap(self):
        self.subs.clear("hotswap")
        self.subs.add("hotswap", self.browser, "hotswap_target", self.push_hotswap)
        self.push_hotswap()

    def toggle_hotswap(self, p):
        if self.browser.hotswap_target is not None:
            self.browser.hotswap_target = None
            return
        d = self.selected_device()
        if d is not None:
            self.app.view.show_view("Browser")
            self.browser.hotswap_target = d

    def preset_items(self, device):
        """Presets for a device: the device's folder in Live's browser (or the plug-in's folder)."""
        roots = {Live.Device.DeviceType.instrument: ["instruments", "drums"],
                 Live.Device.DeviceType.audio_effect: ["audio_effects"],
                 Live.Device.DeviceType.midi_effect: ["midi_effects"]}.get(device.type, [])
        names = [self.safe(lambda: device.class_display_name, device.class_name), device.class_name]
        for attr in roots + ["plugins"]:
            root = getattr(self.browser, attr)
            for name in names:
                if attr == "plugins":
                    hits = U.flatten(root, max_depth=3, limit=5000,
                                     is_loadable=lambda i: i.is_device and U.norm(i.name) == U.norm(name))
                    if hits:
                        return U.flatten(hits[0], max_depth=3)
                    continue
                folder = U.match_child(root.children, name)
                if folder is not None:
                    return U.flatten(folder, max_depth=3)
        return []

    def hotswap_step(self, p):
        """Load the next (+1) / previous (-1) preset into the Hot-Swap target."""
        target = self.browser.hotswap_target or self.selected_device()
        if target is None:
            return
        hs = self.hotswap
        if hs["device"] is None or not (hs["device"] == target):
            hs["device"] = target
            hs["items"] = self.preset_items(target)
            hs["index"] = next((i for i, it in enumerate(hs["items"])
                                if U.norm(U.EXT.sub("", it.name)) == U.norm(target.name)), -1)
        items = hs["items"]
        if not items:
            self.send("/browser/get/hotswap_item", [-1, 0, ""])
            return
        hs["index"] = U.clamp(hs["index"] + int(p[0]), 0, len(items) - 1)
        item = items[hs["index"]]
        if self.browser.hotswap_target is None:
            self.browser.hotswap_target = target
        self.browser.load_item(item)
        hs["device"] = self.browser.hotswap_target or self.selected_device()
        self.send("/browser/get/hotswap_item", [hs["index"], len(items), item.name])

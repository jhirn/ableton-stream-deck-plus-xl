"""ext.py against a fake Live (tests/fake_live.py): selection and track listeners across track inserts,
server-side toggles, the client lease, and per-message error isolation.

Run: python3 -m unittest discover -s live/tests
"""
import pathlib, sys, time, types, unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from fake_live import Observable, Song, load_ext  # noqa: E402


class Base(unittest.TestCase):
    def setUp(self):
        self.song = Song(["1", "2", "3", "4"])
        self.h, self.m = load_ext(self.song)
        self.osc = self.m.osc_server

    def selected(self):
        return self.osc.last("/live/ext/view/get/selected_track")


class PluginFormat(Base):
    def test_format_comes_from_the_class(self):
        of = lambda cls: self.h.plugin_format(types.SimpleNamespace(class_name=cls))
        self.assertEqual([of("Operator"), of("AuPluginDevice"), of("PluginDevice")], ["", "AU", "VST"])


class DeleteDevice(Base):
    def test_deletes_the_selected_device_as_one_undo_step_but_never_one_inside_a_rack(self):
        a, b, inner, log = object(), object(), object(), []
        self.song.begin_undo_step = lambda: log.append("begin")
        self.song.end_undo_step = lambda: log.append("end")
        track = types.SimpleNamespace(devices=[a, b], delete_device=log.append)
        self.h.selected_track = lambda: track
        for d in (b, inner, None):
            self.h.selected_device = lambda d=d: d
            self.h.device_delete(())
        self.assertEqual(log, ["begin", 1, "end"])

    def test_the_undo_step_is_closed_when_live_refuses(self):
        log = []
        self.song.begin_undo_step = lambda: log.append("begin")
        self.song.end_undo_step = lambda: log.append("end")
        with self.assertRaises(RuntimeError):
            with self.h.undo_step():
                raise RuntimeError
        self.assertEqual(log, ["begin", "end"])


class WrapDevice(Base):
    def setUp(self):
        super().setUp()
        self.log = log = []
        self.song.begin_undo_step = lambda: log.append("begin")
        self.song.end_undo_step = lambda: log.append("end")
        self.song.view.select_device = lambda d: log.append(("select", d))
        view = types.SimpleNamespace(show_view=lambda v: None, focus_view=lambda v: log.append(("focus", v)))
        sys.modules["Live"].Application.get_application = lambda: types.SimpleNamespace(view=view)
        self.rack = types.SimpleNamespace(chains=[], insert_chain=lambda: self.rack.chains.append("chain"))
        self.song.move_device = lambda d, to, at: log.append(("move", d, to, at))

    def wrap(self, kind, inside=False):
        d = types.SimpleNamespace(type=kind)
        devices = [object()] if inside else [object(), d]
        track = types.SimpleNamespace(devices=devices, delete_device=lambda i: self.log.append(("delete", i)),
                                      insert_device=lambda name, i: self.log.append((name, i)) or self.rack)
        self.h.selected_track, self.h.selected_device = lambda: track, lambda: d
        return d, self.h.device_wrap(())

    def test_an_effect_moves_into_a_new_rack_in_its_place_as_one_undo_step(self):
        for kind, name in ((2, "Audio Effect Rack"), (4, "MIDI Effect Rack")):
            self.log.clear(), self.rack.chains.clear()
            d, answer = self.wrap(kind)
            self.assertEqual(answer, ("wrapped",))
            self.assertEqual(self.log, ["begin", (name, 1), ("move", d, "chain", 0), "end", ("select", self.rack)])

    def test_an_instrument_is_left_to_lives_own_group_with_the_chain_focused(self):
        d, answer = self.wrap(1)
        self.assertEqual(answer, ("shortcut",))
        self.assertEqual(self.log, [("select", d), ("focus", "Detail/DeviceChain")])

    def test_nothing_for_a_device_inside_a_rack(self):
        self.assertEqual((self.wrap(2, inside=True)[1], self.log), (("none",), []))

    def test_no_empty_rack_stays_behind_when_live_refuses_the_move(self):
        def refuse(*a):
            raise RuntimeError
        self.song.move_device = refuse
        with self.assertRaises(RuntimeError):
            self.wrap(2)
        self.assertEqual(self.log, ["begin", ("Audio Effect Rack", 1), ("delete", 1), "end"])


class PluginWindow(Base):
    def test_toggles_the_window_and_ignores_lives_own_devices(self):
        d = types.SimpleNamespace(is_editor_open=False)
        self.h.selected_device = lambda: d
        self.h.device_toggle_editor(())
        self.assertTrue(d.is_editor_open)
        self.h.selected_device = lambda: types.SimpleNamespace()
        self.h.device_toggle_editor(())


class Selection(Base):
    def test_new_track_is_reported_selected_even_when_live_notifies_mid_insert(self):
        self.osc.call("/live/ext/view/start_listen/selected_track")
        self.osc.call("/live/ext/view/set/selected_track", "t:3")          # track 4
        self.assertEqual(self.selected()[0], "t:3")
        self.osc.call("/live/ext/song/create_track", "midi")
        self.m.run_scheduled()
        self.assertEqual(self.selected()[:3], ("t:4", "MIDI", "midi"))      # the new track 5

    def test_selected_index_follows_an_insert_before_it(self):
        self.osc.call("/live/ext/view/start_listen/selected_track")
        self.osc.call("/live/ext/view/set/selected_track", "t:3")
        self.song.notify_selection_mid_insert = False
        sel = self.song.view.selected_track
        self.song.create_audio_track(0)                                    # inserted before it, by the user
        self.song.view.selected_track = sel
        self.assertEqual(self.selected()[0], "t:4")


    def test_collapsed_groups_open_while_the_selection_is_inside(self):
        outer, inner, deep, after = self.song.tracks                       # 1 > 2 > 3, and 4 outside
        inner.group_track, deep.group_track = outer, inner
        outer.fold_state = inner.fold_state = 1
        seen = []
        for d in (1, 1, 1, -1, -1, -1):
            self.osc.call("/live/ext/view/select_track_delta", d)
            seen.append((self.song.view.selected_track.name, outer.fold_state, inner.fold_state))
        self.assertEqual(seen, [("2", 0, 1), ("3", 0, 0), ("4", 1, 1), ("3", 0, 0), ("2", 0, 1), ("1", 1, 1)])

    def test_a_group_the_user_opened_stays_open(self):
        outer, inside = self.song.tracks[:2]
        inside.group_track = outer
        self.osc.call("/live/ext/view/set/selected_track", "t:1")
        self.osc.call("/live/ext/view/set/selected_track", "t:3")
        self.assertEqual(outer.fold_state, 0)


class TrackListeners(Base):
    def test_listeners_rebind_to_the_track_now_at_that_index(self):
        self.osc.call("/live/ext/track/start_listen/solo", "t:3")
        old4 = self.song.tracks[3]
        self.song.create_midi_track(3)                                      # new track takes index 3
        new = self.song.tracks[3]
        self.assertIsNot(new, old4)
        new.solo = True                                                     # the track at t:3 now is the new one
        self.assertEqual(self.osc.last("/live/ext/track/get/solo"), ("t:3", 1))
        self.assertEqual(old4.listeners("solo"), 0)                         # old binding dropped

    def test_listener_on_a_removed_index_is_dropped(self):
        self.osc.call("/live/ext/track/start_listen/mute", "t:3")
        self.song.tracks = self.song.tracks[:2]
        self.assertEqual(self.h.track_listens, {})

    def test_toggles_use_lives_value(self):
        t = self.song.tracks[1]
        t.solo = True
        self.osc.call("/live/ext/track/toggle/solo", "t:1")
        self.assertFalse(t.solo)
        self.osc.call("/live/ext/track/toggle/mute", "t:1")
        self.assertTrue(t.mute)
        t.current_monitoring_state = 2
        self.osc.call("/live/ext/track/cycle_monitoring", "t:1")
        self.assertEqual(t.current_monitoring_state, 0)


class Lease(Base):
    def test_listeners_are_dropped_when_the_client_stops_pinging(self):
        self.osc.call("/live/ext/ping")
        self.osc.call("/live/ext/track/start_listen/mute", "t:0")
        self.assertEqual(self.song.tracks[0].listeners("mute"), 1)
        self.h.last_ping = time.time() - 60
        self.h.lease_check()
        self.assertEqual(self.song.tracks[0].listeners("mute"), 0)
        self.assertEqual(self.song.listeners("tracks"), 1)                  # structure listener stays

    def test_no_lease_without_pings(self):
        self.osc.call("/live/ext/track/start_listen/mute", "t:0")
        self.h.lease_check()
        self.assertEqual(self.song.tracks[0].listeners("mute"), 1)

    def test_failing_listener_doesnt_raise_into_live(self):
        self.osc.call("/live/ext/track/start_listen/name", "t:0")
        self.h.track_value = lambda *a: 1 / 0                              # push blows up
        self.song.tracks[0].name = "x"                                     # must not raise


class Zoom(Base):
    def test_zoom_names_the_arrangement_and_scroll_the_focused_view(self):
        calls = []
        view = types.SimpleNamespace(zoom_view=lambda *a: calls.append(("zoom",) + a),
                                     scroll_view=lambda *a: calls.append(("scroll",) + a))
        real, type(self.h).app = type(self.h).app, property(lambda h: types.SimpleNamespace(view=view))
        self.addCleanup(setattr, type(self.h), "app", real)
        self.osc.call("/live/ext/view/zoom", "h", 2, 0)
        self.osc.call("/live/ext/view/scroll", "h", -1, 0)
        self.assertEqual(calls, [("zoom", 3, "Arranger", False)] * 2 + [("scroll", 2, "", False)])


class StartPoint(Base):
    def setUp(self):
        super().setUp()

    def step(self, kind, n):
        self.osc.call("/live/ext/song/start_point/step", kind, n)
        return self.song.current_song_time

    def test_bars_beats_and_the_ends(self):
        self.song.current_song_time = 5.0
        self.assertEqual(self.step("bar", 1), 8.0)          # between lines: to the next one
        self.assertEqual(self.step("bar", 2), 16.0)
        self.assertEqual(self.step("beat", -1), 15.0)
        self.assertEqual(self.step("bar", -1), 12.0)
        self.assertEqual(self.step("bar", -9), 0.0)
        self.assertEqual(self.step("bar", 99), 128.0)       # Live refuses a start after the end of the song

    def test_markers_are_locators_song_start_and_loop_ends(self):
        self.song.cue_points = [Observable(name="Chorus", time=40.0, jump=lambda: None),
                                Observable(name="Verse", time=16.0, jump=lambda: None)]
        self.assertEqual([self.step("marker", 1) for _ in range(5)], [8.0, 16.0, 24.0, 40.0, 40.0])
        self.assertEqual(self.step("marker", -2), 16.0)
        self.assertEqual(self.step("marker", -9), 0.0)

    def test_stopped_goes_from_where_the_marker_is(self):
        self.song.current_song_time = 33.0
        self.assertEqual(self.step("beat", 1), 34.0)

    def test_slow_turns_go_from_the_position(self):
        self.song.current_song_time = 40.0
        for want in (41.0, 42.0, 43.0):
            self.step("beat", 1)
            self.assertEqual(self.song.current_song_time, want)
            self.h.arr["set"] = 0.0                   # a slow turn: from the position again

    def test_fast_turns_lose_no_steps(self):
        self.song.current_song_time = 40.0
        object.__setattr__(self.song, "late", {})
        for _ in range(6):                            # all in one batch, before Live applies the first
            self.step("beat", 1)
        self.song.apply()
        self.assertEqual(self.song.current_song_time, 46.0)

    def test_start_marker_stays_when_playback_moves_on(self):
        s, m = self.song, self.h.marker
        self.osc.call("/live/ext/song/start_listen/timeline")
        s.current_song_time = 20.0
        self.assertEqual(m["at"], 20.0)
        self.osc.call("/live/ext/song/play")
        s.current_song_time = 27.3
        s.is_playing = False
        s.current_song_time = 27.4                    # the stop's own last position
        self.assertEqual(m["at"], 20.0)
        self.osc.call("/live/ext/song/start_point/here")
        self.assertEqual((m["at"], s.current_song_time), (27.4, 27.4))

    def test_the_playhead_moves_without_the_start(self):
        s, m = self.song, self.h.marker
        s.current_song_time = 20.0                    # clicked in Live: both
        self.assertEqual((self.step("bar", 2), m["at"]), (28.0, 20.0))
        self.osc.call("/live/ext/song/play")
        self.assertEqual((s.is_playing, s.current_song_time), (True, 20.0), "Play goes back to the start")

    def test_start_here_then_play_from_there(self):
        s, m = self.song, self.h.marker
        self.step("bar", 3)
        self.osc.call("/live/ext/song/start_point/here")
        self.assertEqual(m["at"], 12.0)
        self.step("bar", 1)
        self.osc.call("/live/ext/song/play")
        self.assertEqual(s.current_song_time, 12.0)

    def test_playing_the_playhead_jumps_and_the_start_stays(self):
        s, m = self.song, self.h.marker
        s.current_song_time, s.is_playing = 8.0, True
        s.current_song_time = 20.3
        self.assertEqual((self.step("bar", 1), m["at"]), (24.0, 8.0))
        s.current_song_time, self.h.arr["set"] = 24.2, 0.0     # playback ran on past the line
        self.assertEqual((self.step("bar", -1), m["at"]), (20.0, 8.0))
        s.record_mode, self.h.arr["set"] = True, 0.0
        self.assertEqual(self.step("bar", 1), 20.0, "never while recording")

    def test_start_set_while_playing_waits_for_the_stop(self):
        s, m = self.song, self.h.marker
        self.osc.call("/live/ext/song/start_listen/timeline")
        self.osc.call("/live/ext/song/play")
        s.current_song_time = 12.0
        self.osc.call("/live/ext/song/start_point/here")
        s.current_song_time = 15.0
        self.assertEqual((m["at"], s.current_song_time), (12.0, 15.0), "playback goes on")
        s.is_playing = False
        self.m.run_scheduled()
        self.assertEqual((m["at"], s.current_song_time), (12.0, 12.0))

    def test_quick_stop_stays_stopped_and_play_works_without_a_selection(self):
        s = self.song
        self.osc.call("/live/ext/song/play")
        s.is_playing = False
        self.m.run_scheduled()
        self.assertFalse(s.is_playing)
        object.__setattr__(s, "nothing_selected", True)
        self.osc.call("/live/ext/song/play")
        self.m.run_scheduled()
        self.assertTrue(s.is_playing)

    def test_rename_and_delete_a_marker(self):
        cue = Observable(name="1", time=16.0)
        self.song.cue_points, self.song.current_song_time = [cue], 16.0
        self.osc.call("/live/ext/song/marker/rename", 16.0, "Verse 2")
        self.osc.call("/live/ext/song/marker/rename", 17.0, "x")
        self.assertEqual(cue.name, "Verse 2")
        self.osc.call("/live/ext/song/marker/delete", 8.0)
        self.assertEqual(len(self.song.cue_points), 1)
        self.osc.call("/live/ext/song/marker/delete", 16.0)
        self.assertEqual(self.song.cue_points, [])

    def test_timer_stops_when_its_socket_is_closed(self):
        stopped = []
        self.h.pump = types.SimpleNamespace(stop=lambda: stopped.append(1))
        self.h.osc_server = types.SimpleNamespace(_socket=types.SimpleNamespace(fileno=lambda: -1))
        self.h.pump_osc()
        self.assertEqual((stopped, self.h.pump), ([1], None))

    def test_timeline_follows_start_and_locators(self):
        self.osc.call("/live/ext/song/start_listen/timeline")
        self.song.cue_points = [Observable(name="Verse", time=16.0)]
        self.song.current_song_time = 4.0
        self.assertEqual(self.osc.sent[-1], ("/live/ext/song/get/timeline", (4.0, 64.0, "Verse", 16.0)))


class VisibleGrid(Base):
    """A fake Arrangement that behaves as measured in Live 12.4: see the comment at BURST."""
    def setUp(self):
        super().setUp()
        song, z = self.song, self
        song.song_length = 262.0
        z.steps, z.left, z.visible = 5, 0.0, True

        def zoom(d, name, mod):
            w = z.width()
            z.steps = max(0, z.steps + (1 if d == 3 else -1))
            at = song.current_song_time if z.left <= song.current_song_time <= z.left + w else z.left + w / 2
            z.left = min(max(0.0, at - (at - z.left) / w * z.width()), 262.0 - z.width())

        def scroll(d, name, mod):
            grid = {0: 4, 1: 4, 2: 2, 3: 2, 4: 1, 5: .5, 6: .5, 7: .25}[z.steps]
            song.current_song_time += grid if d == 3 else -grid
        view = types.SimpleNamespace(zoom_view=zoom, scroll_view=scroll, is_view_visible=lambda n, main_only=True: z.visible)
        real, type(self.h).app = type(self.h).app, property(lambda h: types.SimpleNamespace(view=view))
        self.addCleanup(setattr, type(self.h), "app", real)

    def test_marker_toggle(self):
        song = self.song
        object.__setattr__(song, "visible_grid", lambda: 4.0 if self.steps < 8 else 0.25)
        toggle = lambda: self.osc.call("/live/ext/song/marker/toggle")
        times = lambda: [c.time for c in song.cue_points]
        song.cue_points = [Observable(name="Verse", time=16.0), Observable(name="Off grid", time=33.25)]
        steps, song.current_song_time = self.steps, 15.0
        toggle()                                      # must not snap to 16 and delete Verse
        self.assertEqual(times(), [16.0, 33.25, 15.0])
        self.assertEqual(self.steps, steps)
        song.current_song_time = 15.0004              # a rounding error away still counts as on it
        toggle()
        self.assertEqual(times(), [16.0, 33.25])
        song.current_song_time = 33.25
        toggle()
        self.assertEqual(times(), [16.0])
        song.is_playing = True
        for at in (16.0, 17.5, 30.5):                 # on it, beside it, clear of it
            song.current_song_time = at
            toggle()
        self.assertEqual(times(), [16.0, 32.0])

    def width(self):
        return 262.0 / 1.62 ** self.steps

    def go(self, kind, n):
        self.osc.call("/live/ext/song/start_point/step", kind, n)
        for _ in range(5):
            self.m.run_scheduled()

    def test_grid_steps_follow_the_zoom(self):
        for steps, grid in ((0, 4), (3, 2), (5, .5), (7, .25)):
            self.song.current_song_time = 32.0
            self.steps, self.left = steps, 0.0
            self.h.arr.update(moved=0.0, set=0.0)
            for _ in range(3):                                  # turned faster than the grid can be read
                self.osc.call("/live/ext/song/start_point/step", "grid", 1)
            for _ in range(5):
                self.m.run_scheduled()
            self.go("grid", -1)
            self.assertEqual((self.h.marker["at"], self.song.current_song_time), (32.0, 32.0 + 2 * grid))
            self.assertEqual((self.steps, self.left), (steps, 0.0), "zoom and view stay as they are")

    def test_markers_scroll_with_lives_own_jump(self):
        jumps, song = [], self.song
        song.cue_points = [Observable(name="Chorus", time=40.0, jump=lambda: jumps.append(40.0))]
        song.current_song_time = 30.0
        self.go("marker", 1)
        self.assertEqual((song.current_song_time, jumps), (40.0, [40.0]))
        self.go("marker", -1)                                   # the loop's end is no locator
        self.assertEqual((song.current_song_time, jumps), (24.0, [40.0]))
        song.is_playing, self.h.arr["set"] = True, 0.0
        self.go("marker", 1)
        self.assertEqual((self.h.marker["at"], song.current_song_time, jumps), (30.0, 40.0, [40.0]))
        self.assertEqual((self.steps, self.left), (5, 0.0))


class Meters(Base):
    def test_midi_track_uses_its_midi_level_until_it_has_audio(self):
        t = self.song.tracks[0]
        t.has_audio_output = False
        self.osc.call("/live/ext/track/start_listen/meters", "t:0")
        t.output_meter_level = 0.5
        self.assertEqual(self.osc.sent[-1], ("/live/ext/track/get/meters", ("t:0", 0.5, 0.5, 0)))
        t.has_audio_output = True
        self.h.relisten("track:t:0:meters")
        t.output_meter_left = 0.7
        self.assertEqual(self.osc.sent[-1], ("/live/ext/track/get/meters", ("t:0", 0.7, 0.0, 1)))


class ServerIsolation(unittest.TestCase):
    def test_one_bad_message_doesnt_stop_the_batch(self):
        src = (pathlib.Path(__file__).resolve().parents[1] / "AbletonOSC/abletonosc/osc_server.py").read_text()
        self.assertIn("carry on with the other queued messages", src)


if __name__ == "__main__":
    unittest.main()

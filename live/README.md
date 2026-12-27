# Live side: AbletonOSC + Stream Deck extension

`live/AbletonOSC/` is a vendored copy of [AbletonOSC](https://github.com/ideoforms/AbletonOSC) (MIT, upstream
commit `0ca6821`, 2025-11-19). It adds one handler of our own, `abletonosc/ext.py` (pure helpers in
`abletonosc/ext_util.py`), under the `/live/ext/` addresses. Upstream files are unchanged except for two lines that
register the handler (`abletonosc/__init__.py`, `manager.py`).

## Install as a Live control surface

**Automatic:** the Live Deck plugin bundles this folder and installs it as `<User Library>/Remote Scripts/LiveDeck`
on first run and after updates (only when its `livedeck.json` version is newer). Restart Live and pick **LiveDeck**
in Settings › Link, Tempo & MIDI › Control Surface, Input and Output **None**.

**By hand** (e.g. while editing the Python):

1. Quit Live.
2. Link the folder into your User Library's Remote Scripts folder (the User Library path is in Live's Settings ›
   Library):
   ```bash
   mkdir -p ~/Music/Ableton/User\ Library/Remote\ Scripts
   ln -s "$PWD/live/AbletonOSC" ~/Music/Ableton/User\ Library/Remote\ Scripts/LiveDeck
   ```
   It replaces a stock AbletonOSC install: don't select both, because both use UDP port 11000.
3. Start Live and pick **LiveDeck** as a Control Surface; Input and Output stay **None**.
4. Live's status bar shows `AbletonOSC: Listening for OSC on port 11000`.

Bump `version` in `livedeck.json` whenever the Python changes; the plugin compares it with what Live reports
(`/live/ext/ping`) and asks for a Live restart when they differ.

Ports: AbletonOSC listens on UDP **11000** and sends replies and listener updates to **127.0.0.1:11001**. The
Stream Deck plugin binds 11001, so only one OSC client can listen at a time.

Listeners follow tracks across inserts and deletes: refs are indexes, so on any track-list change every track
listener is re-bound to the track now at its index and pushes its value, and the selected track is re-sent.

**Client lease:** once a client pings `/live/ext/ping`, it owns the listeners. If it stops pinging for 10 s (quit,
crashed, killed), all listeners, AbletonOSC's own included, are dropped so Live stops pushing to nobody. The Live
Deck plugin pings every 1.5 s and re-subscribes when it reconnects.

Logs: `live/AbletonOSC/logs/abletonosc.log`, at **warning** level by default (upstream logs every listener push at
info, ~100 lines a second while playing, on Live's main thread; `/live/api/set/log_level info` turns it back on).
A failing message is logged and skipped; the rest of the batch still runs. After editing the Python, send `/live/api/reload` (or restart Live).

Check it from a shell (Python 3, no packages needed):

```bash
python3 tools/osc_ping.py
```

## Extension addresses (`/live/ext/...`)

Track references are strings: `t:<n>` (regular track n, 0-based), `r:<n>` (return track), `m` (Main).
"push" means the address is also sent on every change after `start_listen`.

| Address | Params | Reply / push |
|---|---|---|
| `ping` | | `ok`, script version (`livedeck.json`) |
| `song/start_listen/tracks`, `song/get/tracks` | | push `song/get/tracks`: n_tracks, n_returns, (name, type)×tracks, name×returns |
| `view/start_listen/selected_track`, `view/get/selected_track` | | push: ref, name, type, color, can_be_armed, n_sends |
| `view/set/selected_track` | ref | |
| `view/select_track_delta` | delta, [include returns/Main 0/1] | clamps at both ends |
| `view/zoom`, `view/scroll` | `h`/`v`, ticks, [modifier] | Live's zoom_view / scroll_view |
| `view/show` | view name (`Browser`, `Detail/DeviceChain`, …) | |
| `view/toggle` | view, [other view] | show/hide one view, or switch between two |
| `song/get|set|start_listen|stop_listen/<flag>` | [0/1] | flag: follow_song, draw_mode, session_automation_record, re_enable_automation_enabled (read only), start_stop_sync |
| `track/get|set|start_listen|stop_listen/<prop>` | ref, [send index], [value] | prop: volume, panning, cue_volume (Main), send, mute, solo, arm, current_monitoring_state, name, color, output_meter_level, is_frozen. Mixer params push ref, [send], value, min, max, display string; others push ref, value |
| `track/nudge/<volume|panning|cue_volume|send>` | ref, [send], delta (fraction of range) | |
| `track/stop_all_clips` | ref | |
| `track/toggle/<mute|solo|arm>` | ref | flips Live's current value (don't toggle from a client-side copy) |
| `track/cycle_monitoring` | ref | In → Auto → Off |
| `track/set_color` | ref, colour index | colours the track and its Session/Arrangement clips |
| `track/duplicate` | ref | |
| `song/create_track` | `midi` / `audio` / `return` | after the selected track, then selects it |
| `track/get/info` | ref | ref, name, type (midi/audio/group/return/master), color, can_be_armed, n_sends |
| `device/start_listen/state`, `device/get/state` | | push: track ref, selected index, count, (class_display_name, name, can_have_chains, is_active)×devices, is_plugin, visible_macro_count, showing_chains, hotswap_active, then plug-in format ("VST", "AU" or "")×devices, then plug-in window open |
| `device/select` | index on the selected track | selects it and shows the device chain |
| `device/select_delta` | delta | |
| `device/toggle_active` | | flips "Device On" |
| `device/move` | -1 / +1 | `Song.move_device` within the chain |
| `device/toggle_editor` | | open or close the selected plug-in's window |
| `device/wrap` | | the selected device into a new Rack. Answers `wrapped`, `shortcut` (instruments: see limits) or `none` |
| `device/toggle_chains`, `device/collapse`, `device/delete` | | |
| `device/start_listen/bank` | bank index | push `device/get/bank`: bank, n_banks, names×n_banks, (param index, name, value, min, max, is_quantized, display)×params; then `device/get/param`: index, value, display on every change. Resets to bank 0 when the selected device changes |
| `device/param/nudge|set|reset` | param index, [delta or value] | |
| `browser/load` | path, e.g. `Audio Effects/EQ Eight`, `Plugins/VST3/<vendor>/<name>` | 1/0, item name or error |
| `browser/start_listen/hotswap` | | push `browser/get/hotswap`: active, target name |
| `browser/toggle_hotswap` | | Hot-Swap the selected device on/off |
| `browser/hotswap_step` | -1 / +1 | loads the previous/next preset of the target; push `browser/get/hotswap_item`: index, count, name |
| `loudness/start_listen` | | push `loudness/get`: present, device name, momentary, short-term, integrated (LUFS) from a loudness device on Main ([loudness/README.md](loudness/README.md)) |
| `browser/list` | root, [depth] | streams `browser/items` (root, then path, source, path, source, …), then `browser/list_done` (root, count). root may be a folder (`Instruments/Instrument Rack`) |

Stock AbletonOSC already covers transport and song state (`/live/song/...`: is_playing, record_mode, loop,
tempo, current_song_time, metronome, continue_playing, undo/redo, …). The plugin uses those directly.

Parameter banks come from Live's own bank definitions (`_Generic.Devices`, the same ones its control surfaces use);
when those aren't available, parameters are grouped in eights.

## Limits of Live's API

- **Rack macro panel:** the API can't show or hide a Rack's macro panel. The rack-aware key shows/hides the Rack's
  chain list (`is_showing_chain_devices`) instead and puts the macros on the parameter dials.
- **Wrap in Rack (Group):** effects are moved into a new Rack through the API. A track can't hold an empty Instrument Rack
  next to its instrument, so for instruments the key sends Live's ⌘G, which also keeps their automation.
- **Arrangement start marker:** the API can move it but not read it, so the extension keeps
  its own start point. Live also moves its marker along with a stopped playhead: Play on the deck (`song/play`) goes back to
  the start point, but Space in Live starts at the playhead.
- **Menu-only commands:** Freeze/Unfreeze and Flatten have no API and no default shortcut; the plugin clicks Live's
  menu items through System Events (English menus). Computer MIDI Keyboard's state is read from its menu checkmark.
  Undo History and Take Lanes use their shortcuts.

## Tests

```bash
python3 -m unittest discover -s live/tests
```

## Developing without restarting Live

`python3 tools/dev.py` watches the script and the plugin. Saving a script file checks it, installs it and reloads it in
the running Live; the plugin notices and subscribes again. `python3 tools/dev.py run 'song.tempo'` evaluates Python
inside Live. Only `manager.py`, `osc_server.py`, `pythonosc/` and `__init__.py` still need a restart.

## Start point, locators, meters

| Address | |
|---|---|
| `/live/ext/song/start_listen/timeline` | start point, end of content, then name and time of each locator |
| `/live/ext/song/start_point/step kind n` | `grid` (as shown at the current zoom), `bar`, `beat` or `marker` steps (these scroll the Arrangement to the locator); moves the playhead, not the start point; ignored while recording |
| `/live/ext/song/start_point/here` | start point at the playhead |
| `/live/ext/song/marker/rename time name`, `/live/ext/song/marker/delete time` | rename the locator at that time, or delete it (only while stopped on it) |
| `/live/ext/song/marker/toggle` | new locator at the playhead, or delete the one it is stopped on (while playing: only adds, on the visible grid) |
| `/live/ext/track/start_listen/meters ref` | left and right level, then 1; or the MIDI level twice, then 0, on a track without audio out |

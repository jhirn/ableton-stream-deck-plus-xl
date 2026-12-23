# Live Deck

Open-source Ableton Live control for the **Stream Deck + XL** (9×4 keys, 6 dials).
Live Deck talks OSC to [AbletonOSC](https://github.com/ideoforms/AbletonOSC), and the keys and dials show Live's
state as it changes.

- **Dials:** Song (position, loop, track, device, zoom, scroll, tempo, preset browser), Mixer (selected track, a
  Mixer slot, a return or Main, with volume meter, pan and every send), Main/Cue, Meter (levels with peak,
  stereo; LUFS with the optional [loudness add-on](../live/loudness/README.md)), and six Device Parameter dials
  that follow the selected device's banks.
- **Keys:** transport and toggles with state; Track keys (mute/solo/arm/monitor/select/stop) that show state only;
  track-block navigation clamped to the Set; Device keys (on/off with the device type, select, move, a paged device
  list, rack-aware MACROS / WRAP IN RACK, plug-in window, HOT-SWAP lit while active); parameter banks; loaders
  (browser paths); Undo/Redo; COLOR (shows the track colour) and RENAME pop-ups; Freeze (lit while frozen),
  Duplicate; Computer MIDI Keyboard with state. Any key can do different things
  on press, double-press and long-press.
- **Profile:** a ready-made "Live Deck" profile with Main, Mixer, Track, Device, Clips and Returns pages, and an
  Insert page the plugin draws itself: Live's devices, your plug-ins and pack devices by type or vendor, racks by sound or type.

The two busiest dials on the Main page. The strip above each dial takes touches too.

| | Playhead | Scroll |
|---|---|---|
| Turn | Move (faster turns go further) | Scroll |
| Hold and turn | Move by bars | Zoom |
| Press | Start from here. In marker mode: add a marker, or remove the one you're on | Vertical: zoom all tracks / only the selected one |
| Double-press | Playhead mode / marker mode | Horizontal / vertical |
| Long press | Rename the marker you're on | Fit the song, or all tracks; again to go back |
| Tap the strip | Start from here, in either mode | Same as a press |
| Touch and hold | Rename the marker you're on | Same as a long press |

Requirements: macOS 12+, Stream Deck 7.1+ (Stream Deck + XL), Ableton Live 11 or 12.

## Install

### From a packaged plugin

1. Build `dist/io.github.livedeck.streamDeckPlugin` (see [Build](#build); no releases yet) and double-click it. Stream Deck
   installs the plugin and the "Live Deck" profile; pick the profile for your Stream Deck + XL.
2. **Control surface (automatic).** On first run, and after every plugin update, Live Deck copies its control
   surface (AbletonOSC plus the Live Deck extension) into Live's User Library: `<User Library>/Remote Scripts/LiveDeck`.
   It finds the User Library in Live's `Library.cfg` (the Live version you used last), and only overwrites when the
   bundled version is newer (`livedeck.json`). Logs in the installed folder are kept.
3. The dials then say what to do: **restart Live**, open **Settings › Link, Tempo & MIDI**, and pick **LiveDeck**
   as a Control Surface with Input and Output set to **None**. After an update, a restart is enough; the dials show
   "Restart Live to load LiveDeck x.y" until Live runs the new version.
4. **Keystroke permission (optional).** Undo History (hold Undo), plug-in windows, Wrap in Rack, Take Lanes and
   Mixer view have no API in Live, so those keys send Live's shortcut; Freeze, Flatten and Computer MIDI Keyboard
   click Live's (English) menu items. macOS asks once to let Stream Deck control
   your computer (Privacy & Security → Accessibility; on macOS 27.3+, "System & App Protection Override" instead).

LiveDeck replaces a stock AbletonOSC install: both use UDP port 11000, so don't select both as control surfaces.
Live Deck binds UDP 11001 (AbletonOSC's reply port), so quit other AbletonOSC clients. Manual install of the
control surface: [live/README.md](../live/README.md).

### From source

```bash
cd plugin
npm install
npm run build          # bundles the plugin and copies live/AbletonOSC into remote-script/LiveDeck
npx streamdeck link io.github.livedeck.sdPlugin      # or: npm run link
npx streamdeck restart io.github.livedeck            # after each rebuild
```

The linked plugin installs the control surface the same way on start. Bump `version` in
`live/AbletonOSC/livedeck.json` whenever the Python changes, or the installed copy won't be replaced.

### Marketplace (optional)

Publishing on Elgato's Marketplace is optional; releases on GitHub are enough. Before uploading, check how your
`@elgato/cli` version packs: copy protection has been reported as on by default from CLI 1.6, which an open-source
build doesn't need. (CLI 1.10.7, used here, shows no option for it in `streamdeck pack --help`.)

## Build

```bash
cd plugin
npm install
npm run verify        # typecheck, unit tests, bundle
npm run pack          # dist/io.github.livedeck.streamDeckPlugin (attach this to a GitHub release)
```

The profile is generated from the layout in `tools/pages.py`:

```bash
python3 tools/build_profile.py            # your own profile -> build/profile/
python3 tools/build_profile.py --bundle   # the one the plugin ships
python3 tools/inventory.py --bundle       # the device catalog the plugin ships (Live's own, out of your last scan)
```

Icons: profile keys are rendered by `tools/build_profile.py` (needs `rsvg-convert`); `tools/plugin_icon.py` (plugin icon) needs Pillow;
`npm run icons` writes the action-list SVGs. Everything is drawn by these scripts; no third-party art ships.

## Architecture

```
Stream Deck app ──(WebSocket, Elgato SDK)── plugin/ (Node, TypeScript)
                                              │  OSC over UDP: → 127.0.0.1:11000, ← :11001
Ableton Live ── live/AbletonOSC (Control Surface script, Python)
                 ├─ stock AbletonOSC handlers: /live/song/..., /live/track/..., ...
                 └─ abletonosc/ext.py: /live/ext/... (returns/Main, selected device + banks, move,
                    hot-swap, browser load/list, view toggles)
```

- `src/osc/`: OSC codec and client. Listener subscriptions are remembered and re-sent when Live comes back (a
  heartbeat ping detects restarts and Set reloads).
- `src/live/`: `LiveState` (built only from Live's pushes), `Live` (commands), the command catalog, keystrokes, and
  the control-surface installer (`installer.ts`).
- `src/logic/`: pure logic (gestures, track block, refs, banks, formatting), unit tested.
- `src/render/`: our own SVG keys and touch-strip graphics.
- `src/actions/`: Stream Deck actions. One render pass at most every 33 ms; only changed images are sent, and
  track listeners follow what's on screen (Mixer slots, selected track, current control).
- `tools/pages.py`, `tools/build_profile.py`: the page layout and the build. `tools/inventory.py` sorts a plug-in scan
  (`src/live/catalog.ts`) into the catalog the Insert page shows.

Settings each action understands are listed in `io.github.livedeck.sdPlugin/ui/settings.html` (the property
inspector). Track targets: `selected`, `slot:N` (Mixer block column), `t:N`, `r:N` (return), `m` (Main).

## Tests

```bash
cd plugin && npm test                               # OSC client, logic, state, rendering, actions
python3 -m unittest discover -s live/tests          # extension helpers (from the repo root)
python3 -m unittest discover -s tools/tests         # profile layout
```

## Licence and credits

MIT; see [LICENSE](../LICENSE).

- [AbletonOSC](https://github.com/ideoforms/AbletonOSC) by Daniel Jones and contributors (MIT), vendored in
  `live/AbletonOSC` with its licence.
- [Elgato Stream Deck SDK](https://github.com/elgatosf/streamdeck) (MIT).
- Ideas from [tufacker/streamdeck-ableton](https://github.com/tufacker/streamdeck-ableton) (MIT) and
  [bitfocus/companion-module-ableton-osc](https://github.com/bitfocus/companion-module-ableton-osc).

Not affiliated with Ableton or Elgato. Ableton and Live are trademarks of Ableton AG; Stream Deck is a trademark of
Corsair Memory, Inc.

## Leaving when Live closes

When Live is closed, a deck showing the Live Deck profile goes back to the profile it came from. Stream Deck only allows
this if the plugin opened the profile, so on your own profile use a **Command** key set to `open-live-deck` (it also works
as a step in a Multi Action, e.g. after Open Application: Live) instead of Stream Deck's Switch Profile.

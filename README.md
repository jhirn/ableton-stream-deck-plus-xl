# Live Deck: Ableton Live on the Stream Deck + XL

**Keep your eyes on the music and your hands off the mouse.** Live Deck turns 36 keys and 6 dials into a control surface
that follows you around your Set. Pick a track and the dials are its mixer. Pick a device and they're its parameters.
Reach for a plug-in and it's already on a key, because Live Deck scanned your collection and sorted it for you.

Free, open source, and built to be taken apart.

> **Personal project, under heavy development.** I build this for my own setup: a Stream Deck + XL, Ableton Live 12
> Suite and macOS. Things change and break without notice.

## Feature rundown

### 🔎 Your whole plug-in collection, one press away

The **Plugin Scanner** reads Live's own browser and builds your Insert pages for you.

- **Sorted by what it does.** Synths, keys, drums, dynamics, EQ, reverb, distortion and more, plus a full A–Z.
- **No duplicates.** Installed as VST3, VST2 and AU? You get one key, and it loads the VST3.
- **Live's devices and yours, side by side.** Instruments, audio effects and MIDI effects, all in the same place.
- **Filter by type or by maker.** One key switches between the two.
- **Every rack, sorted by sound.** Bass, pads, drum kits, effect chains, from Live and all your packs in one place.
- **New plug-ins? Press Rescan.** They're on the deck a moment later.
- **Pictures, if you have them.** Point it at a folder of images and matching devices wear them.

### 🎛️ Dials that know what you're working on

- **Any device, instantly mapped.** Six parameters at a time, grouped by Live's own parameter banks, with the banks on
  the keys right above the dials. Nothing to MIDI-map.
- **A channel strip in one dial.** Volume, pan and every send: press to move on, double-press for 0 dB or −∞.
- **Real metering on the touch strip.** Level, peak hold, clip and stereo balance, behind the fader you're moving.
- **Navigate the Arrangement by hand.** Spin the dial to fly through the song, or turn it slowly to land on the exact
  grid line. Jump by bar or locator, and press to start from there. Double-press for marker mode: there a press adds or
  removes a locator. Hold to rename it. Scroll, zoom and drag the loop, all from the deck.

### 🎨 Looks like Live, because it asks Live

Live Deck picks up the colours of **your Live theme** and the font from your copy of Live. Track colours come through
too, and so does state: arm a track with the mouse and its key lights up. Freeze, monitoring, Hot-Swap and automation
override show on the deck as well.

### ⚡ Workflow in fewer moves

- **Hot-Swap, device reordering, Rack macros and plug-in windows** each get a key.
- **Six tracks at a time** with activator, monitor, solo and arm, and paging through the rest of the Set.
- **Colour and rename tracks from the deck,** with Live's palette and 32 ready-made names.
- **Keys with layers.** Hold Undo for Undo History. Double-press an arrow to jump six tracks instead of one.

### 🔌 AbletonOSC, supercharged

[AbletonOSC](https://github.com/ideoforms/AbletonOSC) opens the door to Live's API. Live Deck adds
[**more than 100 addresses**](live/README.md#extension-addresses-liveext), usable from any OSC client:

- **Load anything in the browser** by path, list what's there, and step through presets with Hot-Swap.
- **Follow the selected device:** its banks, parameters, Rack state and place in the chain, pushed as they change.
- **Returns and Main** get the same mixer control as every other track.
- **The Arrangement start point,** which Live's API can move but not read. Live Deck keeps track of it.
- **Fast enough for dials.** Messages are read every 20 ms instead of every 100.
- **Cleans up after itself.** If the client goes away, Live stops sending. When it comes back, everything reconnects.

### 🛠️ Made to be remade

- **The whole layout is one readable file,** [tools/pages.py](tools/pages.py).
- **Edit Live's side without restarting Live.** Save a file and, with a few exceptions, it reloads in the running Set.
- **Your changes are safe.** The installer backs up your Stream Deck profiles, and stops if you moved keys by hand.
- **Sets itself up.** The plugin installs its own control surface in Live and tells you what's left to do.

## Make it yours

Suggestions and feature requests are welcome: open an issue. But the best way to use this is to **clone it, plug in
[Claude](https://claude.com/claude-code), and season to taste.** Say what you want on which key and go from there.

## How it works

| Path | What |
|---|---|
| [plugin/](plugin/README.md) | The Stream Deck plugin (TypeScript) |
| [live/](live/README.md) | The control surface inside Live: AbletonOSC plus an extension (Python) |
| `tools/` | The page layout, and the scripts that build and install the profile |

## Setup

You need macOS 12 or later, Stream Deck 7.1 or later, Ableton Live 11 or 12, Node 20 or later, Python 3, and librsvg
(`brew install librsvg`). I only test with Live 12.

```bash
cd plugin
npm install
npm run build
npm run link
```

Restart Stream Deck. It installs the plugin with a ready-made "Live Deck" profile, and the plugin copies its control
surface into Live's User Library. (No profile? Double-click `Live Deck.streamDeckProfile` in
`plugin/io.github.livedeck.sdPlugin/profiles`.) Restart Live, then pick **LiveDeck** under Settings › Link, Tempo & MIDI › Control
Surface, with Input and Output set to **None**.

A few keys have no equivalent in Live's API and send a shortcut or a menu click instead. macOS asks for permission the
first time. Scrolling the Arrangement needs one more, which macOS asks for when you first turn that dial: Accessibility for
Stream Deck, or from macOS 27.3 System & App Protection Override (both under Privacy & Security).

### Change the layout

Edit [tools/pages.py](tools/pages.py), then:

```bash
python3 tools/build_profile.py
python3 tools/install_profile.py
```

The installer backs up your Stream Deck profiles first, and stops if you moved keys on the deck by hand since the last
install.

### Scan your plug-ins

Insert Device starts out with Live's own devices. Press **Rescan Plugins** there, with Live open, to add your plug-ins, racks
and pack devices, and again after installing or removing any.

For pictures on the keys, put `{"icons": ["/path/to/a/folder"]}` in `tools/local.json` and rescan. An image named like the
device ("Wavetable.png") becomes its key; the rest keep the drawn look. Only use images you may use: they stay on your Mac.

### Change the code

`python3 tools/dev.py` watches the plugin and the Live script, and reloads whichever one you save.

## Why I built it

I bought both HJF's Ableton plugin and Flow for Ableton Live. I wasn't happy with the features of either, and that drove
me to make this one.

Two projects inspired this route:

- [AbletonOSC](https://github.com/ideoforms/AbletonOSC) (MIT) opens up Live's API over OSC. It runs inside this project,
  in `live/AbletonOSC`.
- [tufacker/streamdeck-ableton](https://github.com/tufacker/streamdeck-ableton) (MIT) puts Live on the Stream Deck +
  with its own plugin and a script inside Live.

[Bitfocus Companion's AbletonOSC module](https://github.com/bitfocus/companion-module-ableton-osc) (MIT) was a useful
reference too.

## Licence

[MIT](LICENSE). AbletonOSC keeps [its own MIT licence](live/AbletonOSC/LICENSE.md).

Not affiliated with Ableton or Elgato. Ableton and Live are trademarks of Ableton AG. Stream Deck is a trademark of
Corsair Memory, Inc.

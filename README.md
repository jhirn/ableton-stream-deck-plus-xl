# Ableton Live on the Stream Deck + XL

Live's mixer, devices and transport on 36 keys and 6 dials, showing what Live is doing as it happens. Dials follow the
selected track and device, keys light up with Live's own state, and everything is drawn in the colours of your Live
theme.

> **Personal project, under heavy development.** I build this for my own setup: a Stream Deck + XL, Ableton Live 12
> Suite and macOS. Things change and break without notice.

## Make it yours

Suggestions and feature requests are welcome: open an issue. But the best way to use this is to **clone it, plug in
[Claude](https://claude.com/claude-code), and season to taste.** The whole layout is one readable file,
[tools/pages.py](tools/pages.py), and changes reach a running Live and Stream Deck in seconds. Say what you want on
which key and go from there.

## What it does

- **Main:** transport, loop, punch, automation and capture keys. Dials for track, volume, start position, loop,
  scroll/zoom, and Main's volume with level and peak meters.
- **Mixer:** six tracks at a time with monitor, arm, mute and solo. One dial per track for volume, pan and every send.
  Returns and Main are one key away.
- **Track:** the selected track's controls, plus freeze, duplicate, and pop-ups to colour and rename it.
- **Device:** six parameters of the selected device on the dials, its banks right above them, the track's device list,
  hot-swap, macros and plug-in windows.
- **Insert:** every instrument and effect you have installed, sorted into categories, loaded with one press.
- **Clips:** an empty page, for now.

Most keys do more on a double press or a hold. Undo, for example, opens Undo History when held.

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
first time. Scrolling the Arrangement needs Accessibility switched on for Stream Deck.

### Change the layout

Edit [tools/pages.py](tools/pages.py), then:

```bash
python3 tools/build_profile.py
python3 tools/install_profile.py
```

The installer backs up your Stream Deck profiles first, and stops if you moved keys on the deck by hand since the last
install.

### Add your own plug-ins to Insert

With Live open, run `tools/rebuild.command`. Run it again after installing or removing plug-ins.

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

# Loudness add-on (optional): LUFS on the Meter Dial

Live's API reports output meter levels, not loudness. The Meter Dial draws VU, peak/RMS and stereo views from those
levels. For **LUFS** (ITU-R BS.1770 / EBU R128), put a small analysis device on the **Main** track that publishes
its readings as ordinary device parameters. The Live Deck extension finds it and listens to those parameters, so
the device needs no network code, and any loudness meter that exposes its readings as parameters works too.

## Protocol

The extension (`/live/ext/loudness/start_listen`, `abletonosc/ext.py`) scans the Main track's devices for
parameters with these names (case and punctuation ignored):

| Reading | Accepted parameter names | Value |
|---|---|---|
| Momentary (400 ms) | `LUFS-M`, `Momentary`, `Momentary LUFS` | LUFS, e.g. −14.2 |
| Short-term (3 s) | `LUFS-S`, `Short-term`, `Short-term LUFS` | LUFS |
| Integrated | `LUFS-I`, `Integrated`, `Integrated LUFS` | LUFS (optional) |

The first device with momentary or short-term counts. It pushes `/live/ext/loudness/get` (present, device name,
momentary, short-term, integrated) whenever a value changes or devices are added/removed; the plugin then offers
the LUFS view, and drops it when the device goes away. Values at or below −70 show as −∞.

## The "Live Deck Loudness" device (to build)

A Max for Live audio effect, placed last on the Main track, passing audio through unchanged:

1. K-weighting: the BS.1770 pre-filter (high shelf +4 dB at ~1.5 kHz) and RLB high-pass (~38 Hz) per channel,
   as two biquads (`biquad~` with the standard 48 kHz coefficients, recomputed for the Set's sample rate).
2. Mean square per channel over 400 ms (momentary) and 3 s (short-term) windows, summed over channels
   (L + R weights 1.0): loudness = −0.691 + 10·log10(sum).
3. Integrated: 400 ms blocks with 75 % overlap; absolute gate −70 LUFS, relative gate −10 LU below the ungated
   mean; reset when transport starts from the beginning (or with a Reset button).
4. Three `live.numbox` objects (range −70…0, unit LUFS, "Parameter Visibility: Automated and Stored" off for
   automation but visible to the API) named `LUFS-M`, `LUFS-S`, `LUFS-I`, updated ~10 times a second.

Not built yet: `.amxd` files need Max to author and test. Until then, a third-party loudness meter works if its
readings appear in Live as device parameters with the names above.

/**
 * Live's 70-colour track/clip palette (5 rows of 14), by colour index. Live's API takes an index but doesn't
 * expose the palette, so this table is the default; the plugin corrects an entry from the RGB Live reports after
 * a swatch is used (`learn`).
 */
export const LIVE_PALETTE = [
  0xff94a6, 0xffa529, 0xcc9927, 0xf7f47c, 0xbffb00, 0x1aff2f, 0x25ffa8, 0x5cffe8, 0x8bc5ff, 0x5480e4, 0x92a7ff, 0xd86ce4, 0xe553a0, 0xffffff,
  0xff3636, 0xf66c03, 0x99724b, 0xfff034, 0x87ff67, 0x3dc300, 0x00bfaf, 0x19e9ff, 0x10a4ee, 0x007dc0, 0x886ce4, 0xb677c6, 0xff39d4, 0xd0d0d0,
  0xe2675a, 0xffa374, 0xd3ad71, 0xedffae, 0xd2e498, 0xbad074, 0x9bc48d, 0xd4fde1, 0xcdf1f8, 0xb9c1e3, 0xcdbbe4, 0xae98e5, 0xe5dce1, 0xa9a9a9,
  0xc6928b, 0xb78256, 0x99836a, 0xbfba69, 0xa6be00, 0x7db04d, 0x88c2ba, 0x9bb3c4, 0x85a5c2, 0x8393cc, 0xa595b5, 0xbf9fbe, 0xbc7196, 0x7b7b7b,
  0xaf3333, 0xa95131, 0x724f41, 0xdbc300, 0x85961f, 0x539f31, 0x0a9c8e, 0x236384, 0x1a2f96, 0x2f52a2, 0x624bad, 0xa34bad, 0xcc2e6e, 0x3c3c3c,
];

export class Palette {
  learned: Record<number, number> = {};

  rgb(index: number): number {
    return this.learned[index] ?? LIVE_PALETTE[index] ?? 0x5b5b5b;
  }

  /** Remember what colour index `index` really is. Returns true if that changed anything. */
  learn(index: number, rgb: number): boolean {
    if (index < 0 || index >= LIVE_PALETTE.length || this.rgb(index) === rgb) return false;
    this.learned[index] = rgb;
    return true;
  }

  /** Index whose colour is `rgb`, or -1. */
  indexOf(rgb: number): number {
    for (let i = 0; i < LIVE_PALETTE.length; i++) if (this.rgb(i) === rgb) return i;
    return -1;
  }
}

/** Relative luminance 0..1 of 0xRRGGBB (to pick black or white text). */
export function luminance(rgb: number): number {
  const ch = [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

export const RENAME_PRESETS = ["Kick", "Snare", "Hats", "Perc", "Drums", "Bass", "Sub Bass", "808",
  "Guitar 1", "Guitar 2", "Keys", "Piano", "Synth", "Pad", "Lead", "Arp", "Pluck", "Strings", "Brass",
  "Vocal 1", "Vocal 2", "Adlibs 1", "Adlibs 2", "BG Vox", "Chops", "FX", "Riser", "Impact", "Atmos", "Bus",
  "Reverb", "Delay"];

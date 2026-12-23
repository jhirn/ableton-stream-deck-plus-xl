/**
 * Key and dial graphics as SVG data URLs, in the look of Live's own controls: flat surfaces in the theme's
 * colours, a control filled with the theme's "on" colour when active, thin icons, small regular text.
 * Keys are 144×144, touch-strip segments 200×100.
 *
 * Models name colours by role (COLORS.on …); roles become the current theme's colours when the SVG is finished,
 * so a theme change only needs a redraw.
 */
import { peakLabel, type MeterSnapshot } from "../logic/meter.js";
import { luminance } from "../logic/palette.js";
import { glyph, type Glyph } from "./glyphs.js";
import { MINUS_12, VOLUME_TICKS, ZERO_DB, type Tick } from "../logic/scale.js";
import { ellipsize, fitSize, text, textWidth, wrap } from "./text.js";
import { DEFAULT_THEME, type Role, type Theme } from "./theme.js";

export { esc, fitSize, textWidth, wrap } from "./text.js";
export type { Glyph } from "./glyphs.js";

const MARK = "\u0001";
const role = (r: Role) => `${MARK}${r}${MARK}`;
/** Colour roles (see theme.ts). Usable wherever a "#rrggbb" is. */
export const COLORS = {
  bg: role("bg"), inset: role("inset"), line: role("line"), text: role("text"), dim: role("dim"), ink: role("ink"),
  on: role("on"), alt: role("alt"), play: role("play"), rec: role("rec"), solo: role("solo"), alert: role("alert"),
  range: role("range"), freeze: role("freeze"),
  meterLow: role("meterLow"), meterMid: role("meterMid"), meterHigh: role("meterHigh"),
} as const;

let theme: Theme = DEFAULT_THEME;
export function setTheme(t: Theme): void {
  theme = t;
}

const resolve = (s: string): string => s.replace(/\u0001(\w+)\u0001/g, (_, r) => theme[r as Role]);

/** The theme's dark ink or light text, whichever reads better on `fill`. */
function inkOn(fill: string): string {
  const lum = (c: string) => luminance(parseInt(resolve(c).slice(1), 16));
  const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const l = lum(fill);
  return contrast(l, lum(COLORS.ink)) >= contrast(l, lum(COLORS.text)) ? COLORS.ink : COLORS.text;
}

export function dataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf8,${encodeURIComponent(svg)}`;
}

const doc = (w: number, h: number, parts: string[]) =>
  resolve(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join("")}</svg>`);

// ---------------------------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------------------------
export interface KeyModel {
  glyph?: Glyph;
  /** Without an icon: the key's text. With one: a small caption under it. */
  title?: string;
  /** What the key controls, very small at the top, when its text alone doesn't say. */
  heading?: string;
  /** Second line (state, range, maker). */
  label?: string;
  /** A device instead of icon and text: what it is, its place on the track, its preset or own name. */
  device?: { type: string; place: string; name?: string };
  /** Switched off: a black key, and `lit` is a ring instead of a fill. */
  off?: boolean;
  /** Fill when lit (default: the theme's "on" colour). */
  accent?: string;
  lit?: boolean;
  /** A raised button with a coloured face and a larger icon: Play, Stop and Record, to find them without reading. */
  raised?: boolean;
  /** Colour of the icon or text while not lit (e.g. the red Record dot). */
  tint?: string;
  /** A filter: the key in a deep shade of the second colour, the full colour while lit. */
  wash?: boolean;
  /** A tool rather than something to load: black on white, small. */
  invert?: boolean;
  /** Unavailable (nothing selected / not connected). */
  dim?: boolean;
  /** A finished picture (PNG file) shown instead of drawing the key. */
  image?: string;
  /** Blank key (context hides it). */
  blank?: boolean;
}

/** A button standing out of the key, its face in `color`: deep while off, bright and pressed in with a glowing rim while
 *  lit. Light comes from above, the lower edge is dark. */
function raised(color: string, lit: boolean): string[] {
  const y = lit ? 10 : 5, face = `x="7" y="${y}" width="130" rx="22" height="124"`;
  const stop = (at: number, c: string, o: number) => `<stop offset="${at}" stop-color="${c}" stop-opacity="${o}"/>`;
  return [
    `<defs><linearGradient id="r" x1="0" y1="0" x2="0" y2="1">${lit
      ? stop(0, "#ffffff", 0.3) + stop(1, "#ffffff", 0)
      : stop(0, "#ffffff", 0.22) + stop(0.5, "#ffffff", 0.05) + stop(1, "#000000", 0.2)}</linearGradient></defs>`,
    `<rect width="144" height="144" fill="#000000"/>`,
    lit ? `<rect x="1" y="4" width="142" height="136" rx="27" fill="${color}" fill-opacity="0.4"/>`
      : `<rect x="7" y="15" width="130" height="124" rx="22" fill="${color}" fill-opacity="0.22"/>`,
    `<rect ${face} fill="${lit ? color : COLORS.inset}"/>`,
    lit ? "" : `<rect ${face} fill="${color}" fill-opacity="0.3"/>`,
    `<rect ${face} fill="url(#r)"/>`,
    `<rect x="9" y="${y + 2}" width="126" height="120" rx="20" fill="none" stroke="${lit ? "#ffffff" : color}" stroke-opacity="${lit ? 0.55 : 0.85}" stroke-width="4"/>`,
  ];
}

/** A glowing ring, clear of the edge: the deck's keys are rounded and cover their corners. Layers instead of a blur
 *  filter, which not every SVG renderer draws. */
function glow(color: string): string {
  const ring = (width: number, opacity: number) =>
    `<rect x="9" y="9" width="126" height="126" rx="20" fill="none" stroke="${color}" stroke-width="${width}" stroke-opacity="${opacity}"/>`;
  return Array.from({ length: 10 }, (_, i) => ring(28 - 2 * i, 0.03 + 0.008 * i)).join("") + ring(9, 1);
}

export function keySvg(m: KeyModel): string {
  if (m.off) {
    const [, ...rest] = keyParts({ ...m, lit: false });
    const black = `<rect width="144" height="144" fill="#000"/>`;
    return doc(144, 144, m.lit
      ? [black, glow(m.accent ?? COLORS.on), `<g transform="translate(15 15) scale(0.79)">`, ...rest, "</g>"]
      : [black, ...rest]);
  }
  if (m.blank) return doc(144, 144, [`<rect width="144" height="144" fill="#000"/>`]);
  if (m.invert) return doc(144, 144, [`<rect width="144" height="144" fill="#fff"/><rect x="5" y="5" width="134" height="134" fill="none" stroke="#000" stroke-width="3"/>`,
    ...(m.title ?? "").split(" ").map((w, i, all) => text(w, 72, 78 + (i - (all.length - 1) / 2) * 24, fitSize(w, 116, 19, 12), "#000", "middle"))]);
  return doc(144, 144, keyParts(m));
}

/** The key's background, then what is on it. */
function keyParts(m: KeyModel): string[] {
  const bg = m.lit ? m.accent ?? (m.wash ? COLORS.alt : COLORS.on) : COLORS.bg;
  const ink = m.dim ? COLORS.dim : m.lit ? inkOn(bg) : COLORS.text;
  const soft = m.lit ? ink : COLORS.dim;
  const main = m.dim || m.lit ? ink : m.tint ?? ink;
  const p = m.raised ? raised(m.dim ? COLORS.dim : m.lit ? bg : m.tint ?? COLORS.text, !!m.lit) : [`<rect width="144" height="144" fill="${bg}"/>`];
  if (m.wash && !m.lit) p.push(`<rect width="144" height="144" fill="${COLORS.alt}" fill-opacity="0.3"/>`);
  if (m.heading) p.push(text(m.heading, 72, 26, 16, soft, "middle"));
  const small = (s: string, y: number, c: string) => {
    const size = fitSize(s, 132, 17, 14);
    p.push(text(ellipsize(s, 132, size), 72, y, size, c, "middle"));
  };
  if (m.device) {
    const { type, place, name } = m.device;
    // the type has the room to itself while there is no preset
    const rows = (s: string, middle: number, max: number, c: string, lines: number) => {
      const w = wrap(s, 128, max, lines), lh = w.size * 1.15;
      w.lines.forEach((l, i) => p.push(text(ellipsize(l, 132, w.size), 72, middle + w.size * 0.35 + (i - (w.lines.length - 1) / 2) * lh, w.size, c, "middle")));
    };
    rows(type, name ? 21 : 38, name ? 17 : 22, name ? soft : main, name ? 1 : 2);
    p.push(text(place, 72, name ? 68 : 112, 26, name ? main : soft, "middle"));
    if (name) rows(name, 107, 20, main, 2);
  } else if (m.glyph) {
    p.push(glyph(m.glyph, main, bg, 72, m.heading ? 80 : m.title || m.label ? 60 : m.raised ? (m.lit ? 72 : 67) : 72, m.raised ? 1.75 : 1));
    if (m.title) small(m.title, 122, ink);
    else if (m.label) small(m.label, 122, soft);
  } else if (m.title) {
    const { lines, size } = wrap(m.title, 124, m.heading ? 27 : m.title.length <= 2 ? 34 : 22);
    const lh = size * 1.2;
    let y = (m.label ? 64 : m.heading ? 80 : 72) - (lines.length * lh) / 2 + size * 0.95;
    for (const l of lines) {
      p.push(text(l, 72, y, size, main, "middle"));
      y += lh;
    }
    if (m.label) small(m.label, 126, soft);
  } else if (m.label) {
    small(m.label, 78, soft);
  }
  return p;
}

// ---------------------------------------------------------------------------------------------
// Dials (touch-strip segments): each is a card on black, so neighbours never run together
// ---------------------------------------------------------------------------------------------
export interface DialModel {
  /** What this dial controls ("Volume", parameter name). */
  title: string;
  /** Small icon before the title. */
  icon?: Glyph;
  /** Whose it is (track name, bank name) or its state. */
  owner?: string;
  /** Show `owner` as switched on. */
  lit?: boolean;
  value: string;
  /** Second, smaller value on the right. */
  aside?: string;
  /** Track colour: a title bar with the track's name (`owner`), or without a name an edge in that colour. */
  track?: string;
  /** Colour of the value bar (default: the theme's range colour). */
  accent?: string;
  /** 0..1 position of the value. */
  progress?: number;
  /** Bipolar (pan): bar grows from the centre. */
  bipolar?: boolean;
  /** Output levels with peak hold, drawn with the fader handle over them. */
  meter?: { level: [number, number]; hold: [number, number] };
  /** Highest level since the last reset, instead of the title (Live's readout over its meters). */
  peak?: { label: string; over: boolean };
  /** Second line under the value. */
  sub?: string;
  /** Scale under the bar. */
  ticks?: Tick[];
  dim?: boolean;
  /** How to use it, small, at the bottom. */
  hint?: string;
  /** Setup instructions at the bottom. */
  note?: string;
  /** A complete SVG (meter views): replaces everything else. */
  svg?: string;
  /** Two-row display (Main/Cue): replaces value/progress. */
  rows?: { label: string; value: string; progress: number; active: boolean }[];
  /** Track picker: every track's colour, the selected one opened as a folder tab around its name. The last `pinned`
   *  (returns and Main) stay at the right. */
  picker?: { colors: string[]; pinned: number; index: number; color: string; kind: string };
  /** The Set as a line, in beats: loop, markers, start point, playhead. */
  timeline?: { start: number; end: number; playhead?: number; loop: { start: number; end: number; on: boolean }; markers: number[] };
}

/** Card edges and the content column inside it. */
const L = 4, T = 2, R = 196, B = 98, RAD = 6;
const X0 = 15, W = 170;

const card = (fill: string = COLORS.bg) => `<rect width="200" height="100" fill="#000"/>`
  + `<rect x="${L}" y="${T}" width="${R - L}" height="${B - T}" rx="${RAD}" fill="${fill}"/>`;
/** The card's top (title bar) or left edge in a track's colour. */
const titleBar = (c: string) => `<path d="M${L} 23 V${T + RAD} a${RAD} ${RAD} 0 0 1 ${RAD} -${RAD} H${R - RAD} a${RAD} ${RAD} 0 0 1 ${RAD} ${RAD} V23 Z" fill="${c}"/>`;
const edge = (c: string) => `<path d="M${L + 5} ${T} V${B} a${RAD} ${RAD} 0 0 1 -5 -${RAD} V${T + RAD} a${RAD} ${RAD} 0 0 1 5 -${RAD} Z" fill="${c}"/>`;

function head(left: string, right: string, track?: string): string[] {
  const c = track ? inkOn(track) : COLORS.dim;
  const r = ellipsize(right, 96, 14);
  return [card(), track ? titleBar(track) : "",
    text(ellipsize(left, W - (r ? textWidth(r, 14) + 8 : 0), 14), X0, 18, 14, c), text(r, X0 + W, 18, 14, c, "end")];
}

const bar = (x: number, y: number, w: number, h: number, c: string) =>
  `<rect x="${x.toFixed(1)}" y="${y}" width="${Math.max(0, w).toFixed(1)}" height="${h}" fill="${c}"/>`;
/** Live's fader handle: a triangle pointing at the level, from below or above. */
const handle = (v: number, y: number, down = false) => {
  const x = (X0 + W * clamp01(v)).toFixed(1);
  return `<path d="M${x} ${y} l6 ${down ? -9 : 9} h-12 Z" fill="${COLORS.text}"/>`;
};
/** A level as Live's meters draw it: each zone in its own colour, whatever the level. */
function levelBar(x: number, y: number, w: number, h: number, v: number): string {
  const zones: [number, number, string][] = [[0, MINUS_12, COLORS.meterLow], [MINUS_12, ZERO_DB, COLORS.meterMid], [ZERO_DB, 1, COLORS.meterHigh]];
  return bar(x, y, w, h, COLORS.inset)
    + zones.filter(([a]) => v > a).map(([a, b, c]) => bar(x + w * a, y, w * (Math.min(v, b) - a), h, c)).join("");
}
const levelColor = (v: number) => (v > ZERO_DB ? COLORS.meterHigh : v > MINUS_12 ? COLORS.meterMid : COLORS.meterLow);
const holdLine = (x: number, y: number, w: number, h: number, v: number) =>
  v > 0.01 ? bar(x + w * clamp01(v) - 1, y, 2.5, h, v > ZERO_DB ? COLORS.meterHigh : COLORS.text) : "";

/** Live's peak readout: lit once the level went over 0 dB. */
const pill = (x: number, y: number, label: string, over: boolean) => {
  const w = Math.max(38, textWidth(label, 13) + 12);
  return `<rect x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="16" rx="8" fill="${over ? COLORS.on : COLORS.inset}"/>`
    + text(label, x + w / 2, y + 12.5, 13, over ? COLORS.ink : COLORS.text, "middle");
};
const peakPill = (x: number, y: number, db: number) => pill(x, y, peakLabel(db), db > 0);

function scale(ticks: Tick[], y: number, x = X0, w = W): string {
  return ticks.map((t) => {
    const at = x + w * t.pos, c = t.major ? COLORS.text : COLORS.dim;
    const anchor = t.pos <= 0 ? "start" : t.pos >= 1 ? "end" : "middle";
    return bar(Math.min(x + w - 1.5, Math.max(x, at - 0.75)), y, 1.5, t.major ? 7 : t.label ? 5 : 3, c)
      + (t.label ? text(t.label, at, y + 17, 11, c, anchor) : "");
  }).join("");
}

/** Tab width and gap in the track picker, largest first: the first pair that fits every track is used. */
const TABS: [number, number][] = [[13, 3], [12, 3], [11, 3], [10, 3], [9, 2], [8, 2], [7, 2], [6, 2], [5, 1], [4, 1], [3, 1], [2, 1]];
const TAB_OPEN = 34, TAB_BUFFER = 10, TAB_PINNED_MIN = 5;

/** Where each tab goes: tracks from the left, the last `pinned` ones (returns, Main) always at the right end with at
 *  least TAB_BUFFER between. With more tracks than fit even at 2 px, the ones around the selected track. */
export function pickerTabs(count: number, pinned: number, index: number): { i: number; x: number; w: number }[] {
  const n = count - pinned, room = R - L - TAB_BUFFER;
  const size = ([w, gap]: [number, number]) => {
    const pw = Math.max(w, TAB_PINNED_MIN);
    return { w, gap, pw, right: pinned * (pw + gap) - gap };
  };
  const { w, gap, pw, right } = size(TABS.find((t) => {
    const s = size(t);
    return n * (t[0] + t[1]) - t[1] + s.right + TAB_OPEN - t[0] <= room;
  }) ?? TABS[TABS.length - 1]);
  const inTracks = index < n;
  const free = room - right - (inTracks ? TAB_OPEN - w : TAB_OPEN - pw);
  const shown = Math.max(0, Math.min(n, Math.floor((free + gap) / (w + gap))));
  const first = Math.max(0, Math.min(n - shown, index - Math.floor(shown / 2)));
  const out: { i: number; x: number; w: number }[] = [];
  let x = L;
  for (let i = first; i < first + shown; i++) {
    const width = i === index ? TAB_OPEN : w;
    out.push({ i, x, w: width });
    x += width + gap;
  }
  x = R - right - (inTracks ? 0 : TAB_OPEN - pw);
  for (let i = n; i < count; i++) {
    const width = i === index ? TAB_OPEN : pw;
    out.push({ i, x, w: width });
    x += width + gap;
  }
  return out;
}

/** Every track as a coloured tab; the selected one opens into the card that carries its name. */
function pickerSvg(m: DialModel): string {
  const { colors, pinned, index, color, kind } = m.picker!;
  const n = colors.length - pinned, returns = pinned - 1;       // Main is the last one
  const ink = inkOn(color), p = [`<rect width="200" height="100" fill="#000"/>`];
  const [label, place] = index < n ? [String(index + 1), `${index + 1} / ${n}`]
    : index < n + returns ? [String.fromCharCode(65 + index - n), `${index - n + 1} / ${returns}`] : ["M", ""];
  for (const { i, x, w } of pickerTabs(colors.length, pinned, index)) {
    if (i === index) {
      p.push(`<path d="M${x} 30 V${T + 5} a5 5 0 0 1 5 -5 h${w - 10} a5 5 0 0 1 5 5 V30 Z" fill="${color}"/>`,
        text(label, x + w / 2, 16, 13, ink, "middle"));
    } else {
      p.push(`<rect x="${x}" y="${T + 5}" width="${w}" height="10" rx="${w > 6 ? 2 : w > 3 ? 1 : 0}" fill="${colors[i]}"/>`);
    }
  }
  p.push(`<rect x="${L}" y="22" width="${R - L}" height="${B - 22}" rx="${RAD}" fill="${color}"/>`);
  const size = fitSize(m.value, W, 27, 17);
  p.push(text(ellipsize(m.value, W, size), X0, 58, size, ink), bar(X0, 69, W, 1.5, ink),
    text(kind, X0, 87, 13, ink), text(place, X0 + W, 87, 13, ink, "end"));
  return doc(200, 100, p);
}

/** The Set from its beginning to its end, top to bottom: the start point as a blue triangle pointing down, a tick per
 *  marker, the loop as a line, and a bar filled up to the playhead. */
function timelineSvg(t: NonNullable<DialModel["timeline"]>, y: number): string {
  const at = (b: number) => X0 + W * clamp01(b / t.end);
  const x = Math.min(X0 + W - 5, Math.max(X0 + 5, at(t.start))).toFixed(1);
  const played = t.playhead === undefined ? 0 : at(t.playhead) - X0;
  return t.markers.map((b) => bar(Math.min(X0 + W - 1.5, Math.max(X0, at(b) - 0.75)), y - 9, 1.5, 8, COLORS.dim)).join("")
    + bar(at(t.loop.start), y - 3, Math.max(3, at(t.loop.end) - at(t.loop.start)), 2, t.loop.on ? COLORS.on : COLORS.dim)
    + bar(X0, y, W, 8, COLORS.inset) + bar(X0, y, played, 8, COLORS.play)
    + `<path d="M${x} ${y - 10} l-6 -9 h12 Z" fill="${COLORS.freeze}"/>`;
}

export function dialSvg(m: DialModel): string {
  if (m.svg) return m.svg;
  if (m.picker && !m.note) return pickerSvg(m);
  const fg = m.dim ? COLORS.dim : COLORS.text;
  const p: string[] = [];
  if (m.track) {
    const named = !!m.owner, y = named ? 42 : 32;
    p.push(...(named ? head(m.owner!, "", m.track) : [card(), edge(m.track)]));
    if (m.peak) p.push(pill(named ? X0 : X0 + textWidth(m.title, 15) + 7, y - 13, m.peak.label, m.peak.over));
    if (!m.peak || !named) p.push(text(m.title, X0, y, 15, COLORS.dim));
    p.push(text(m.value, X0 + W, y, fitSize(m.value, m.peak && !named ? 66 : 104, named ? 19 : 23, 12), fg, "end"));
  } else {
    p.push(card());
    const x = m.icon ? X0 + 20 : X0, r = ellipsize(m.owner ?? "", 84, 13), rw = r ? textWidth(r, 13) : 0;
    if (m.icon) p.push(`<g transform="translate(${X0 + 6} 16.5) scale(0.26)">${glyph(m.icon, COLORS.dim, COLORS.bg, 0, 0)}</g>`);
    p.push(text(ellipsize(m.title, W - (x - X0) - rw - 8, 14), x, 21, 14, COLORS.dim));
    if (m.lit && r) p.push(`<rect x="${(X0 + W - rw - 10).toFixed(1)}" y="8" width="${(rw + 12).toFixed(1)}" height="17" rx="3" fill="${COLORS.on}"/>`);
    p.push(text(r, X0 + W - (m.lit ? 4 : 0), 21, 13, m.lit ? COLORS.ink : COLORS.dim, "end"));
  }
  if (m.rows) {
    m.rows.forEach((r, i) => {
      const y = 45 + i * 29, c = r.active ? COLORS.text : COLORS.dim;
      p.push(text(r.label, X0, y, 15, c), text(r.value, X0 + W, y, 15, c, "end"));
      p.push(bar(X0, y + 6, W, 6, COLORS.inset), bar(X0, y + 6, W * clamp01(r.progress), 6, r.active ? COLORS.range : COLORS.dim));
    });
  } else {
    if (!m.track) {
      const aw = m.aside ? textWidth(m.aside, 15) + 10 : 0;
      p.push(text(m.value, X0, 51, fitSize(m.value, W - aw, 25, 12), fg));
      if (m.aside) p.push(text(m.aside, X0 + W, 51, 15, COLORS.dim, "end"));
      if (m.sub) p.push(text(m.sub, X0, 78, 18, COLORS.dim));
    }
    if (m.progress !== undefined) {
      const v = clamp01(m.progress), y = m.track && !m.owner ? 53 : 55, x = X0 + W * v, c = m.dim ? COLORS.dim : m.accent ?? COLORS.range;
      if (m.meter) {
        ([0, 1] as const).forEach((ch) => p.push(levelBar(X0, y + ch * 6, W, 5, m.meter!.level[ch]), holdLine(X0, y + ch * 6, W, 5, m.meter!.hold[ch])));
        p.push(handle(v, y, true));
      } else {
        const h = m.ticks ? 8 : 7, by = m.track ? y : 66;
        p.push(bar(X0, by, W, h, COLORS.inset));
        if (m.bipolar) {
          const mid = X0 + W / 2;
          p.push(bar(Math.min(mid, x), by, Math.max(2, Math.abs(x - mid)), h, c));
        } else {
          p.push(bar(X0, by, W * v, h, c));
        }
        if (m.track) p.push(handle(v, by, true));
      }
      if (m.ticks) p.push(scale(m.ticks, y + 13));
    }
    if (m.timeline) p.push(timelineSvg(m.timeline, 78));
    if (m.hint) p.push(text(m.hint, X0, 80, 13, COLORS.dim));
  }
  if (m.note) {
    const { lines, size } = wrap(m.note, W, 13, 2);
    p.push(`<rect x="${L}" y="${93 - lines.length * 15}" width="${R - L}" height="${lines.length * 15 + 2}" fill="${COLORS.bg}"/>`);
    lines.forEach((l, i) => p.push(text(l, X0, 91 - (lines.length - 1 - i) * 15, size, COLORS.on)));
  }
  return doc(200, 100, p);
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

// ---------------------------------------------------------------------------------------------
// Meter dial views (200×100). Each keeps the fader along the bottom: the dial sets the volume in every view.
// ---------------------------------------------------------------------------------------------
export interface MeterFrame { owner: string; track?: string; volume?: { display: string; pos: number } }

function meterDoc(f: MeterFrame, body: string[]): string {
  const v = f.volume;
  return doc(200, 100, [...head(f.owner, v?.display ?? "", f.track), ...body,
    ...(v ? [bar(X0, 84, W, 2, COLORS.inset), bar(X0 + W * ZERO_DB - 0.75, 81, 1.5, 5, COLORS.text), handle(v.pos, 86)] : [])]);
}
const channel = (c: 0 | 1, clip: boolean, x: number, y: number) =>
  text(c ? "R" : "L", x, y, 12, clip ? COLORS.meterHigh : COLORS.dim, "middle");

/** Levels: a bar per channel with the held peak, on the mixer's dB scale. */
export function levelsSvg(m: MeterSnapshot, f: MeterFrame): string {
  const p: string[] = [];
  ([0, 1] as const).forEach((c) => {
    const y = 29 + c * 15;
    p.push(levelBar(X0, y, W, 13, m.level[c]), holdLine(X0, y, W, 13, m.hold[c]), channel(c, m.clip[c], X0 - 6, y + 11));
  });
  p.push(scale(VOLUME_TICKS, 60), peakPill(X0 + textWidth(ellipsize(f.owner, 60, 14), 14) + 8, 5, m.peak));
  return meterDoc(f, p);
}

/** Stereo: L and R bars growing from the centre outwards, with a balance marker. */
export function stereoSvg(m: MeterSnapshot, f: MeterFrame): string {
  const c = 100, w = 68, y = 34;
  return meterDoc(f, [bar(c - w, y, 2 * w, 20, COLORS.inset),
    bar(c - w * m.level[0], y, w * m.level[0], 20, levelColor(m.level[0])), bar(c, y, w * m.level[1], 20, levelColor(m.level[1])),
    bar(c - 1, y - 3, 2, 26, COLORS.text), channel(0, m.clip[0], X0 + 6, y + 15), channel(1, m.clip[1], X0 + W - 6, y + 15),
    bar(c - w, 67, 2 * w, 3, COLORS.inset),
    `<circle cx="${(c + w * Math.max(-1, Math.min(1, m.balance))).toFixed(1)}" cy="68.5" r="4.5" fill="${COLORS.range}"/>`]);
}

/** LUFS from the loudness add-on: momentary big, short-term and integrated small. */
export function lufsSvg(m: { momentary: string; short: string; integrated: string }, f: MeterFrame): string {
  return meterDoc(f, [text(m.momentary, X0, 58, 28, COLORS.text), text("LUFS momentary", X0, 74, 11, COLORS.dim),
    text(`Short ${m.short}`, X0 + W, 47, 14, COLORS.text, "end"), text(`Int. ${m.integrated}`, X0 + W, 69, 14, COLORS.text, "end")]);
}

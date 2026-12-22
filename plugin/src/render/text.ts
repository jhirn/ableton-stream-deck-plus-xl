/**
 * Text as SVG. With Live's font loaded, text becomes outlines (Stream Deck can't load a font from a file);
 * without it, or for characters the font lacks, a plain <text> element in the system sans.
 */
import { readFileSync } from "node:fs";
import opentype, { type Font } from "opentype.js";

const FALLBACK = "Helvetica Neue, Helvetica, Arial, sans-serif";
let font: Font | null = null;
let cache = new Map<string, string>();

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
}

/** Load (or with null, unload) the font. Returns false when the file can't be used. */
export function loadFont(file: string | null): boolean {
  cache = new Map();
  font = null;
  if (!file) return true;
  try {
    const b = readFileSync(file);
    font = opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
    font.getAdvanceWidth("Ableton", 12);
    return true;
  } catch {
    font = null;
    return false;
  }
}

const covered = (s: string) => !!font && [...s].every((c) => font!.charToGlyph(c).index > 0);

export function textWidth(s: string, size: number): number {
  if (covered(s)) return font!.getAdvanceWidth(s, size);
  let w = 0;
  for (const ch of s) w += /[MW@%]/.test(ch) ? 0.88 : /[A-Z0-9#]/.test(ch) ? 0.64 : /[il.,:;|!' ]/.test(ch) ? 0.29 : 0.54;
  return w * size;
}

export function text(s: string, x: number, y: number, size: number, fill: string, anchor: "start" | "middle" | "end" = "start"): string {
  if (!s) return "";
  if (!covered(s)) {
    return `<text x="${x}" y="${y.toFixed(1)}" text-anchor="${anchor}" font-family="${FALLBACK}" font-size="${size}" fill="${fill}">${esc(s)}</text>`;
  }
  const key = `${size}|${s}`;
  let d = cache.get(key);
  if (d === undefined) {
    d = font!.getPath(s, 0, 0, size).toPathData(1);
    if (cache.size > 1500) cache.clear();
    cache.set(key, d);
  }
  const x0 = x - (anchor === "middle" ? 0.5 : anchor === "end" ? 1 : 0) * textWidth(s, size);
  return `<path transform="translate(${x0.toFixed(1)} ${y.toFixed(1)})" d="${d}" fill="${fill}"/>`;
}

/** Largest size ≤ max at which `s` fits `width`. */
export function fitSize(s: string, width: number, max: number, min = 10): number {
  let size = max;
  while (size > min && textWidth(s, size) > width) size -= 1;
  return size;
}

/** `s`, cut with "…" to fit `width` at `size`. */
export function ellipsize(s: string, width: number, size: number): string {
  if (textWidth(s, size) <= width) return s;
  let t = s;
  while (t.length > 1 && textWidth(t + "…", size) > width) t = t.slice(0, -1);
  return t.trimEnd() + "…";
}

/** Break a title into at most `maxLines` lines that fit `width` at a size ≥ 11. */
export function wrap(s: string, width: number, max: number, maxLines = 3): { lines: string[]; size: number } {
  const explicit = s.split("\n");
  if (explicit.length > 1) {
    const lines = explicit.slice(0, maxLines);
    return { lines, size: Math.min(...lines.map((l) => fitSize(l, width, max))) };
  }
  if (textWidth(s, max) <= width) return { lines: [s], size: max };
  const words = s.split(/\s+/);
  for (let size = max; size >= 11; size--) {
    const lines: string[] = [];
    let cur = "";
    for (const w of words) {
      const t = cur ? `${cur} ${w}` : w;
      if (textWidth(t, size) <= width || !cur) cur = t;
      else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    if (lines.length <= maxLines && lines.every((l) => textWidth(l, size) <= width)) return { lines, size };
  }
  return { lines: [ellipsize(s, width, 14)], size: 14 };
}

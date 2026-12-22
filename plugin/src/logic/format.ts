/** Display formatting (pure). */

/** Song time in beats -> "bar.beat.sixteenth" (1-based), for a time signature num/den. */
export function barsBeats(beats: number, num = 4, den = 4): string {
  const quarterPerBeat = 4 / den;
  const beatLen = quarterPerBeat;
  const barLen = num * beatLen;
  const t = Math.max(0, beats);
  const bar = Math.floor(t / barLen);
  const inBar = t - bar * barLen;
  const beat = Math.floor(inBar / beatLen + 1e-9);
  const six = Math.floor(((inBar - beat * beatLen) / beatLen) * 4 + 1e-9);
  return `${bar + 1}.${beat + 1}.${six + 1}`;
}

/** Length in beats -> "4 bars" / "2.1.0"-ish compact label. */
export function lengthLabel(beats: number, num = 4, den = 4): string {
  const barLen = num * (4 / den);
  const bars = beats / barLen;
  if (Math.abs(bars - Math.round(bars)) < 1e-6) {
    const n = Math.round(bars);
    return `${n} bar${n === 1 ? "" : "s"}`;
  }
  return `${+(beats).toFixed(2)} beats`;
}

export function tempoLabel(bpm: number): string {
  return `${bpm.toFixed(2)} BPM`;
}

/** Live's volume parameter: 0.85 = 0 dB, 0 = −inf. */
export const UNITY = 0.85;

export function isUnity(v: number): boolean {
  return Math.abs(v - UNITY) < 1e-3;
}

/** Normalize a value into 0..1 for arcs and bars. */
export function norm01(value: number, min: number, max: number): number {
  if (!(max > min)) return 0;
  return Math.max(0, Math.min(1, (value - min) / (max - min)));
}

/** Shorten a display string for a 200px strip. */
export function compact(s: string, max = 14): string {
  const t = s.trim();
  return t.length <= max ? t : t.slice(0, max - 1) + "…";
}

/** Live colour int (0xRRGGBB) -> "#rrggbb". */
export function liveColor(c: number | null | undefined, fallback = "#5b5b5b"): string {
  if (typeof c !== "number" || c < 0) return fallback;
  return "#" + (c & 0xffffff).toString(16).padStart(6, "0");
}

/** Ticks -> a fraction of a parameter's range. Holding the dial while turning makes steps finer. */
export function tickDelta(ticks: number, fine: boolean, coarseStep = 0.01, fineStep = 0.002): number {
  return ticks * (fine ? fineStep : coarseStep);
}

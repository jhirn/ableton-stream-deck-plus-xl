/**
 * dB scales. Volumes and output meters are drawn on the scale of Live's mixer (0 dB at about 90 % of the height,
 * wide steps near the top); sends on their own range, which ends at 0 dB.
 */
export interface Tick { pos: number; label?: string; /** 0 dB. */ major?: boolean }

/** Live's volume parameter → position on the mixer scale. Parameter values read from Live, positions measured. */
const POINTS: [param: number, pos: number, db: number][] = [
  [0, 0, -Infinity], [0.035, 0.077, -60], [0.104, 0.19, -48], [0.187, 0.325, -36], [0.302, 0.515, -24], [0.4, 0.61, -18],
  [0.55, 0.705, -12], [0.7, 0.8, -6], [0.85, 0.895, 0], [1, 1, 6]];

export function volumePos(param: number): number {
  const v = Math.max(0, Math.min(1, Number.isFinite(param) ? param : 0));
  for (let i = 1; i < POINTS.length; i++) {
    const [v0, p0] = POINTS[i - 1], [v1, p1] = POINTS[i];
    if (v <= v1) return p0 + ((v - v0) / (v1 - v0)) * (p1 - p0);
  }
  return 1;
}

/** dB → position on the mixer scale. */
export function dbPos(db: number): number {
  if (!(db > -70)) return 0;
  for (let i = 1; i < POINTS.length; i++) {
    const [, p0, d0] = POINTS[i - 1], [, p1, d1] = POINTS[i];
    const from = Math.max(d0, -70);
    if (db <= d1) return p0 + ((db - from) / (d1 - from)) * (p1 - p0);
  }
  return 1;
}

/** Live's output meter value (0..1) → dB: linear, −70 … +6 (measured against a limiter at a known ceiling). */
export const meterDb = (v: number): number => (v > 0 ? v * 76 - 70 : -Infinity);

export const ZERO_DB = 0.895, MINUS_12 = 0.705;

const LABELLED = new Set([0, -12, -24, -48]);
export const VOLUME_TICKS: Tick[] = POINTS.slice(1).map(([, pos, db]) =>
  ({ pos, label: LABELLED.has(db) ? String(Math.abs(db)) : undefined, major: db === 0 }));

/** A send's range is −inf … 0 dB: 0 dB is the right-hand end. */
export const SEND_TICKS: Tick[] = [
  { pos: 0, label: "–∞" }, { pos: 0.2 }, { pos: 0.4, label: "24" }, { pos: 0.55 }, { pos: 0.7, label: "12" }, { pos: 0.85, label: "6" },
  { pos: 1, label: "0", major: true }];

export const PAN_TICKS: Tick[] = [{ pos: 0, label: "L" }, { pos: 0.25 }, { pos: 0.5, label: "C", major: true }, { pos: 0.75 }, { pos: 1, label: "R" }];

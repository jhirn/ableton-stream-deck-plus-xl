/**
 * Meters from Live's output meter levels (pushed ~40 times a second). Live already smooths their fall, so levels are
 * shown as they come: anything added here only makes them lag. Pure: time is passed in.
 */
import { dbPos, meterDb } from "./scale.js";

export interface MeterSnapshot {
  /** Position on the mixer scale, per channel. */
  level: [number, number];
  /** Recent peak: stays for 1.5 s. */
  hold: [number, number];
  /** Highest level since the last reset, in dB (−∞ when silent), like the readout over Live's meters. */
  peak: number;
  /** The channel went over 0 dB since the last reset. */
  clip: [boolean, boolean];
  /** -1 (all left) .. 1 (all right), over about 0.3 s. */
  balance: number;
}

const BALANCE_TAU = 0.3, HOLD = 1.5;

export class MeterModel {
  private raw: [number, number] = [0, 0];
  private hold: [number, number] = [0, 0];
  private holdAt: [number, number] = [0, 0];
  private max: [number, number] = [0, 0];
  private avg: [number, number] = [0, 0];
  private t = -1;
  private playing = false;

  /** New levels from Live at time `now` (seconds). Starting playback starts a new peak reading. */
  update(left: number, right: number, now: number, playing = this.playing): void {
    if (playing && !this.playing) this.reset();
    this.playing = playing;
    this.advance(now);
    this.raw = [clamp(left), clamp(right)];
    for (const c of [0, 1] as const) {
      if (this.raw[c] >= this.hold[c]) { this.hold[c] = this.raw[c]; this.holdAt[c] = now; }
      this.max[c] = Math.max(this.max[c], this.raw[c]);
    }
  }

  private advance(now: number): void {
    const dt = this.t < 0 ? 0 : Math.max(0, now - this.t);
    this.t = now;
    const k = 1 - Math.exp(-dt / BALANCE_TAU);
    for (const c of [0, 1] as const) {
      this.avg[c] += (this.raw[c] - this.avg[c]) * k;
      if (now - this.holdAt[c] > HOLD) this.hold[c] = this.raw[c];
    }
  }

  snapshot(now: number): MeterSnapshot {
    this.advance(now);
    const pos = (v: [number, number]): [number, number] => [dbPos(meterDb(v[0])), dbPos(meterDb(v[1]))];
    const sum = this.avg[0] + this.avg[1];
    return { level: pos(this.raw), hold: pos(this.hold), peak: meterDb(Math.max(...this.max)),
      clip: [meterDb(this.max[0]) > 0, meterDb(this.max[1]) > 0],
      balance: sum > 1e-3 ? (this.avg[1] - this.avg[0]) / sum : 0 };
  }

  /** Changes without new data from Live: a held peak waits to drop, or the balance settles. */
  active(): boolean {
    return ([0, 1] as const).some((c) => this.hold[c] > this.raw[c] || Math.abs(this.avg[c] - this.raw[c]) > 1e-3);
  }

  reset(): void {
    this.hold = [...this.raw];
    this.max = [...this.raw];
  }
}

export const peakLabel = (db: number): string => (db > -69.5 ? db.toFixed(1) : "–∞");

function clamp(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

export type MeterView = "peak" | "stereo" | "lufs";

/** Views on offer: LUFS only when the loudness add-on is on the Main track. */
export function meterViews(loudnessPresent: boolean, wanted?: string[]): MeterView[] {
  const all: MeterView[] = ["peak", "stereo", ...(loudnessPresent ? ["lufs" as const] : [])];
  const list = wanted?.length ? all.filter((v) => wanted.includes(v)) : all;
  return list.length ? list : ["peak"];
}

export function lufsLabel(v: number | null | undefined): string {
  return typeof v === "number" && Number.isFinite(v) && v > -70 ? v.toFixed(1) : "–∞";
}

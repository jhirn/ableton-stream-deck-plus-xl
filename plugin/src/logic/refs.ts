/** Track targets in action settings: "selected" | "slot:N" | "t:N" | "r:N" | "m". */
import { slotTrack } from "./block.js";

export type TrackTarget = string;
export type Ref = string; // "t:N" | "r:N" | "m"

export interface RefContext {
  selected: Ref | null;
  offset: number;
  nTracks: number;
  nReturns: number;
}

export function slotOf(target: TrackTarget | undefined): number | null {
  const m = /^slot:(\d+)$/.exec(target ?? "");
  return m ? Number(m[1]) : null;
}

export function resolveTarget(target: TrackTarget | undefined, ctx: RefContext): Ref | null {
  const t = (target ?? "selected").trim();
  if (t === "selected") return ctx.selected;
  if (t === "m" || t === "main" || t === "master") return "m";
  const slot = slotOf(t);
  if (slot !== null) {
    const i = slotTrack(ctx.offset, slot, ctx.nTracks);
    return i === null ? null : `t:${i}`;
  }
  let m = /^t:(\d+)$/.exec(t);
  if (m) return Number(m[1]) < ctx.nTracks ? t : null;
  m = /^(?:r|return):(\d+)$/.exec(t);
  if (m) return Number(m[1]) < ctx.nReturns ? `r:${m[1]}` : null;
  return null;
}

export function kindOf(ref: Ref): "track" | "return" | "master" {
  return ref === "m" ? "master" : ref.startsWith("r:") ? "return" : "track";
}

export function indexOf(ref: Ref): number {
  return ref === "m" ? 0 : Number(ref.slice(2));
}

/** "A".."L" for return tracks. */
export function returnLetter(i: number): string {
  return String.fromCharCode(65 + (i % 26));
}

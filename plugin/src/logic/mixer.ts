/** Mixer dial controls: Volume → Pan → Send A → Send B → … (as many sends as the Set has). */
import type { Ref } from "./refs.js";
import { kindOf, returnLetter } from "./refs.js";

export type Control = "volume" | "panning" | `send:${number}` | "cue_volume";

export function controlsFor(ref: Ref | null, nSends: number, wanted?: string[]): Control[] {
  const kind = ref ? kindOf(ref) : "track";
  const base: Control[] = ["volume", "panning"];
  if (kind !== "master") for (let i = 0; i < nSends; i++) base.push(`send:${i}`);
  if (!wanted || wanted.length === 0) return base;
  return base.filter((c) => wanted.includes(c) || (c.startsWith("send:") && wanted.includes("sends")));
}

export function controlLabel(c: Control): string {
  if (c === "volume") return "Volume";
  if (c === "panning") return "Pan";
  if (c === "cue_volume") return "Cue";
  return `Send ${returnLetter(Number(c.slice(5)))}`;
}

export function nextControl(list: Control[], current: Control): Control {
  if (list.length === 0) return "volume";
  const i = list.indexOf(current);
  return list[(i + 1) % list.length];
}

/** OSC prop + extra args for a control. */
export function controlProp(c: Control): { prop: string; extra: number[] } {
  if (c.startsWith("send:")) return { prop: "send", extra: [Number(c.slice(5))] };
  return { prop: c, extra: [] };
}

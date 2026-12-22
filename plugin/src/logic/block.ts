/**
 * The Mixer's track block: `width` adjacent tracks starting at `offset`. Width is the number of track
 * columns on the deck (highest slot + 1); the offset never scrolls past the last track, so no slot is empty
 * unless the Set has fewer tracks than the block.
 */
export function blockWidth(slots: Iterable<number>, fallback = 6): number {
  let max = -1;
  for (const s of slots) if (s > max) max = s;
  return max < 0 ? fallback : max + 1;
}

export function clampOffset(offset: number, width: number, nTracks: number): number {
  return Math.max(0, Math.min(offset, Math.max(0, nTracks - width)));
}

/** Move by `delta` tracks ("block" = a whole block). */
export function moveOffset(offset: number, delta: number | "block" | "-block", width: number, nTracks: number): number {
  const d = delta === "block" ? width : delta === "-block" ? -width : delta;
  return clampOffset(offset + d, width, nTracks);
}

export function slotTrack(offset: number, slot: number, nTracks: number): number | null {
  const i = offset + slot;
  return i >= 0 && i < nTracks ? i : null;
}

/** "1–6" (1-based, inclusive) for the bank keys. */
export function rangeLabel(offset: number, width: number, nTracks: number): string {
  if (nTracks === 0) return "–";
  const last = Math.min(nTracks, offset + width);
  return last - offset <= 1 ? `${offset + 1}` : `${offset + 1}–${last}`;
}

export function canMove(offset: number, delta: number, width: number, nTracks: number): boolean {
  return clampOffset(offset + delta, width, nTracks) !== offset;
}

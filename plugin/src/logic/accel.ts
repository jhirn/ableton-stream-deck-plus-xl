/**
 * Dial acceleration. Stream Deck reports clicks only, so the speed comes from the clicks of the last moment. Up to
 * SLOW clicks a second every click is one step, exactly; faster turns count each click several times, always whole
 * steps, so the target stays on the grid. Turning back or slowing down is exact again at once.
 */
const WINDOW = 150, SLOW = 13, CURVE = 1.5;       // ms, clicks/s, exponent

export class Accelerator {
  /** `gain`: clicks a second above SLOW that add a step (lower = stronger); `max`: steps per click at most. */
  constructor(private readonly gain = 6, private readonly max = 32) {}

  /** For levels: gentler, so a quick spin crosses the fader without leaping to the top. */
  static level(): Accelerator { return new Accelerator(12, 8); }

  private recent: { t: number; n: number }[] = [];

  /** Steps to move for `ticks` clicks at time `now` (ms). */
  steps(ticks: number, now = performance.now()): number {
    this.recent = this.recent.filter((r) => now - r.t < WINDOW && Math.sign(r.n) === Math.sign(ticks));
    this.recent.push({ t: now, n: ticks });
    const speed = this.recent.reduce((sum, r) => sum + Math.abs(r.n), 0) * 1000 / WINDOW;
    return ticks * Math.min(this.max, 1 + Math.round((Math.max(0, speed - SLOW) / this.gain) ** CURVE));
  }
}

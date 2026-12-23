/**
 * Press / double-press / long-press on one key or dial, decided in the plugin (Stream Deck only sends
 * down/up). A single press waits for the double-press window only when a double action exists.
 */
export type Gesture = "press" | "double" | "long";

export interface GestureOptions {
  doubleMs?: number;
  longMs?: number;
  hasDouble?: boolean;
  hasLong?: boolean;
  /** Report a long press when it is let go, not while held: on a dial it may still become press-and-turn. */
  longOnRelease?: boolean;
  setTimeout?: (cb: () => void, ms: number) => unknown;
  clearTimeout?: (h: unknown) => void;
}

export class GestureDetector {
  private longTimer: unknown;
  private doubleTimer: unknown;
  private longFired = false;
  private longDue = false;
  private waitingSecond = false;
  private readonly o: Required<GestureOptions>;

  constructor(private readonly onGesture: (g: Gesture) => void, opts: GestureOptions = {}) {
    this.o = {
      doubleMs: opts.doubleMs ?? 280,
      longMs: opts.longMs ?? 500,
      hasDouble: opts.hasDouble ?? true,
      hasLong: opts.hasLong ?? true,
      longOnRelease: opts.longOnRelease ?? false,
      setTimeout: opts.setTimeout ?? ((cb, ms) => setTimeout(cb, ms)),
      clearTimeout: opts.clearTimeout ?? ((h) => clearTimeout(h as NodeJS.Timeout)),
    };
  }

  configure(hasDouble: boolean, hasLong: boolean): void {
    this.o.hasDouble = hasDouble;
    this.o.hasLong = hasLong;
  }

  down(): void {
    this.longFired = this.longDue = false;
    if (this.o.hasLong) {
      this.longTimer = this.o.setTimeout(() => {
        this.longTimer = undefined;
        this.longFired = true;
        if (this.waitingSecond) this.cancelDouble();
        if (this.o.longOnRelease) this.longDue = true;
        else this.onGesture("long");
      }, this.o.longMs);
    }
  }

  up(): void {
    if (this.longTimer !== undefined) {
      this.o.clearTimeout(this.longTimer);
      this.longTimer = undefined;
    }
    if (this.longFired) {
      const due = this.longDue;
      this.longFired = this.longDue = false;
      if (due) this.onGesture("long");
      return;
    }
    if (!this.o.hasDouble) {
      this.onGesture("press");
      return;
    }
    if (this.waitingSecond) {
      this.cancelDouble();
      this.onGesture("double");
      return;
    }
    this.waitingSecond = true;
    this.doubleTimer = this.o.setTimeout(() => {
      this.waitingSecond = false;
      this.doubleTimer = undefined;
      this.onGesture("press");
    }, this.o.doubleMs);
  }

  /** A touch-strip tap is a complete down+up. */
  tap(): void {
    this.down();
    this.up();
  }

  /** Forget the current press (e.g. the dial was turned while held). */
  cancel(): void {
    if (this.longTimer !== undefined) this.o.clearTimeout(this.longTimer);
    this.longTimer = undefined;
    this.longFired = this.longDue = false;
  }

  /** Stop waiting for a second press: the first one counts now. */
  settle(): void {
    if (!this.waitingSecond) return;
    this.cancelDouble();
    this.onGesture("press");
  }

  dispose(): void {
    if (this.longTimer !== undefined) this.o.clearTimeout(this.longTimer);
    this.cancelDouble();
  }

  private cancelDouble(): void {
    if (this.doubleTimer !== undefined) this.o.clearTimeout(this.doubleTimer);
    this.doubleTimer = undefined;
    this.waitingSecond = false;
  }
}

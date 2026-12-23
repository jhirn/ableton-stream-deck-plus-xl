/**
 * Scrolls Live's Arrangement. The Live API has no call for it, so this sends Live's window the same scroll events a
 * trackpad would: straight to Live, without moving the pointer or bringing Live forward. macOS wants a
 * permission for Stream Deck for that, also where the keystrokes (sent by System Events) work without it: Accessibility,
 * or from macOS 27.3 "System & App Protection Override", where Live alone is enough. The first turn makes macOS ask for it.
 *
 * One small script stays open while in use, so a turn of the dial doesn't wait for a program to start.
 */
import { spawn, type ChildProcess } from "node:child_process";

/** Reads "dx dy" lines (points); answers "ok" or "denied" (macOS doesn't allow it) once, with what macOS says about
 *  each permission, for the log. A turn makes macOS show its request; "0 0" only looks. */
export const SCROLL_SCRIPT = `
ObjC.import("Cocoa");
ObjC.bindFunction("CGPreflightPostEventAccess", ["bool", []]);
ObjC.bindFunction("AXIsProcessTrustedWithOptions", ["bool", ["id"]]);
ObjC.bindFunction("CGEventCreateScrollWheelEvent2", ["void *", ["void *", "int", "unsigned int", "int", "int", "int"]]);
// Points as their two numbers: the bridge turns a CGPoint into NaN. The second call isn't in Apple's headers, but events
// sent to one app don't get their place in the window from macOS, and Live ignores a scroll without it.
ObjC.bindFunction("CGEventSetLocation", ["void", ["void *", "double", "double"]]);
ObjC.bindFunction("CGEventSetWindowLocation", ["void", ["void *", "double", "double"]]);
ObjC.bindFunction("CGEventSetIntegerValueField", ["void", ["void *", "int", "long long"]]);
ObjC.bindFunction("CGEventPostToPid", ["void", ["int", "void *"]]);
ObjC.bindFunction("CFRelease", ["void", ["void *"]]);
const say = (s) => $.NSFileHandle.fileHandleWithStandardOutput.writeData($(s + "\\n").dataUsingEncoding(4));

// May we control Live? From macOS 27.3 this can be allowed for one app, and then sending events in general still counts
// as refused. Before that the target is ignored: the answer is for all apps.
const LIVE = "com.ableton.live";
const forLive = (ask) => $.AXIsProcessTrustedWithOptions(
  $({ AXTrustedCheckOptionTargetBundleIdentifier: LIVE, AXTrustedCheckOptionPrompt: ask }));

// Live's largest window, and a point over the tracks: below the overview and ruler, between browser and track headers
let found = null, at = 0;
function target() {
  if (found && Date.now() - at < 2000) return found;
  at = Date.now();
  found = null;
  const app = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(LIVE);
  if (!app.count) return null;
  const pid = app.objectAtIndex(0).processIdentifier;
  const area = (w) => w.kCGWindowBounds.Width * w.kCGWindowBounds.Height;
  const w = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(17, 0)))
    .filter((w) => w.kCGWindowOwnerPID === pid && w.kCGWindowLayer === 0).sort((a, b) => area(b) - area(a))[0];
  if (!w) return null;
  const b = w.kCGWindowBounds;
  found = { pid, id: w.kCGWindowNumber, left: b.X, top: b.Y, x: b.X + b.Width / 2, y: b.Y + Math.min(220, b.Height / 3) };
  return found;
}

function scroll(dx, dy) {
  const t = target();
  if (!t) return;
  const e = $.CGEventCreateScrollWheelEvent2(null, 0, 2, -dy, -dx, 0);
  $.CGEventSetLocation(e, t.x, t.y);
  $.CGEventSetWindowLocation(e, t.x - t.left, t.y - t.top);
  $.CGEventSetIntegerValueField(e, 51, t.id);          // the window it is for (91/92 don't stick on scroll events)
  $.CGEventPostToPid(t.pid, e);
  $.CFRelease(e);
}

function run() {
  const input = $.NSFileHandle.fileHandleWithStandardInput;
  let told = false;
  for (;;) {
    const d = input.availableData;
    if (Number(d.length) === 0) return;                    // the plugin closed it or is gone
    let dx = 0, dy = 0;
    for (const l of $.NSString.alloc.initWithDataEncoding(d, 4).js.trim().split("\\n")) {
      const [x, y] = l.split(" ").map(Number);
      dx += x || 0; dy += y || 0;
    }
    const any = $.CGPreflightPostEventAccess(), ok = any || forLive(!told && !!(dx || dy));
    if (!told) say(ok ? "ok (" + (any ? "all apps" : "Live only") + ")" : "denied");
    told = true;
    if (ok && (dx || dy)) scroll(dx, dy);
  }
}
`;

const IDLE_MS = 60_000;
const ASK_AGAIN_MS = 10_000;

export class Scroller {
  /** macOS refused the last scroll. */
  denied = false;
  private child: ChildProcess | null = null;
  private answer = "";
  private asked = 0;
  private idle: NodeJS.Timeout | undefined;

  constructor(private readonly log: (m: string) => void, private readonly changed: () => void = () => {}) {}

  /** Positive = later in the song / further down. */
  scroll(dx: number, dy: number): void {
    const c = this.child ?? this.start();
    c.stdin?.write(`${Math.round(dx)} ${Math.round(dy)}\n`);
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), IDLE_MS);
    this.idle.unref?.();
  }

  /** While refused: ask again now and then, so it works as soon as it's allowed. */
  askAgain(): void {
    if (Date.now() - this.asked < ASK_AGAIN_MS) return;
    this.asked = Date.now();
    this.scroll(0, 0);
  }

  stop(): void {
    this.child?.stdin?.end();
    this.child = null;
  }

  private start(): ChildProcess {
    const c = spawn("osascript", ["-l", "JavaScript", "-e", SCROLL_SCRIPT], { stdio: ["pipe", "pipe", "pipe"] });
    const gone = () => { if (this.child === c) this.child = null; };
    c.stdout?.on("data", (d) => {
      const answer = String(d).trim(), denied = answer.includes("denied");
      if (denied && this.child === c) this.stop();       // a new one asks again
      if (answer === this.answer) return;
      this.answer = answer;
      this.denied = denied;
      this.asked = Date.now();
      this.log(denied ? "scrolling needs a macOS permission for Stream Deck; the dial zooms instead" : `scrolling allowed: ${answer}`);
      this.changed();
    });
    c.stderr?.on("data", (d) => this.log(`scroll: ${String(d).trim()}`));
    c.stdin?.on("error", gone);
    c.on("error", (e) => { this.log(`scroll: ${e.message}`); gone(); });
    c.on("exit", gone);
    this.child = c;
    return c;
  }
}

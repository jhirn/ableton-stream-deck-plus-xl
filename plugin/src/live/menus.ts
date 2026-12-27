/**
 * Live's own menus, for what has no API and no default shortcut (Freeze, Second Window, Zoom, Computer MIDI Keyboard):
 * clicks items and reads their checkmarks. English menu names; same macOS permission as keystrokes.
 *
 * One small script stays open while in use and remembers which menu an item is in: starting one per press, and trying
 * every menu each time, is slow enough to feel.
 */
import { spawn, type ChildProcess } from "node:child_process";

/** Reads lines "id click|check name|name..." where a name is "Item" or "Submenu>Item"; answers "id result ms". Click
 *  takes the first name found and brings Live forward; check doesn't. */
export const MENU_SCRIPT = `
ObjC.import("Foundation");
const events = Application("System Events");
const say = (s) => $.NSFileHandle.fileHandleWithStandardOutput.writeData($(s + "\\n").dataUsingEncoding(4));
let live = null, bars = [];
const where = {};
function find() {
  const names = events.applicationProcesses.whose({ bundleIdentifier: "com.ableton.live" }).name();
  live = names.length ? events.applicationProcesses.byName(names[0]) : null;
  bars = live ? live.menuBars[0].menuBarItems.name() : [];
}
function first(names, use) {
  if (!live) find();
  for (const name of names) {
    for (const bar of [where[name], ...bars.filter((b) => b !== where[name])]) {
      if (!bar) continue;
      try {
        const r = use(name.split(">").reduce((at, n) => at.menus[0].menuItems.byName(n), live.menuBars[0].menuBarItems.byName(bar)));
        where[name] = bar;
        return r;
      } catch (e) {}
    }
  }
  live = null;                                             // not there, or Live was restarted: look afresh next time
  return "missing";
}
const click = (item) => { item.click(); return "ok"; };
const check = (item) => (item.attributes.byName("AXMenuItemMarkChar").value() ? "on" : "off");

function run() {
  const input = $.NSFileHandle.fileHandleWithStandardInput;
  let rest = "";
  for (;;) {
    const d = input.availableData;
    if (Number(d.length) === 0) return;                    // the plugin closed it or is gone
    const lines = (rest + $.NSString.alloc.initWithDataEncoding(d, 4).js).split("\\n");
    rest = lines.pop();
    for (const l of lines) {
      const [, id, what, names] = l.match(/^(\\d+) (\\w+) (.*)$/), t = Date.now();
      let r;
      try {
        if (!live) find();
        if (what === "click" && live && !live.frontmost()) live.frontmost = true;
        r = first(names.split("|"), what === "click" ? click : check);
      } catch (e) {
        live = null;
        r = "error:" + String(e.message || e).replace(/\\s+/g, "_");
      }
      say(id + " " + r + " " + (Date.now() - t));
    }
  }
}
`;

const IDLE_MS = 60_000;
const TIMEOUT_MS = 5_000;

export class Menus {
  private child: ChildProcess | null = null;
  private waiting = new Map<number, (r: string) => void>();
  private id = 0;
  private idle: NodeJS.Timeout | undefined;
  private told = new Set<string>();

  constructor(private readonly log: (m: string) => void) {}

  /** Click the first of `names` found in any of Live's menus. */
  async click(names: string[]): Promise<boolean> {
    const r = await this.ask("click", names);
    if (r === "missing") this.log(`menu item not found: ${names.join(" / ")}`);
    return r === "ok";
  }

  /** Whether the item has a checkmark; null if that can't be read. */
  async checked(name: string): Promise<boolean | null> {
    const r = await this.ask("check", [name]);
    return r === "on" ? true : r === "off" ? false : null;
  }

  stop(): void {
    clearTimeout(this.idle);
    this.child?.stdin?.end();
    this.child = null;
    for (const done of this.waiting.values()) done("stopped");
    this.waiting.clear();
  }

  private ask(what: "click" | "check", names: string[]): Promise<string> {
    const c = this.child ?? this.start(), id = ++this.id;
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), IDLE_MS);
    this.idle.unref?.();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {                      // Live is busy or shows a dialog: start over next time
        c.kill();
        if (this.child === c) this.stop();
      }, TIMEOUT_MS);
      timer.unref?.();
      this.waiting.set(id, (r) => { clearTimeout(timer); resolve(r); });
      c.stdin?.write(`${id} ${what} ${names.join("|")}\n`);
    });
  }

  private start(): ChildProcess {
    const c = spawn("osascript", ["-l", "JavaScript", "-e", MENU_SCRIPT], { stdio: ["pipe", "pipe", "pipe"] });
    const gone = () => { if (this.child === c) this.stop(); };
    let rest = "";
    c.stdout?.on("data", (d) => {
      const lines = (rest + String(d)).split("\n");
      rest = lines.pop() ?? "";
      for (const l of lines) {
        const [id, r, ms] = l.split(" ");
        this.once(r.startsWith("error") ? `menus: ${r} (macOS permission for Stream Deck?)` : `menus: ${r}`, ` in ${ms} ms`);
        this.waiting.get(Number(id))?.(r);
        this.waiting.delete(Number(id));
      }
    });
    c.stderr?.on("data", (d) => this.once(`menus: ${String(d).trim()}`));
    c.stdin?.on("error", gone);
    c.on("error", (e) => { this.once(`menus: ${e.message}`); gone(); });
    c.on("exit", gone);
    this.child = c;
    return c;
  }

  /** The poll repeats every 2 s; the log needs each kind of answer once. */
  private once(m: string, more = ""): void {
    if (this.told.has(m)) return;
    this.told.add(m);
    this.log(m + more);
  }
}

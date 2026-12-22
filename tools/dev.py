#!/usr/bin/env python3
"""Dev loop for the Live control surface and the Stream Deck plugin. No Live restarts.

  python3 tools/dev.py               watch: save a file -> it is checked, installed and reloaded in the running Live
                                     (plugin sources: rebuilt, and the plugin restarted); script errors show here
  python3 tools/dev.py push          the same, once
  python3 tools/dev.py run 'song.tempo'      evaluate Python inside Live and print the result
  python3 tools/dev.py run -f probe.py       run a file inside Live (print() output comes back)

`run` gives you: song, app, Live, h (our handler). Needs one `push` first: the /live/ext/dev/run handler only exists
while the installed script has a dev/ folder, which this tool creates and the released script never has.

Still needs a Live restart: changes to manager.py, osc_server.py, pythonosc/ or __init__.py.
"""
import argparse, os, pathlib, shutil, signal, socket, subprocess, sys, time

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC, PLUGIN = ROOT / "live/AbletonOSC", ROOT / "plugin"
DEST = pathlib.Path(os.environ.get("LIVEDECK_DIR") or
                    "~/Music/Ableton/User Library/Remote Scripts/LiveDeck").expanduser()
LOG = DEST / "logs/abletonosc.log"
SKIP = {"logs", "__pycache__", "tests", "client", "dev", "run-console.py", ".gitignore", "CONTRIBUTING.md"}
RESTART = {"manager.py", "__init__.py", "abletonosc/osc_server.py"}


def osc(address):
    pad = lambda b: b + b"\0" * (4 - len(b) % 4)
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:    # any free port: 11001 belongs to the plugin
        s.sendto(pad(address.encode()) + pad(b","), ("127.0.0.1", 11000))


def script_files():
    return [p for p in SRC.rglob("*") if p.is_file() and p.suffix != ".pyc"
            and not SKIP & set(p.relative_to(SRC).parts)]


def changed_files():
    out = []
    for p in script_files():
        d = DEST / p.relative_to(SRC)
        if not d.exists() or d.read_bytes() != p.read_bytes():
            out.append(p)
    return out


def syntax_errors(files):
    """Checked before installing: a broken file never reaches Live."""
    bad = []
    for p in files:
        if p.suffix == ".py":
            try:
                compile(p.read_text(), str(p.relative_to(ROOT)), "exec")
            except SyntaxError as e:
                bad.append("%s:%s: %s" % (p.relative_to(ROOT), e.lineno, e.msg))
    return bad


def push_script(force=False):
    files = changed_files()
    if not files and not force:
        return
    bad = syntax_errors(files)
    if bad:
        print("not installed:\n  " + "\n  ".join(bad), flush=True)
        return
    for p in files:
        d = DEST / p.relative_to(SRC)
        d.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(p, d)
    (DEST / "dev").mkdir(parents=True, exist_ok=True)
    osc("/live/api/reload")
    names = [str(p.relative_to(SRC)) for p in files]
    print("reloaded in Live: %s" % (", ".join(names) or "(no changes)"), flush=True)
    need = [n for n in names if n in RESTART or n.startswith("pythonosc/")]
    if need:
        print("  restart Live for: " + ", ".join(need), flush=True)


def push_plugin():
    r = subprocess.run(["npm", "run", "--silent", "build"], cwd=PLUGIN, capture_output=True, text=True)
    if r.returncode:
        print("plugin build failed:\n" + r.stderr[-2000:], flush=True)
        return
    # `streamdeck restart` doesn't replace the process; ending it does (Stream Deck starts it again)
    pids = subprocess.run(["lsof", "-nP", "-iUDP@127.0.0.1:11001", "-t"], capture_output=True, text=True).stdout.split()
    for pid in pids:
        cmd = subprocess.run(["ps", "-o", "command=", "-p", pid], capture_output=True, text=True).stdout
        if "io.github.livedeck" in cmd:
            os.kill(int(pid), signal.SIGTERM)
    print("plugin rebuilt and restarted", flush=True)


def stamp(files):
    return {p: p.stat().st_mtime_ns for p in files if p.exists()}


def watch():
    plugin_files = lambda: stamp((PLUGIN / "src").rglob("*.ts"))
    push_script(force=True)
    seen = plugin_files()
    log = LOG.open(errors="replace") if LOG.exists() else None
    if log:
        log.seek(0, 2)
    print("watching live/AbletonOSC and plugin/src (Ctrl-C to stop)", flush=True)
    last_bad = None
    while True:
        time.sleep(0.4)
        files = changed_files()
        now = stamp(files)
        if files and now != last_bad:
            push_script()
            last_bad = now                     # a file that didn't compile waits for its next save
        cur = plugin_files()
        if cur != seen:
            seen = cur
            push_plugin()
        if log:
            for line in log:
                if "[ERROR]" in line or "[WARNING]" in line or line.startswith(("Traceback", "  ")):
                    print("  live | " + line.rstrip(), flush=True)


def run(code):
    dev = DEST / "dev"
    if not dev.is_dir():
        sys.exit("run `python3 tools/dev.py push` first")
    out = dev / "out.txt"
    out.unlink(missing_ok=True)
    (dev / "run.py").write_text(code)
    osc("/live/ext/dev/run")
    end = time.time() + 5
    while time.time() < end:
        if out.exists():
            print(out.read_text(), end="")
            return
        time.sleep(0.05)
    sys.exit("no answer from Live (is it running, with LiveDeck as a control surface?)")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", nargs="?", default="watch", choices=["watch", "push", "run"])
    ap.add_argument("code", nargs="?")
    ap.add_argument("-f", "--file")
    a = ap.parse_args()
    if a.cmd == "push":
        push_script(force=True)
    elif a.cmd == "run":
        code = pathlib.Path(a.file).read_text() if a.file else a.code
        if not code:
            ap.error("run needs code or -f FILE")
        run(code)
    else:
        try:
            watch()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()

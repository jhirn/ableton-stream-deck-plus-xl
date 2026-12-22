#!/usr/bin/env python3
"""Install build/profile/LiveDeck.sdProfile into Stream Deck: quit it, back up every profile, swap ours in, start it again.

  python3 tools/install_profile.py [--device '@(1)[4057/198/SERIAL]']

If keys were moved or changed on the deck since the last install, it lists them and stops (--force overwrites them).
`--diff` only lists them.

The build leaves the device id empty (it is also the published profile). An installed copy must name the deck, or
Stream Deck keeps the profile without showing it on any device; it is taken from the copy being replaced.
"""
import argparse, json, pathlib, shutil, subprocess, sys, time

ROOT = pathlib.Path(__file__).resolve().parent.parent
SD = pathlib.Path.home() / "Library/Application Support/com.elgato.StreamDeck/ProfilesV3"
NAME = "7A1D0DEC-0000-4C0D-8000-11FEDEC0FFEE.sdProfile"
running = lambda: subprocess.run(["pgrep", "-x", "Stream Deck"], capture_output=True).returncode == 0


def device_id(manifest):
    uid = json.loads(manifest.read_text()).get("Device", {}).get("UUID", "") if manifest.exists() else ""
    return uid if uid.startswith("@(") and not uid.endswith("[]") else ""


SNAPSHOT = ROOT / "build/installed.json"


def layout(profile):
    """{"Page | dial or key | col,row": what it does}. Folders are named by the key that opens them ("Track > 6,3"):
    Stream Deck gives them new ids when it loads a profile."""
    def what(a):
        inner = [what(x) for g in a.get("Actions") or [] for x in (g.get("Actions") or [])]
        return [a["UUID"], {k: v for k, v in (a.get("Settings") or {}).items() if not is_folder(a)}, inner]
    is_folder = lambda a: a["UUID"].endswith("profile.openchild")
    files = {m.parent.name.upper(): m for m in (profile / "Profiles").glob("*/manifest.json")}
    pages = json.loads((profile / "manifest.json").read_text())["Pages"]["Pages"]
    todo = list(zip(("Main", "Mixer", "Device", "Track", "Clips", "Returns", "Color", "Rename"), pages))
    out, seen = {}, set()
    while todo:
        page, pid = todo.pop()
        if pid.upper() in seen or pid.upper() not in files:
            continue
        seen.add(pid.upper())
        for c in json.loads(files[pid.upper()].read_text())["Controllers"]:
            for pos, a in (c.get("Actions") or {}).items():
                out[f"{page} | {'dial' if c['Type'] == 'Encoder' else 'key'} | {pos}"] = what(a)
                if is_folder(a):
                    todo.append((f"{page} > {pos}", a["Settings"]["ProfileUUID"]))
    return out


def hand_edits(profile):
    """Lines describing what changed on the deck since we installed it."""
    if not SNAPSHOT.exists() or not (profile / "manifest.json").exists():
        return []
    then, now = json.loads(SNAPSHOT.read_text()), json.loads(json.dumps(layout(profile)))
    show = lambda a: "empty" if a is None else f"{a[0].split('.')[-1]} {json.dumps(a[1])}"
    return [f"{k}: {show(then.get(k))} -> {show(now.get(k))}" for k in sorted({*then, *now}) if then.get(k) != now.get(k)]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--device")
    ap.add_argument("--backups", type=pathlib.Path, default=ROOT / "build/backup")
    ap.add_argument("--diff", action="store_true", help="list changes made on the deck, install nothing")
    ap.add_argument("--check", action="store_true", help="like --diff, but fail if there are changes")
    ap.add_argument("--force", action="store_true", help="install even if that overwrites them")
    a = ap.parse_args()
    edits = hand_edits(SD / NAME)
    if a.diff or a.check or (edits and not a.force):
        print("\n".join(edits) or "no changes on the deck since the last install")
        sys.exit("changed on the deck: nothing installed (--force overwrites)" if edits and not a.diff else 0)
    src, dest = ROOT / "build/profile/LiveDeck.sdProfile", SD / NAME
    if not (src / "manifest.json").exists():
        sys.exit("build it first: python3 tools/build_profile.py")
    device = a.device or device_id(dest / "manifest.json")
    if not device:
        sys.exit("no deck known: pass --device (see Device.UUID in another profile's manifest.json)")
    subprocess.run(["osascript", "-e", 'quit app "Elgato Stream Deck"'], capture_output=True)   # reports -128, quits anyway
    for _ in range(20):
        if not running():
            break
        time.sleep(1)
    else:
        sys.exit("Stream Deck is still running; nothing changed")
    backup = a.backups / time.strftime("ProfilesV3-%Y%m%d-%H%M%S")
    shutil.copytree(SD, backup)
    shutil.rmtree(dest, ignore_errors=True)
    shutil.copytree(src, dest)
    mf = dest / "manifest.json"
    doc = json.loads(mf.read_text())
    doc["Device"]["UUID"] = device
    mf.write_text(json.dumps(doc))
    subprocess.run(["open", "-a", "Elgato Stream Deck"], check=True)
    # Stream Deck rewrites the profile as it loads (new folder ids, a second key opening the same folder is dropped),
    # so remember what it made of it: that is what later edits are compared with.
    time.sleep(8)
    was, now = None, layout(dest)
    for _ in range(10):
        if was == now:
            break
        time.sleep(2)
        was, now = now, layout(dest)
    SNAPSHOT.write_text(json.dumps(now))
    print(f"installed for {device}; backup in {backup}")


if __name__ == "__main__":
    main()

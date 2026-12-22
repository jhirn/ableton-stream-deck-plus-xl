#!/usr/bin/env python3
"""Build the "Live Deck" Stream Deck profile from pages.py and folders.py. It never touches Stream Deck's own files.

    python3 tools/build_profile.py [--native-only] [--bundle]

  build/profile/LiveDeck.sdProfile/          the profile (pages + INSERT folders); install_profile.py installs it
  build/profile/Live Deck.streamDeckProfile  the same, zipped for import (double-click) or bundling
  --native-only   the published profile: loaders for Live's own devices, default colours, nothing from local.json
  --bundle        also put it in the plugin (implies --native-only)

Loader keys come from build/inventory.json: `python3 tools/inventory.py` (Live running). Without it, no INSERT folders.

Optional tools/local.json (not in git): {"home": {"device": "@(1)[...]", "profile": "<uuid>"}} makes MAIN on the Main
page switch to that profile. Both ids are in the manifest.json files under Stream Deck's ProfilesV3 folder.
"""
import argparse, json, pathlib, re, shutil, subprocess, sys, uuid, zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import folders, keys, pages  # noqa: E402

ROOT = keys.ROOT
OUT = ROOT / "build/profile"
PROFILE_NAME = "Live Deck"
PLUGIN_DIR = ROOT / "plugin/io.github.livedeck.sdPlugin"
LOCAL = ROOT / "tools/local.json"
MODEL = "20GBX9901"            # Stream Deck + XL


def read(path, default):
    return json.loads(path.read_text()) if path.exists() else default


def render_icons(models, default_theme=False):
    """KeyModels -> PNGs, in the colours of Live's current theme (or the default one, for publishing)."""
    spec, icons = OUT / "key-models.json", OUT / "icons"
    shutil.rmtree(icons, ignore_errors=True)
    spec.write_text(json.dumps(models))
    cmd = ["node", "--import", "tsx", "scripts/native-icons.ts", str(spec), str(icons)]
    subprocess.run(cmd + (["--default-theme"] if default_theme else []), cwd=ROOT / "plugin", check=True)


def write_page(folder, doc):
    folder.mkdir(parents=True)
    (folder / "Images").mkdir()
    text = json.dumps(doc)
    (folder / "manifest.json").write_text(text)
    for name in set(re.findall(r'"Image": "Images/([^"]+)"', text)):
        shutil.copy(OUT / "icons" / name, folder / "Images" / name)


def bundle(zip_path):
    (PLUGIN_DIR / "profiles").mkdir(exist_ok=True)
    shutil.copy(zip_path, PLUGIN_DIR / "profiles" / zip_path.name)
    mf = PLUGIN_DIR / "manifest.json"
    doc = json.loads(mf.read_text())
    doc["Profiles"] = [{"Name": f"profiles/{PROFILE_NAME}", "DeviceType": 13, "Readonly": False,
                        "DontAutoSwitchWhenInstalled": True, "AutoInstall": True}]
    mf.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")
    print(f"bundled into {PLUGIN_DIR / 'profiles' / zip_path.name}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--inventory", type=pathlib.Path, default=ROOT / "build/inventory.json")
    ap.add_argument("--native-only", action="store_true")
    ap.add_argument("--bundle", action="store_true")
    args = ap.parse_args()
    published = args.native_only or args.bundle
    home = None if published else read(LOCAL, {}).get("home")

    OUT.mkdir(parents=True, exist_ok=True)
    ids = {name: read(OUT / f"{name}.json", {}) for name in ("page-ids", "ids")}      # kept, so keys stay valid
    new_id = lambda kind: lambda key: ids[kind].setdefault(key, str(uuid.uuid4()).upper())
    page_id = new_id("page-ids")

    docs = {p: pages.build(p, home) for p in pages.NAMES}
    layers = {}
    if args.inventory.exists():
        layers = folders.build(docs, json.loads(args.inventory.read_text()), new_id("ids"), published)
    else:
        print(f"no inventory at {args.inventory}: INSERT folders skipped (python3 tools/inventory.py, with Live open)")
    page_ids, pinned = [page_id(pages.NAMES[p]) for p in docs], page_id("pinned")
    for name, d in ids.items():
        (OUT / f"{name}.json").write_text(json.dumps(d, indent=1))

    render_icons(keys.MODELS, published)
    prof = OUT / "LiveDeck.sdProfile"
    shutil.rmtree(prof, ignore_errors=True)
    everything = {**dict(zip(page_ids, docs.values())), pinned: keys.manifest({}), **layers}
    for pid, doc in everything.items():
        write_page(prof / "Profiles" / pid, doc)
    # InstalledByPluginUUID + PreconfiguredName tie the profile to the plugin: without them (a copy placed by hand)
    # Stream Deck refuses the plugin's page switches (COLOR, RENAME, double-tap to Track).
    (prof / "manifest.json").write_text(json.dumps({
        "Device": {"Model": MODEL, "UUID": ""}, "Name": PROFILE_NAME, "ReadOnly": False,
        "InstalledByPluginUUID": "io.github.livedeck", "PreconfiguredName": f"profiles/{PROFILE_NAME}",
        "Pages": {"Current": page_ids[0].lower(), "Default": pinned.lower(), "Pages": [p.lower() for p in page_ids]},
        "Version": "3.0"}))

    zip_path = OUT / f"{PROFILE_NAME}.streamDeckProfile"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(prof.rglob("*")):
            if f.is_file():
                z.write(f, f"{prof.name}/{f.relative_to(prof)}")
    n_keys = sum(len(d["Controllers"][0]["Actions"]) for d in everything.values())
    print(f"{prof}: {len(docs)} pages, {len(layers)} folder pages, {n_keys} keys")
    if args.bundle:
        bundle(zip_path)


if __name__ == "__main__":
    main()

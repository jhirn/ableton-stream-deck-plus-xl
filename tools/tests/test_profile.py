"""Tests for the profile layout (pages.py, folders.py) and the install guard.

Run: python3 -m unittest discover -s tools/tests
"""
import json, pathlib, sys, tempfile, unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import folders, keys, pages  # noqa: E402

HOME = {"device": "@(1)[1/2/TEST]", "profile": "home"}


def acts(doc, kind="Keypad"):
    return next(c for c in doc["Controllers"] if c["Type"] == kind)["Actions"]


def what(doc, kind="Keypad"):
    return {pos: (a["UUID"].split(".")[-1], a["Settings"]) for pos, a in acts(doc, kind).items()}


def opens(a):
    return a["Settings"]["ProfileUUID"].upper()


class Pages(unittest.TestCase):
    def test_mixer(self):
        doc = pages.build(pages.MIXER)
        k = what(doc)
        self.assertEqual(k["3,0"], ("track", {"fn": "monitor", "track": "slot:3"}))
        self.assertEqual([k[p][1]["dir"] for p in ("7,2", "8,2")], ["left", "right"])
        self.assertEqual(what(doc, "Encoder")["2,0"],
                         ("mixer-dial", {"track": "slot:2", "controls": ["volume", "panning", "sends"]}))

    def test_device(self):
        doc = pages.build(pages.DEVICE)
        k = what(doc)
        self.assertEqual([k[p][1] for p in ("0,1", "5,0", "6,0")],
                         [{"fn": "macros"}, {"fn": "plugin-window"}, {"fn": "hotswap"}])
        self.assertEqual((k["0,3"], k["4,2"]), (("bank", {"bank": 0}), ("device", {"fn": "slot", "slot": 4})))
        self.assertEqual(what(doc, "Encoder")["4,0"], ("param-dial", {"slot": 4}))

    def test_returns(self):
        d = what(pages.build(pages.RETURNS), "Encoder")
        self.assertEqual((d["0,0"][1]["track"], d["3,0"][0]), ("r:0", "main-cue-dial"))

    def test_track(self):
        k = what(pages.build(pages.TRACK))
        self.assertEqual(k["1,0"], ("track-edit", {"fn": "color-menu"}))
        self.assertEqual(k["2,0"], ("track-edit", {"fn": "rename-menu"}))
        self.assertEqual(k["1,1"], ("transport", {"fn": "freeze"}))
        self.assertEqual(k["6,1"], ("transport", {"fn": "back-to-arranger"}))
        self.assertEqual(k["0,0"], ("track", {"fn": "monitor", "track": "selected"}))

    def test_main(self):
        doc = pages.build(pages.MAIN)
        k = what(doc)
        self.assertEqual((k["0,0"][1], k["0,2"][1], k["0,3"][1]), ({"fn": "link"}, {"fn": "automation-mode"}, {"fn": "midi-keyboard"}))
        self.assertEqual(k["7,3"], ("command", {"press": "undo", "long": "undo-history"}))
        d = what(doc, "Encoder")
        self.assertEqual((d["1,0"][1]["fn"], d["4,0"][0], d["5,0"][0]), ("zoom", "mixer-dial", "meter-dial"))

    def test_popups(self):
        color, rename = what(pages.build(pages.COLOR)), what(pages.build(pages.RENAME))
        self.assertEqual((color["0,0"][1]["fn"], len(color)), ("back", 36))
        self.assertEqual(rename["1,0"][1], {"fn": "rename", "name": "Kick", "returnPage": 3})

    def test_popup_pages_match_the_plugin(self):
        src = (keys.ROOT / "plugin/src/actions/track-edit.ts").read_text()
        self.assertIn(f"{{ track: {pages.TRACK - 1}, color: {pages.COLOR - 1}, rename: {pages.RENAME - 1} }}", src)

    def test_transport_in_the_same_place(self):
        top, side = ("4,0", "5,0", "6,0"), ("6,0", "6,1", "6,2")
        for page, spots in ((pages.MAIN, top), (pages.TRACK, top), (pages.MIXER, side), (pages.RETURNS, side)):
            k = what(pages.build(page))
            self.assertEqual([k[p][1]["fn"] for p in spots], ["play", "stop", "record"])

    def test_track_key_switches_to_device_and_back(self):
        to = lambda page: acts(pages.build(page))["8,1"]["Actions"][0]["Actions"][0]["Settings"]["PageIndex"]
        self.assertEqual((to(pages.TRACK), to(pages.DEVICE), to(pages.MIXER)), (pages.DEVICE, pages.TRACK, pages.TRACK))

    def test_main_key_leaves_only_with_a_home_profile(self):
        kind = lambda home, page=pages.MAIN: acts(pages.build(page, home))["8,0"]["UUID"].split(".")[-1]
        self.assertEqual((kind(HOME), kind(None), kind(HOME, pages.MIXER)), ("rotate", "routine", "routine"))

    def test_every_command_exists_in_the_plugin(self):
        src = (keys.ROOT / "plugin/src/live/commands.ts").read_text()
        for page in pages.NAMES:
            for kind, s in what(pages.build(page)).values():
                names = [s["fn"]] if kind == "transport" else list(s.values()) if kind == "command" else []
                for name in names:
                    self.assertTrue(f'"{name}":' in src or f"\n  {name}:" in src, name)


class Folders(unittest.TestCase):
    def setUp(self):
        item = lambda n, vendor="Ableton": {"name": n, "vendor": vendor, "path": f"X/{n}"}
        self.inventory = {"instruments": {"Synths": [item(f"S{i:02}") for i in range(60)], "Keys": [item("K")]},
                          "fx": {"EQ": [item("EQ"), item("Other", "Someone"), item("Comp (m)"), item("AU", "Apple")]},
                          "midi": {"MIDI Effects": [item("Arp")]}}

    def build(self, **kw):
        docs = {p: pages.build(p) for p in pages.NAMES}
        return docs, folders.build(docs, self.inventory, lambda key: key.upper(), **kw)

    def test_paging_shows_every_item_once(self):
        self.assertEqual(folders.page_sizes(25), [25])
        for n in (26, 60, 200):
            self.assertEqual(sum(folders.page_sizes(n)), n)
        _, layers = self.build()
        paths = [s["path"] for key in ("FOLDER:INSTRUMENTS", "FOLDER:INSTRUMENTS/P2", "FOLDER:INSTRUMENTS/P3")
                 for kind, s in what(layers[key]).values() if kind == "loader"]
        self.assertEqual(sorted(paths), sorted(["X/K"] + [f"X/S{i:02}" for i in range(60)]))

    def test_insert_key_opens_families_that_exist(self):
        docs, layers = self.build()
        for page in folders.HOSTS.values():
            insert = layers[opens(acts(docs[page])["6,3"])]
            for c in range(1, 4):
                key = acts(insert)[f"{c},1"]
                self.assertIn(opens(key), layers)
                self.assertTrue(key["States"][0]["Image"])

    def test_up_returns_to_the_page_it_came_from(self):
        _, layers = self.build()
        up = acts(layers["FOLDER:TRACK:FX"])["0,0"]["Actions"][0]["Actions"][0]
        self.assertEqual(up["Settings"]["PageIndex"], pages.TRACK)

    def test_leaves_out_variants_apple_and_other_vendors_when_published(self):
        paths = lambda layers: {s["path"] for kind, s in what(layers["FOLDER:FX"]).values() if kind == "loader"}
        self.assertEqual(paths(self.build()[1]), {"X/EQ", "X/Other"})
        self.assertEqual(paths(self.build(native_only=True)[1]), {"X/EQ"})


class HandEdits(unittest.TestCase):
    def test_lists_what_moved_since_the_install(self):
        import install_profile
        with tempfile.TemporaryDirectory() as tmp:
            prof = pathlib.Path(tmp) / "X.sdProfile"
            (prof / "Profiles/AA").mkdir(parents=True)
            (prof / "manifest.json").write_text(json.dumps({"Pages": {"Pages": ["aa"]}}))
            put = lambda pos: (prof / "Profiles/AA/manifest.json").write_text(
                json.dumps(keys.manifest({pos: keys.transport("play")})))
            put((0, 0))
            old, install_profile.SNAPSHOT = install_profile.SNAPSHOT, pathlib.Path(tmp) / "installed.json"
            try:
                self.assertEqual(install_profile.hand_edits(prof), [])          # nothing to compare with yet
                install_profile.SNAPSHOT.write_text(json.dumps(install_profile.layout(prof)))
                self.assertEqual(install_profile.hand_edits(prof), [])
                put((1, 0))
                self.assertEqual(install_profile.hand_edits(prof),
                                 ['Main | key | 0,0: transport {"fn": "play"} -> empty',
                                  'Main | key | 1,0: empty -> transport {"fn": "play"}'])
            finally:
                install_profile.SNAPSHOT = old


if __name__ == "__main__":
    unittest.main()

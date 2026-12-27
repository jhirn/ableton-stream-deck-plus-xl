"""Tests for the profile layout (pages.py) and the install guard.

Run: python3 -m unittest discover -s tools/tests
"""
import json, pathlib, sys, tempfile, unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import keys, pages  # noqa: E402

HOME = {"device": "@(1)[1/2/TEST]", "profile": "home"}


def acts(doc, kind="Keypad"):
    return next(c for c in doc["Controllers"] if c["Type"] == kind)["Actions"]


def what(doc, kind="Keypad"):
    return {pos: (a["UUID"].split(".")[-1], a["Settings"]) for pos, a in acts(doc, kind).items()}



class Pages(unittest.TestCase):
    def test_mixer(self):
        doc = pages.build(pages.MIXER)
        k = what(doc)
        self.assertEqual([k[f"3,{r}"] for r in range(4)], [("track", {"fn": f, "track": "slot:3"}) for f in ("mute", "monitor", "solo", "arm")])
        self.assertEqual([k[p][1]["dir"] for p in ("7,2", "8,2")], ["left", "right"])
        self.assertEqual(what(doc, "Encoder")["2,0"],
                         ("mixer-dial", {"track": "slot:2", "controls": ["volume", "panning", "sends"]}))

    def test_device(self):
        doc = pages.build(pages.DEVICE)
        k = what(doc)
        self.assertEqual([k[p][1] for p in ("0,1", "5,0", "6,0")],
                         [{"fn": "macros"}, {"fn": "plugin-window"}, {"fn": "hotswap"}])
        self.assertEqual((k["0,3"], "4,2" in k), (("bank", {"bank": 0}), False))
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
        self.assertEqual(k["0,0"], ("track", {"fn": "mute", "track": "selected"}))
        listed = [k[f"{c},3"] for c in range(1, 7)]
        self.assertEqual(listed, [("device", {"fn": "open", "slot": i}) for i in range(6)])
        self.assertEqual(k["1,2"][0], "insert")
        self.assertIn("TRACK_DEVICES = 6;", (keys.ROOT / "plugin/src/actions/keys.ts").read_text())

    def test_main(self):
        doc = pages.build(pages.MAIN)
        k = what(doc)
        self.assertEqual([k[p][1]["fn"] for p in ("0,0", "0,2", "0,3")], ["link", "automation-mode", "midi-keyboard"])
        bare = {v.get("fn") for kind, v in k.values() if kind in ("transport", "command") and "title" not in v}
        self.assertEqual(bare, {"play", "stop", "record", "link"})           # link is text already
        self.assertNotIn("title", what(pages.build(pages.TRACK))["7,3"][1])
        self.assertEqual(k["7,3"], ("command", {"press": "undo", "long": "undo-history", "title": "Undo"}))
        self.assertEqual([k[f"{c},2"][1]["fn"] for c in (6, 7, 8)], ["second-window", "display-zoom-out", "display-zoom-in"])
        d = what(doc, "Encoder")
        self.assertEqual((d["1,0"][1]["fn"], d["4,0"][0], d["5,0"][0]), ("zoom", "mixer-dial", "meter-dial"))

    def test_popups(self):
        color, rename = what(pages.build(pages.COLOR)), what(pages.build(pages.RENAME))
        self.assertEqual((color["0,0"][1]["fn"], len(color)), ("back", 36))
        self.assertEqual(rename["1,0"][1], {"fn": "rename", "name": "Kick", "returnPage": 3})

    def test_popup_pages_match_the_plugin(self):
        src = (keys.ROOT / "plugin/src/actions/track-edit.ts").read_text()
        self.assertIn(f"{{ device: {pages.DEVICE - 1}, track: {pages.TRACK - 1}, color: {pages.COLOR - 1}, rename: {pages.RENAME - 1} }}", src)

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
                names = [s["fn"]] if kind == "transport" else [v for g, v in s.items() if g != "title"] if kind == "command" else []
                for name in names:
                    self.assertTrue(f'"{name}":' in src or f"\n  {name}:" in src, name)


class Insert(unittest.TestCase):
    def test_insert_key_opens_the_page_and_knows_the_way_back(self):
        for page in (pages.MAIN, pages.TRACK, pages.DEVICE):
            self.assertEqual(what(pages.build(page))["1,2" if page == pages.TRACK else "6,3"], ("insert", {"fn": "open", "page": page - 1}))
        cells = what(pages.build(pages.INSERT))
        self.assertEqual((len(cells), cells["8,3"], cells["0,1"][1]["n"]), (36, ("insert", {"fn": "cell", "n": 35}), 9))
        self.assertIn(f"INSERT_PAGE = {pages.INSERT - 1};", (keys.ROOT / "plugin/src/actions/insert.ts").read_text())

    def test_pack_devices_and_racks(self):
        import inventory
        found = [("Instruments/Operator", "Built-in"), ("Instruments/Granulator III", "Granulator III"),
                 ("Audio Effects/Vector Delay", "Inspired by Nature by Dillon Bastan"), ("Audio Effects/x.adv", "Core Library"),
                 ("Instruments/Instrument Rack/Bass/Sub.adg", "A"), ("Instruments/Instrument Rack/Pad/Sub.adg", "A"),
                 ("Instruments/Instrument Rack/Pad/Loose.adv", "A"), ("Drums/505 Kit.adg", "Core Library")]
        self.assertEqual([(f, t, i["name"], i["vendor"], i["type"]) for f, t, i in inventory.pack_devices(found)],
                         [("instruments", "Synths", "Granulator III", "Granulator III", "max"),
                          ("fx", "Reverb & Delay", "Vector Delay", "Dillon Bastan", "max")])
        racks = inventory.racks(found)
        self.assertEqual([(r["name"], r["sounds"]) for r in racks["Instrument Racks"]], [("Sub", ["Bass", "Pad"])])
        self.assertEqual([(r["name"], r["sounds"]) for r in racks["Drum Racks"]], [("505 Kit", ["Drum Kits"])])

    def test_one_picture_per_device_by_name(self):
        import inventory
        with tempfile.TemporaryDirectory() as tmp:
            tmp, made = pathlib.Path(tmp), []
            (tmp / "in").mkdir()
            (tmp / "in/EQ Eight.jpg").write_bytes(b"x")
            old, inventory.picture = inventory.picture, lambda src, tag, to: (made.append(tag), to.write_bytes(b"y"))
            try:
                items = [{"name": "EQ-Eight", "format": "Ableton"}, {"name": "Other", "format": "VST3"}]
                inventory.add_pictures(items, [tmp / "in", tmp / "missing"], tmp / "out")
            finally:
                inventory.picture = old
            self.assertEqual((made, "icon" in items[0], "icon" in items[1]), (["Ableton"], True, False))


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

"""Unit tests for the pure helpers of the Stream Deck extension (no Live needed).

Run: python3 -m unittest discover -s live/tests
"""
import importlib.util, pathlib, unittest

SPEC = importlib.util.spec_from_file_location(
    "ext_util", pathlib.Path(__file__).resolve().parent.parent / "AbletonOSC/abletonosc/ext_util.py")
U = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(U)


class Item:
    def __init__(self, name, children=(), loadable=True, device=False):
        self.name, self.children, self.is_loadable, self.is_device = name, list(children), loadable, device


class Refs(unittest.TestCase):
    def test_parse(self):
        self.assertEqual(U.parse_ref("t:3"), ("track", 3))
        self.assertEqual(U.parse_ref("R:1"), ("return", 1))
        self.assertEqual(U.parse_ref("m"), ("master", 0))
        self.assertEqual(U.parse_ref(2), ("track", 2))
        self.assertEqual(U.parse_ref("4"), ("track", 4))
        with self.assertRaises(ValueError):
            U.parse_ref("x:1")

    def test_roundtrip(self):
        for r in ("t:0", "r:2", "m"):
            self.assertEqual(U.make_ref(*U.parse_ref(r)), r)

    def test_step_clamps(self):
        self.assertEqual(U.step_ref("t:0", -1, 3, 2), "t:0")
        self.assertEqual(U.step_ref("t:2", 1, 3, 2), "r:0")
        self.assertEqual(U.step_ref("r:1", 5, 3, 2), "m")
        self.assertEqual(U.step_ref("t:2", 1, 3, 2, include_returns=False), "t:2")

    def test_type(self):
        self.assertEqual(U.track_type(True, False), "midi")
        self.assertEqual(U.track_type(False, False), "audio")
        self.assertEqual(U.track_type(False, True), "group")
        self.assertEqual(U.track_type(True, False, "return"), "return")


class Values(unittest.TestCase):
    def test_nudge(self):
        self.assertAlmostEqual(U.nudge(0.5, 0, 1, 0.1), 0.6)
        self.assertEqual(U.nudge(0.95, 0, 1, 0.1), 1)
        self.assertAlmostEqual(U.nudge(0, -1, 1, 0.25), 0.5)
        self.assertEqual(U.nudge(2, 0, 3, 0.01, quantized=True), 3)
        self.assertEqual(U.nudge(0, 0, 3, -0.5, quantized=True), 0)


class Browser(unittest.TestCase):
    def setUp(self):
        self.root = Item("Audio Effects", [
            Item("EQ Eight", [Item("Default.adv"), Item("Low Cut.adv")]),
            Item("Compressor", [Item("Presets", [Item("Glue-ish.adv")], loadable=False)])], loadable=False)

    def test_split(self):
        self.assertEqual(U.split_path("Audio Effects/EQ Eight"), ["Audio Effects", "EQ Eight"])
        self.assertEqual(U.split_path(["Audio Effects/EQ Eight"]), ["Audio Effects", "EQ Eight"])
        self.assertEqual(U.split_path(["Plugins", "VST3", "A/B Co", "X"]), ["Plugins", "VST3", "A/B Co", "X"])

    def test_roots(self):
        self.assertEqual(U.root_attr("Audio Effects"), "audio_effects")
        self.assertEqual(U.root_attr("audiofx"), "audio_effects")
        self.assertEqual(U.root_attr("Plugins"), "plugins")
        self.assertIsNone(U.root_attr("Nope"))

    def test_walk(self):
        self.assertEqual(U.walk(self.root, ["EQ Eight"]).name, "EQ Eight")
        self.assertEqual(U.walk(self.root, ["eq eight", "low cut"]).name, "Low Cut.adv")
        self.assertIsNone(U.walk(self.root, ["Reverb"]))

    def test_flatten(self):
        names = [i.name for i in U.flatten(self.root.children[1])]
        self.assertEqual(names, ["Glue-ish.adv"])
        names = [i.name for i in U.flatten(self.root)]
        self.assertEqual(names, ["EQ Eight", "Default.adv", "Low Cut.adv", "Compressor", "Glue-ish.adv"])


class Devices(unittest.TestCase):
    def test_fallback_banks(self):
        b = U.fallback_banks(18)
        self.assertEqual([n for n, _ in b], ["Bank 1", "Bank 2", "Bank 3"])
        self.assertEqual(b[0][1], list(range(1, 9)))
        self.assertEqual(b[2][1], [17])
        self.assertEqual(U.fallback_banks(1), [("Bank 1", [])])

    def test_move(self):
        self.assertEqual(U.move_position(0, -1, 3), 0)
        self.assertEqual(U.move_position(1, 1, 3), 2)
        self.assertEqual(U.move_position(2, 1, 3), 2)


class Loudness(unittest.TestCase):
    def test_find(self):
        self.assertEqual(U.find_loudness_params(["Device On", "LUFS-M", "LUFS-S", "LUFS-I"]),
                         {"momentary": 1, "short": 2, "integrated": 3})
        self.assertEqual(U.find_loudness_params(["Device On", "Short-term"]), {"short": 1})
        self.assertEqual(U.find_loudness_params(["Device On", "Integrated"]), {})   # integrated alone isn't a meter
        self.assertEqual(U.find_loudness_params(["Gain", "Ceiling"]), {})


if __name__ == "__main__":
    unittest.main()

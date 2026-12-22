"""Check that Live's AbletonOSC control surface (with the Stream Deck extension) answers.

Usage: python3 tools/osc_ping.py   (quit the Stream Deck plugin first: both bind UDP 11001)
"""
import pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from osc import Client  # noqa: E402

c = Client()
print("AbletonOSC:", c.query("/live/test") or "no answer (is AbletonOSC selected as a Control Surface?)")
print("extension:", c.query("/live/ext/ping") or "no answer (stock AbletonOSC without live/AbletonOSC/abletonosc/ext.py?)")
print("tempo:", c.query("/live/song/get/tempo"))

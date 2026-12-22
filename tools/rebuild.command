#!/bin/zsh
# After installing or removing plugins: read Live's browser again and update the INSERT folders of Live Deck.
# Live must be running with the Live Deck control surface. Stream Deck restarts.
cd "${0:A:h:h}" || exit 1
python3 tools/install_profile.py --check || exit 1             # keys changed on the deck: stop before touching anything
osascript -e 'quit app "Elgato Stream Deck"' >/dev/null 2>&1
sleep 4                                                    # the scan needs the port our plugin uses
python3 tools/inventory.py && python3 tools/build_profile.py && python3 tools/install_profile.py
code=$?
open -a "Elgato Stream Deck"
(( code )) && echo "Not updated, see above." || echo "Done. This window can be closed."

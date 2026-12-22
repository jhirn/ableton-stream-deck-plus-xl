/** A small macOS window to type a name in. It only shows a window: it controls no app and needs no permission. */
import { execFile } from "node:child_process";

export type Answer = { button: "ok" | "delete"; text: string } | null;

// the text comes in as an argument, so nothing in a name is ever run
const SCRIPT = `function run(argv) {
  const app = Application.currentApplication();
  app.includeStandardAdditions = true;
  app.activate();
  try {
    const r = app.displayDialog(argv[0], { defaultAnswer: argv[1], withTitle: "Live Deck",
      buttons: ["Delete Marker", "Cancel", "Rename"], defaultButton: "Rename", cancelButton: "Cancel", givingUpAfter: Number(argv[2]) });
    return JSON.stringify(r.gaveUp ? null : { button: r.buttonReturned === "Rename" ? "ok" : "delete", text: r.textReturned });
  } catch (e) { return "null"; }
}`;

export function askMarkerName(name: string, log: (m: string) => void, seconds = 120): Promise<Answer> {
  return new Promise((resolve) => execFile("osascript", ["-l", "JavaScript", "-e", SCRIPT, `Name of the marker “${name}”:`, name, String(seconds)],
    (err, out) => {
      if (err) log(`rename window: ${err.message}`);
      try { resolve(JSON.parse(String(out)) as Answer); } catch { resolve(null); }
    }));
}

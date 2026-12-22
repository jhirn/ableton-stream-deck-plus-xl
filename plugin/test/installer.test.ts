import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareVersions, findUserLibrary, installRemoteScript, parseLibraryCfg, setupMessage } from "../src/live/installer.js";

const CFG = (path: string, name = "User Library") => `<?xml version="1.0"?>\n<Ableton><ContentLibrary>
  <UserLibrary>
    <LibraryProject>
      <ProjectName Value="${name}" />
      <ProjectPath Value="${path}" />
    </LibraryProject>
  </UserLibrary></ContentLibrary></Ableton>`;

const tmp = () => mkdtempSync(join(tmpdir(), "livedeck-"));

test("Library.cfg: User Library path", () => {
  assert.equal(parseLibraryCfg(CFG("/Volumes/Audio/Ableton")), "/Volumes/Audio/Ableton/User Library");
  assert.equal(parseLibraryCfg(CFG("/x/R&amp;D", "Lib")), "/x/R&D/Lib");
  assert.equal(parseLibraryCfg("<Ableton/>"), null);
});

test("findUserLibrary: newest Live preferences win; default otherwise", () => {
  const prefs = tmp();
  for (const [v, path, age] of [["Live 12.3.5", "/old", 1000], ["Live 12.4.17", "/new", 10]] as const) {
    mkdirSync(join(prefs, v));
    writeFileSync(join(prefs, v, "Library.cfg"), CFG(path));
    const t = Date.now() / 1000 - age;
    utimesSync(join(prefs, v, "Library.cfg"), t, t);
  }
  mkdirSync(join(prefs, "Live 11.0"));              // no Library.cfg
  assert.equal(findUserLibrary(prefs, "/home"), "/new/User Library");
  assert.equal(findUserLibrary(join(prefs, "missing"), "/home"), "/home/Music/Ableton/User Library");
});

test("versions", () => {
  assert.equal(compareVersions("0.2.0", "0.1.9"), 1);
  assert.equal(compareVersions("0.10.0", "0.9.0"), 1);
  assert.equal(compareVersions("1.0", "1.0.0"), 0);
  assert.equal(compareVersions("1.0.0", "1.0.1"), -1);
});

function bundle(version: string) {
  const d = tmp();
  writeFileSync(join(d, "livedeck.json"), JSON.stringify({ version }));
  writeFileSync(join(d, "__init__.py"), `# ${version}`);
  return d;
}

test("install, keep current, update (keeping logs), never downgrade", () => {
  const lib = tmp();
  const target = join(lib, "Remote Scripts", "LiveDeck");
  const r1 = installRemoteScript(bundle("0.1.0"), lib);
  assert.equal(r1.status, "installed");
  assert.equal(readFileSync(join(target, "__init__.py"), "utf8"), "# 0.1.0");
  assert.match(setupMessage(r1)!, /Control Surface/);

  assert.equal(installRemoteScript(bundle("0.1.0"), lib).status, "current");
  assert.equal(setupMessage({ status: "current", version: "0.1.0", target }), null);

  mkdirSync(join(target, "logs"));
  writeFileSync(join(target, "logs", "abletonosc.log"), "old log");
  const r3 = installRemoteScript(bundle("0.2.0"), lib);
  assert.equal(r3.status, "updated");
  assert.equal(r3.installedVersion, "0.1.0");
  assert.equal(readFileSync(join(target, "__init__.py"), "utf8"), "# 0.2.0");
  assert.equal(readFileSync(join(target, "logs", "abletonosc.log"), "utf8"), "old log");
  assert.match(setupMessage(r3)!, /restart Live/);

  assert.equal(installRemoteScript(bundle("0.1.5"), lib).status, "newer-installed");
  assert.equal(readFileSync(join(target, "__init__.py"), "utf8"), "# 0.2.0");
  assert.equal(existsSync(`${target}.installing-${process.pid}`), false);
});

test("errors are reported, not thrown", () => {
  const r = installRemoteScript(join(tmp(), "no-such-bundle"), "/dev/null/lib");
  assert.equal(r.status, "error");
  assert.match(setupMessage(r)!, /Couldn't install/);
});

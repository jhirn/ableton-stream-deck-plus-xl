/** Live Deck: Stream Deck + XL plugin for Ableton Live, talking OSC to AbletonOSC (live/ in this repo). */
import streamDeck from "@elgato/streamdeck";
import { OscClient, udpTransport } from "./osc/client.js";
import { Live } from "./live/live.js";
import { registry } from "./actions/base.js";
import { readLiveLook } from "./render/theme.js";
import { loadFont } from "./render/text.js";
import { setTheme } from "./render/svg.js";
import { fileURLToPath } from "node:url";
import { findUserLibrary, installRemoteScript, scriptVersion, setupMessage } from "./live/installer.js";
import { MainCueDial, MixerDial, ParamDial, SongDial } from "./actions/dials.js";
import { TrackEditKey } from "./actions/track-edit.js";
import { InsertKey } from "./actions/insert.js";
import { MeterDial } from "./actions/meter-dial.js";
import { BankKey, BlockNavKey, CommandKey, DeviceKey, LoaderKey, TrackKey, TransportKey } from "./actions/keys.js";

/** Follow Live's theme (and use its font): checked every few seconds, redrawn only when it changed. */
function followLiveLook(): void {
  let last = "";
  const check = () => {
    try {
      const look = readLiveLook(findUserLibrary());
      const key = JSON.stringify(look);
      if (!look || key === last) return;
      last = key;
      setTheme(look.theme);
      const ok = loadFont(look.font);
      streamDeck.logger.info(`Live theme: ${look.name}${look.font && ok ? "" : " (system font)"}`);
      registry.schedule();
    } catch (e) {
      streamDeck.logger.warn(`Live theme: ${String(e)}`);
    }
  };
  check();
  setInterval(check, 5000).unref();
}

async function main(): Promise<void> {
  streamDeck.logger.setLevel("info");
  followLiveLook();
  let transport;
  try {
    transport = await udpTransport();
  } catch (e) {
    streamDeck.logger.error(`Can't bind UDP 11001 (another AbletonOSC client running?): ${String(e)}`);
    throw e;
  }
  const osc = new OscClient(transport);
  osc.on("error", (e: unknown) => streamDeck.logger.warn(`OSC: ${String(e)}`));
  const live = new Live(osc);
  live.log = (m) => streamDeck.logger.warn(m);
  osc.on("connected", () => streamDeck.logger.info("Live connected"));
  osc.on("disconnected", () => streamDeck.logger.info("Live disconnected"));
  registry.attach(live);


  // Install / update the Live control surface we bundle (remote-script/LiveDeck, next to bin/).
  const bundled = fileURLToPath(new URL("../remote-script/LiveDeck", import.meta.url));
  live.state.setup.bundled = scriptVersion(bundled) ?? "";
  const result = installRemoteScript(bundled);
  live.state.setup.message = setupMessage(result) ?? "";
  streamDeck.logger.info(`Control surface ${result.status} (${result.version}) at ${result.target}${result.error ? `: ${result.error}` : ""}`);

  for (const A of [SongDial, MixerDial, MainCueDial, ParamDial, TransportKey, CommandKey, TrackKey, BlockNavKey,
    DeviceKey, BankKey, LoaderKey, TrackEditKey, InsertKey, MeterDial]) {
    streamDeck.actions.registerAction(new A(live));
  }
  streamDeck.system.onApplicationDidTerminate(() => registry.leave());   // the manifest monitors Live only
  await streamDeck.connect();

  // Palette colours learned from Live (see logic/palette.ts) persist in the plugin's global settings.
  const globals = await streamDeck.settings.getGlobalSettings<{ palette?: Record<string, number> }>().catch(() => ({}));
  for (const [i, rgb] of Object.entries((globals as { palette?: Record<string, number> }).palette ?? {})) {
    live.state.palette.learn(Number(i), rgb);
  }
  live.onPaletteLearned = (learned) => {
    void streamDeck.settings.setGlobalSettings({ palette: { ...learned } }).catch(() => {});
  };
  osc.start();
}

void main();

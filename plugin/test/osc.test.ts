import { test } from "node:test";
import assert from "node:assert/strict";
import dgram from "node:dgram";
import { decode, encode } from "../src/osc/codec.js";
import { OscClient, udpTransport, type Transport } from "../src/osc/client.js";

test("encode/decode round trip with every type AbletonOSC sends", () => {
  const buf = encode("/live/track/get/volume", ["t:1", 3, 0.5, true, false, null, Buffer.from([1, 2, 3])]);
  assert.equal(buf.length % 4, 0);
  const [m] = decode(buf);
  assert.equal(m.address, "/live/track/get/volume");
  assert.equal(m.args[0], "t:1");
  assert.equal(m.args[1], 3);
  assert.ok(Math.abs((m.args[2] as number) - 0.5) < 1e-6);
  assert.deepEqual(m.args.slice(3, 6), [true, false, null]);
  assert.deepEqual([...(m.args[6] as Buffer)], [1, 2, 3]);
});

test("forced float and double types", () => {
  const [m] = decode(encode("/x", [{ type: "f", value: 2 }, { type: "d", value: 1.25 }]));
  assert.deepEqual(m.args, [2, 1.25]);
  assert.equal(encode("/x", [{ type: "f", value: 2 }]).toString("latin1").includes(",f"), true);
});

test("strings at 4-byte boundaries and unicode", () => {
  for (const s of ["", "abc", "abcd", "Überdrive ✓"]) {
    const [m] = decode(encode("/s", [s]));
    assert.equal(m.args[0], s);
  }
});

test("bundles are flattened", () => {
  const a = encode("/a", [1]), b = encode("/b", ["x"]);
  const head = Buffer.concat([Buffer.from("#bundle\0", "ascii"), Buffer.alloc(8)]);
  const size = (x: Buffer) => { const s = Buffer.alloc(4); s.writeInt32BE(x.length); return s; };
  const msgs = decode(Buffer.concat([head, size(a), a, size(b), b]));
  assert.deepEqual(msgs.map((m) => m.address), ["/a", "/b"]);
});

test("message with no type tag string", () => {
  assert.deepEqual(decode(Buffer.from("/ping\0\0\0", "ascii")), [{ address: "/ping", args: [] }]);
});

function fakeTransport() {
  const sent: { address: string; args: unknown[] }[] = [];
  let deliver: (b: Buffer) => void = () => {};
  const t: Transport = { send: (b) => sent.push(decode(b)[0]), onMessage: (cb) => { deliver = cb; }, close: () => {} };
  return { t, sent, push: (address: string, args: any[] = []) => deliver(encode(address, args)) };
}

function fakeClock() {
  let now = 0;
  let tick: (() => void) | undefined;
  return {
    opts: { now: () => now, setInterval: (cb: () => void) => { tick = cb; return 1; }, clearInterval: () => {} },
    advance(ms: number) { now += ms; tick?.(); },
  };
}

test("client: listeners are sent on connect and re-sent after a reconnect", () => {
  const f = fakeTransport(), clock = fakeClock();
  const c = new OscClient(f.t, { ...clock.opts, timeout: 1000 });
  const events: string[] = [];
  c.on("connected", () => events.push("up"));
  c.on("disconnected", () => events.push("down"));
  c.listen("/live/song/start_listen/tempo");
  c.start();
  assert.deepEqual(f.sent.map((m) => m.address), ["/live/ext/ping"]);   // not connected: listen deferred
  f.push("/live/ext/ping", ["ok", "1"]);
  assert.ok(c.connected);
  assert.ok(f.sent.some((m) => m.address === "/live/song/start_listen/tempo"));
  clock.advance(2000);                                                   // no pong for 2 s
  assert.equal(c.connected, false);
  f.sent.length = 0;
  f.push("/live/ext/ping", ["ok", "1"]);
  assert.deepEqual(f.sent.map((m) => m.address), ["/live/song/start_listen/tempo"]);
  assert.deepEqual(events, ["up", "down", "up"]);
});

test("client: unlisten sends stop_listen with the same args", () => {
  const f = fakeTransport();
  const c = new OscClient(f.t, fakeClock().opts);
  c.start();
  f.push("/live/ext/ping", ["ok"]);
  c.listen("/live/ext/track/start_listen/volume", "t:2");
  c.unlisten("/live/ext/track/start_listen/volume", "t:2");
  const last = f.sent.at(-1)!;
  assert.equal(last.address, "/live/ext/track/stop_listen/volume");
  assert.deepEqual(last.args, ["t:2"]);
  assert.equal(c.isListening("/live/ext/track/start_listen/volume", "t:2"), false);
});

test("client: address handlers and query", async () => {
  const f = fakeTransport();
  const c = new OscClient(f.t, fakeClock().opts);
  const got: unknown[] = [];
  const h = (a: unknown[]) => got.push(a[0]);
  c.on("/live/song/get/tempo", h);
  f.push("/live/song/get/tempo", [{ type: "f", value: 120 }]);
  c.off("/live/song/get/tempo", h);
  f.push("/live/song/get/tempo", [{ type: "f", value: 130 }]);
  assert.deepEqual(got, [120]);
  const q = c.query("/live/song/get/is_playing");
  f.push("/live/song/get/is_playing", [1]);
  assert.deepEqual(await q, [1]);
  await assert.rejects(c.query("/nothing", [], 10));
});

test("client: malformed packets don't throw", () => {
  let deliver: (b: Buffer) => void = () => {};
  const c = new OscClient({ send: () => {}, onMessage: (cb) => { deliver = cb; }, close: () => {} }, fakeClock().opts);
  let errors = 0;
  c.on("error", () => errors++);
  deliver(Buffer.from("/bad", "ascii"));
  assert.equal(errors, 1);
});

test("udp transport talks to a fake AbletonOSC over loopback", async () => {
  const server = dgram.createSocket("udp4");
  await new Promise<void>((r) => server.bind(0, "127.0.0.1", r));
  const sendPort = server.address().port;
  const probe = dgram.createSocket("udp4");
  await new Promise<void>((r) => probe.bind(0, "127.0.0.1", r));
  const recvPort = probe.address().port;
  probe.close();
  server.on("message", (buf) => {
    const [m] = decode(buf);
    if (m.address === "/live/ext/ping") server.send(encode("/live/ext/ping", ["ok", "1"]), recvPort, "127.0.0.1");
  });
  const t = await udpTransport(sendPort, recvPort);
  const c = new OscClient(t, { heartbeat: 50 });
  const up = new Promise<void>((r) => c.on("connected", () => r()));
  c.start();
  await up;
  assert.ok(c.connected);
  c.stop();
  server.close();
});

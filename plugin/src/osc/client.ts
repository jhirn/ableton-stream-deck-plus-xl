/** UDP OSC client for AbletonOSC: request/reply, push listeners and reconnect handling. */
import { EventEmitter } from "node:events";
import { decode, encode, type OscArg, type OscMessage, type OscValue } from "./codec.js";

export interface Transport {
  send(buf: Buffer): void;
  onMessage(cb: (buf: Buffer) => void): void;
  close(): void;
}

export type Handler = (args: OscValue[], address: string) => void;

export interface ClientOptions {
  /** ms between pings. */
  heartbeat?: number;
  /** ms without a pong before we call Live disconnected. */
  timeout?: number;
  /** Injected clock for tests. */
  setInterval?: (cb: () => void, ms: number) => unknown;
  clearInterval?: (h: unknown) => void;
  now?: () => number;
}

/**
 * Listener subscriptions (`start_listen` addresses) are remembered and re-sent whenever Live comes back
 * (a reloaded Set or a restarted Live forgets them).
 */
export class OscClient extends EventEmitter {
  private handlers = new Map<string, Set<Handler>>();
  private listens = new Map<string, OscArg[]>();
  private lastPong = -Infinity;
  private _connected = false;
  private session = "";
  private timer: unknown;
  private readonly opts: Required<ClientOptions>;

  constructor(private readonly transport: Transport, opts: ClientOptions = {}) {
    super();
    this.opts = {
      heartbeat: opts.heartbeat ?? 1500,
      timeout: opts.timeout ?? 4000,
      setInterval: opts.setInterval ?? ((cb, ms) => { const h = setInterval(cb, ms); h.unref?.(); return h; }),
      clearInterval: opts.clearInterval ?? ((h) => clearInterval(h as NodeJS.Timeout)),
      now: opts.now ?? Date.now,
    };
    transport.onMessage((buf) => {
      let msgs: OscMessage[];
      try {
        msgs = decode(buf);
      } catch (e) {
        this.emit("error", e);
        return;
      }
      for (const m of msgs) this.dispatch(m);
    });
    this.on("/live/ext/ping", (a: OscValue[]) => this.pong(String(a?.[2] ?? "")));
    super.on("error", () => {}); // never throw from emit("error"); the plugin adds its own logger
  }

  get connected(): boolean {
    return this._connected;
  }

  start(): void {
    this.ping();
    this.timer = this.opts.setInterval(() => this.tick(), this.opts.heartbeat);
  }

  stop(): void {
    if (this.timer !== undefined) this.opts.clearInterval(this.timer);
    this.transport.close();
  }

  send(address: string, ...args: OscArg[]): void {
    this.transport.send(encode(address, args));
  }

  /** Register a handler for an incoming address. Returns an unsubscribe function. */
  override on(address: string | symbol, handler: (...a: any[]) => void): this {
    if (typeof address === "string" && address.startsWith("/")) {
      let set = this.handlers.get(address);
      if (!set) this.handlers.set(address, (set = new Set()));
      set.add(handler as Handler);
      return this;
    }
    return super.on(address, handler);
  }

  override off(address: string | symbol, handler: (...a: any[]) => void): this {
    if (typeof address === "string" && address.startsWith("/")) {
      this.handlers.get(address)?.delete(handler as Handler);
      return this;
    }
    return super.off(address, handler);
  }

  /** Send a get and resolve with the first reply on the same address. */
  query(address: string, args: OscArg[] = [], timeoutMs = 1000): Promise<OscValue[]> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.off(address, h); reject(new Error(`timeout: ${address}`)); }, timeoutMs);
      const h: Handler = (a) => { clearTimeout(t); this.off(address, h); resolve(a); };
      this.on(address, h);
      this.send(address, ...args);
    });
  }

  /** `listen("/live/song", "tempo")` -> sends /live/song/start_listen/tempo and remembers it. */
  listen(startAddress: string, ...args: OscArg[]): void {
    const key = keyOf(startAddress, args);
    this.listens.set(key, args);
    if (this._connected) this.send(startAddress, ...args);
  }

  unlisten(startAddress: string, ...args: OscArg[]): void {
    const key = keyOf(startAddress, args);
    if (!this.listens.delete(key)) return;
    const stop = startAddress.replace("/start_listen/", "/stop_listen/");
    if (this._connected && stop !== startAddress) this.send(stop, ...args);
  }

  isListening(startAddress: string, ...args: OscArg[]): boolean {
    return this.listens.has(keyOf(startAddress, args));
  }

  private dispatch(m: OscMessage): void {
    const set = this.handlers.get(m.address);
    if (set) for (const h of [...set]) {
      try { h(m.args, m.address); } catch (e) { this.emit("error", e); }
    }
    this.emit("message", m);
  }

  private ping(): void {
    this.send("/live/ext/ping");
  }

  /** `session` changes when the script was reloaded inside a running Live: it forgot our listeners too. */
  private pong(session: string): void {
    this.lastPong = this.opts.now();
    const fresh = !this._connected;
    if (fresh || session !== this.session) {
      this.session = session;
      this._connected = true;
      for (const [key, args] of this.listens) this.send(key.split("\u0000")[0], ...args);
      if (fresh) this.emit("connected");
    }
  }

  private tick(): void {
    if (this._connected && this.opts.now() - this.lastPong > this.opts.timeout) {
      this._connected = false;
      this.emit("disconnected");
    }
    this.ping();
  }
}

function keyOf(address: string, args: OscArg[]): string {
  return [address, ...args.map((a) => JSON.stringify(a))].join("\u0000");
}

/** Real UDP transport: sends to Live (11000), receives on 11001. */
export async function udpTransport(sendPort = 11000, recvPort = 11001, host = "127.0.0.1"): Promise<Transport> {
  const dgram = await import("node:dgram");
  const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
  let cb: (b: Buffer) => void = () => {};
  sock.on("message", (b) => cb(b));
  await new Promise<void>((resolve, reject) => {
    sock.once("error", reject);
    sock.bind(recvPort, host, () => { sock.off("error", reject); resolve(); });
  });
  return {
    send: (buf) => sock.send(buf, sendPort, host),
    onMessage: (f) => { cb = f; },
    close: () => sock.close(),
  };
}

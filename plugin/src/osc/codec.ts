/** OSC 1.0 message encoding/decoding (the subset AbletonOSC uses). Pure: no I/O. */

export type OscArg = number | string | boolean | null | Buffer | { type: "f" | "i" | "d"; value: number };
export type OscValue = number | string | boolean | null | Buffer;
export interface OscMessage {
  address: string;
  args: OscValue[];
}

const pad4 = (n: number): number => (n + 3) & ~3;

function oscString(s: string): Buffer {
  const raw = Buffer.from(s, "utf8");
  const out = Buffer.alloc(pad4(raw.length + 1));
  raw.copy(out);
  return out;
}

/** Numbers: integers become `i`, everything else `f`. Wrap as {type, value} to force a type. */
export function encode(address: string, args: OscArg[] = []): Buffer {
  let tags = ",";
  const parts: Buffer[] = [];
  for (const a of args) {
    if (a === null) {
      tags += "N";
    } else if (typeof a === "boolean") {
      tags += a ? "T" : "F";
    } else if (typeof a === "string") {
      tags += "s";
      parts.push(oscString(a));
    } else if (Buffer.isBuffer(a)) {
      tags += "b";
      const head = Buffer.alloc(4);
      head.writeInt32BE(a.length);
      const body = Buffer.alloc(pad4(a.length));
      a.copy(body);
      parts.push(head, body);
    } else {
      const { type, value } = typeof a === "number" ? { type: Number.isInteger(a) && Math.abs(a) < 2 ** 31 ? "i" : "f", value: a } : a;
      if (type === "i") {
        const b = Buffer.alloc(4);
        b.writeInt32BE(value | 0);
        tags += "i";
        parts.push(b);
      } else if (type === "d") {
        const b = Buffer.alloc(8);
        b.writeDoubleBE(value);
        tags += "d";
        parts.push(b);
      } else {
        const b = Buffer.alloc(4);
        b.writeFloatBE(value);
        tags += "f";
        parts.push(b);
      }
    }
  }
  return Buffer.concat([oscString(address), oscString(tags), ...parts]);
}

function readString(buf: Buffer, offset: number): [string, number] {
  const end = buf.indexOf(0, offset);
  if (end < 0) throw new Error("OSC: unterminated string");
  return [buf.toString("utf8", offset, end), pad4(end + 1)];
}

/** Decode one message. Bundles (#bundle) are flattened into their messages. */
export function decode(buf: Buffer): OscMessage[] {
  if (buf.length >= 8 && buf.toString("ascii", 0, 7) === "#bundle") {
    const out: OscMessage[] = [];
    let i = 16; // "#bundle\0" + 8-byte timetag
    while (i + 4 <= buf.length) {
      const size = buf.readInt32BE(i);
      out.push(...decode(buf.subarray(i + 4, i + 4 + size)));
      i += 4 + size;
    }
    return out;
  }
  let [address, i] = readString(buf, 0);
  if (i >= buf.length) return [{ address, args: [] }];
  let tags: string;
  [tags, i] = readString(buf, i);
  const args: OscValue[] = [];
  for (const t of tags.slice(1)) {
    switch (t) {
      case "i": args.push(buf.readInt32BE(i)); i += 4; break;
      case "f": args.push(buf.readFloatBE(i)); i += 4; break;
      case "d": args.push(buf.readDoubleBE(i)); i += 8; break;
      case "h": args.push(Number(buf.readBigInt64BE(i))); i += 8; break;
      case "s": case "S": { let s: string; [s, i] = readString(buf, i); args.push(s); break; }
      case "b": { const n = buf.readInt32BE(i); args.push(Buffer.from(buf.subarray(i + 4, i + 4 + n))); i += pad4(4 + n); break; }
      case "T": args.push(true); break;
      case "F": args.push(false); break;
      case "N": case "I": args.push(null); break;
      default: throw new Error(`OSC: unsupported type tag ${t}`);
    }
  }
  return [{ address, args }];
}

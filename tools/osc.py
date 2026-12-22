"""Minimal OSC-over-UDP client for AbletonOSC (no dependencies). Used by osc_ping.py and inventory.py."""
import socket, struct, time

SEND = ("127.0.0.1", 11000)
RECV_PORT = 11001


def _pad(b):
    return b + b"\0" * (4 - len(b) % 4)


def encode(address, *args):
    tags, data = ",", b""
    for a in args:
        if isinstance(a, bool):
            tags += "T" if a else "F"
        elif isinstance(a, int):
            tags += "i"; data += struct.pack(">i", a)
        elif isinstance(a, float):
            tags += "f"; data += struct.pack(">f", a)
        else:
            tags += "s"; data += _pad(str(a).encode())
    return _pad(address.encode()) + _pad(tags.encode()) + data


def decode(dgram):
    def string(i):
        j = dgram.index(b"\0", i)
        return dgram[i:j].decode("utf-8", "replace"), (j + 4) & ~3
    address, i = string(0)
    tags, i = string(i)
    args = []
    for t in tags[1:]:
        if t == "i":
            args.append(struct.unpack(">i", dgram[i:i + 4])[0]); i += 4
        elif t == "f":
            args.append(struct.unpack(">f", dgram[i:i + 4])[0]); i += 4
        elif t == "d":
            args.append(struct.unpack(">d", dgram[i:i + 8])[0]); i += 8
        elif t == "h":
            args.append(struct.unpack(">q", dgram[i:i + 8])[0]); i += 8
        elif t == "s":
            s, i = string(i); args.append(s)
        elif t == "b":
            n = struct.unpack(">i", dgram[i:i + 4])[0]; args.append(dgram[i + 4:i + 4 + n]); i += (4 + n + 3) & ~3
        elif t in "TF":
            args.append(t == "T")
        elif t == "N":
            args.append(None)
    return address, args


class Client:
    def __init__(self, port=RECV_PORT, timeout=2.0):
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.bind(("127.0.0.1", port))
        self.sock.settimeout(timeout)

    def send(self, address, *args):
        self.sock.sendto(encode(address, *args), SEND)

    def messages(self, until=None, timeout=5.0):
        """Yield (address, args) until `until(address)` is true or nothing arrives for `timeout` s."""
        end = time.time() + timeout
        while time.time() < end:
            try:
                msg = decode(self.sock.recvfrom(65535)[0])
            except socket.timeout:
                return
            end = time.time() + timeout
            yield msg
            if until and until(msg[0]):
                return

    def query(self, address, *args):
        self.send(address, *args)
        for addr, a in self.messages(until=lambda x: x == address):
            if addr == address:
                return a
        return None

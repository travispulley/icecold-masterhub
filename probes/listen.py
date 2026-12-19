# /// script
# requires-python = ">=3.11"
# ///
"""Log input report 1 from every attached MasterHub Module.

Reads only, unless --software-mode is given. That flag sends exactly one
report to the Key module (feature 03 3a 01) and one to the Dial module
(feature 03 49 01), and on exit the matching hand-back (03 3a 00 / 03 49 00).
It never issues a feature GET: a GET to a Key or Dial module in hardware mode
wedges it until replug (docs/protocol.md, lockup rule).

    uv run probes/listen.py --seconds 30 --log out.jsonl [--software-mode]

Stops early when the file given by --stop-file appears.
"""

import argparse
import fcntl
import json
import os
import selectors
import time
from pathlib import Path

VENDOR = 0x2516
MODULES = {0x01F6: "base", 0x01FE: "key", 0x0200: "fader", 0x0202: "knob", 0x0204: "roller", 0x0206: "dial"}
# Software-mode feature SET per Module family: (enter, leave). Nothing else is ever written.
SOFTWARE_MODE = {"key": (b"\x03\x3a\x01", b"\x03\x3a\x00"), "dial": (b"\x03\x49\x01", b"\x03\x49\x00")}


def hidiocsfeature(length: int) -> int:
    return (3 << 30) | (length << 16) | (ord("H") << 8) | 0x06


def find_nodes() -> dict[str, str]:
    found = {}
    for dev in sorted(Path("/sys/class/hidraw").iterdir()):
        for line in (dev / "device/uevent").read_text().splitlines():
            if line.startswith("HID_ID="):
                _bus, vendor, product = (int(x, 16) for x in line[7:].split(":"))
                if vendor == VENDOR and product in MODULES:
                    found[MODULES[product]] = f"/dev/{dev.name}"
    return found


def set_feature(fd: int, name: str, report: bytes) -> None:
    assert report in SOFTWARE_MODE[name], "only the software-mode reports are allowed"
    buf = bytearray(report.ljust(32, b"\x00"))
    fcntl.ioctl(fd, hidiocsfeature(len(buf)), buf)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seconds", type=float, default=30)
    ap.add_argument("--log", required=True)
    ap.add_argument("--stop-file")
    ap.add_argument("--software-mode", action="store_true")
    args = ap.parse_args()

    nodes = find_nodes()
    print("nodes:", nodes, flush=True)
    sel = selectors.DefaultSelector()
    fds = {}
    for name, path in nodes.items():
        fd = os.open(path, os.O_RDWR | os.O_NONBLOCK)
        fds[name] = fd
        sel.register(fd, selectors.EVENT_READ, name)

    start = time.monotonic()
    last = {}
    with open(args.log, "w") as log:
        def emit(name: str, kind: str, data: bytes) -> None:
            t = round(time.monotonic() - start, 4)
            log.write(json.dumps({"t": t, "module": name, "kind": kind, "hex": data.hex(" ")}) + "\n")
            log.flush()
            if kind != "in" or last.get(name) != data:
                print(f"{t:9.3f} {name:5} {kind:3} {data.hex(' ')}", flush=True)
            last[name] = data

        try:
            if args.software_mode:
                for name, (enter, _leave) in SOFTWARE_MODE.items():
                    if name in fds:
                        set_feature(fds[name], name, enter)
                        emit(name, "set", enter)
            while time.monotonic() - start < args.seconds:
                if args.stop_file and os.path.exists(args.stop_file):
                    break
                for key, _ in sel.select(timeout=0.25):
                    try:
                        data = os.read(key.fd, 512)
                    except BlockingIOError:
                        continue
                    # Trim to the declared payload: 01 tag len16le payload
                    n = 4 + int.from_bytes(data[2:4], "little") if len(data) >= 4 else len(data)
                    emit(key.data, "in", data[: min(n, len(data))])
        finally:
            if args.software_mode:
                for name, (_enter, leave) in SOFTWARE_MODE.items():
                    if name in fds:
                        set_feature(fds[name], name, leave)
                        emit(name, "set", leave)
    print("done", flush=True)


if __name__ == "__main__":
    main()

"""Shared pieces for MasterHub probe scripts: finding nodes and building reports.

Every report is built for one named Module family and checked against a short
allow list. Nothing outside the allow lists can be sent through this file.
Protocol and the never-send list: docs/protocol.md
"""

import os
from pathlib import Path

VENDOR = 0x2516
MODULES = {0x01F6: "base", 0x01FE: "key", 0x0200: "fader", 0x0202: "knob", 0x0204: "roller", 0x0206: "dial"}

# M0 family (Base, Fader module, Knob module): Lighting only.
M0_FAMILY = ("base", "fader", "knob")
LIGHTING_TARGET = {"base": 0x00, "fader": 0x01, "knob": 0x02}
LIGHTING_COUNT = {"base": 1, "fader": 5, "knob": 3}
M0_OUTPUT_ALLOWED = {0x2C: "effect", 0x2D: "colour", 0x2E: "brightness"}
M0_REPORT_LEN = 64
EFFECTS = ["off", "static", "breathing", "strobe", "spring", "cycling", "random", "wave", "water", "rainbow"]


def find_nodes() -> dict[str, str]:
    """Module name -> /dev/hidrawN, found by vendor and product id."""
    found = {}
    for dev in sorted(Path("/sys/class/hidraw").iterdir()):
        for line in (dev / "device/uevent").read_text().splitlines():
            if line.startswith("HID_ID="):
                _bus, vendor, product = (int(x, 16) for x in line[7:].split(":"))
                if vendor == VENDOR and product in MODULES:
                    found[MODULES[product]] = f"/dev/{dev.name}"
    return found


def m0_lighting(module: str, cmd: int, index: int, *values: int) -> bytes:
    """Output report `02 <cmd> <target> <index> <values...>` for one M0 Module. Never saves to flash."""
    if module not in M0_FAMILY:
        raise ValueError(f"{module} is not a Base, Fader or Knob module")
    if cmd not in M0_OUTPUT_ALLOWED:
        raise ValueError(f"output command {cmd:#04x} is not on the allow list")
    if module == "base":
        index = 0
    elif index != 0xFF and not 0 <= index < LIGHTING_COUNT[module]:
        raise ValueError(f"{module} has no light {index}")
    if any(not 0 <= v <= 255 for v in values):
        raise ValueError("values must be bytes")
    report = bytes([0x02, cmd, LIGHTING_TARGET[module], index, *values])
    return report.ljust(M0_REPORT_LEN, b"\x00")  # padding leaves the save byte at 0


def effect(module: str, index: int, mode: int) -> bytes:
    if not 0 <= mode < len(EFFECTS):
        raise ValueError("effect is 0-9")
    return m0_lighting(module, 0x2C, index, mode, 0)


def colour(module: str, index: int, r: int, g: int, b: int) -> bytes:
    return m0_lighting(module, 0x2D, index, r, g, b, 0)


def brightness(module: str, index: int, level: int) -> bytes:
    if not 1 <= level <= 100:
        raise ValueError("brightness is 1-100")
    return m0_lighting(module, 0x2E, index, level)


def speed(module: str, value: int) -> bytes:
    """Effect speed `02 30 <0-100>`: one per Module, no target or index byte
    (the Vendor app's Adjust_LED_Speed_CM_M0; HubDeck and kamil sent it on hardware)."""
    if module not in M0_FAMILY:
        raise ValueError(f"{module} is not a Base, Fader or Knob module")
    if not 0 <= value <= 100:
        raise ValueError("speed is 0-100")
    return bytes([0x02, 0x30, value]).ljust(M0_REPORT_LEN, b"\x00")


def send(path: str, report: bytes) -> None:
    fd = os.open(path, os.O_WRONLY)
    try:
        os.write(fd, report)
    finally:
        os.close(fd)


# --- Key module (M4315) and Dial module (M131E): software mode and Screen images ---

SCREEN_REPORT_LEN = 320
CHUNK = 312
# Feature SET (report 3) allow list per family. Byte values differ per family on purpose:
# the same byte on the other family can mean factory reset.
FEATURE_ALLOWED = {
    "key": {0x3A: "software mode", 0x34: "Screen brightness", 0x36: "Screen fill", 0x37: "Key fill"},
    "dial": {0x49: "software mode", 0x44: "Screen brightness", 0x46: "Screen fill"},
}
# Output (report 2) image commands per family, with the image size each takes.
IMAGE_ALLOWED = {
    "key": {0x36: (72, 72), 0x35: (480, 272)},
    "dial": {0x45: (240, 240)},
}


def feature(module: str, cmd: int, *values: int) -> bytes:
    if cmd not in FEATURE_ALLOWED.get(module, {}):
        raise ValueError(f"feature command {cmd:#04x} is not allowed on {module}")
    return bytes([0x03, cmd, *values]).ljust(32, b"\x00")


def software_mode(module: str, on: bool) -> bytes:
    return feature(module, 0x3A if module == "key" else 0x49, 1 if on else 0)


def screen_brightness(module: str, level: int) -> bytes:
    if not 1 <= level <= 100:  # 0 is reported to wedge the Module
        raise ValueError("Screen brightness is 1-100")
    return feature(module, 0x34 if module == "key" else 0x44, level)


def _rgb(r: int, g: int, b: int) -> tuple[int, int, int]:
    if any(not 0 <= v <= 255 for v in (r, g, b)):
        raise ValueError("colour values must be bytes")
    return r, g, b


def screen_fill(module: str, r: int, g: int, b: int) -> bytes:
    """One colour over the whole Key module Screen (`03 36`) or Dial Screen (`03 46`), no JPEG."""
    return feature(module, 0x36 if module == "key" else 0x46, *_rgb(r, g, b))


def key_fill(index: int, r: int, g: int, b: int) -> bytes:
    """One colour over one Key (`03 37 <key>`), no JPEG."""
    if not 0 <= index <= 14:
        raise ValueError("Key is 0-14")
    return feature("key", 0x37, index, *_rgb(r, g, b))


def send_feature(path: str, report: bytes) -> None:
    import fcntl

    fd = os.open(path, os.O_RDWR)
    try:
        buf = bytearray(report)
        fcntl.ioctl(fd, (3 << 30) | (len(buf) << 16) | (ord("H") << 8) | 0x06, buf)  # HIDIOCSFEATURE
    finally:
        os.close(fd)


def jpeg_size(jpeg: bytes) -> tuple[int, int]:
    """Width and height from a baseline JFIF JPEG; refuses anything else."""
    if jpeg[:4] != b"\xff\xd8\xff\xe0":
        raise ValueError("not a JFIF JPEG")
    i = 2
    while i < len(jpeg):
        marker, length = jpeg[i + 1], int.from_bytes(jpeg[i + 2 : i + 4], "big")
        if marker == 0xC0:
            return int.from_bytes(jpeg[i + 7 : i + 9], "big"), int.from_bytes(jpeg[i + 5 : i + 7], "big")
        if marker in (0xC1, 0xC2):
            raise ValueError("JPEG is not baseline")
        i += 2 + length
    raise ValueError("no frame header in JPEG")


def image_reports(module: str, cmd: int, index: int, jpeg: bytes) -> list[bytes]:
    """Reports `02 <cmd> <chunk LE16> <len LE16> <index> <last> <data>` carrying one JPEG."""
    if cmd not in IMAGE_ALLOWED.get(module, {}):
        raise ValueError(f"image command {cmd:#04x} is not allowed on {module}")
    if jpeg_size(jpeg) != IMAGE_ALLOWED[module][cmd]:
        raise ValueError(f"image is {jpeg_size(jpeg)}, needs {IMAGE_ALLOWED[module][cmd]}")
    if cmd == 0x36:
        if not 0 <= index <= 14:
            raise ValueError("Key is 0-14")
    else:
        index = 0
    chunks = [jpeg[i : i + CHUNK] for i in range(0, len(jpeg), CHUNK)]
    out = []
    for n, data in enumerate(chunks):
        head = bytes([0x02, cmd]) + n.to_bytes(2, "little") + len(data).to_bytes(2, "little")
        head += bytes([index, 1 if n == len(chunks) - 1 else 0])
        out.append((head + data).ljust(SCREEN_REPORT_LEN, b"\x00"))
    return out


def send_all(path: str, reports: list[bytes]) -> None:
    fd = os.open(path, os.O_WRONLY)
    try:
        for r in reports:
            os.write(fd, r)
    finally:
        os.close(fd)

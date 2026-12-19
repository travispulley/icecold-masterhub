# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow>=10.1"]
# ///
"""Whole-panel Key Screen image (480x272) and Screen brightness, with read-backs.

Sends software mode first, so the feature GETs that follow are safe
(a GET to the Key or Dial module in hardware mode wedges it).

    uv run probes/panel.py [--brightness 40]
"""

import argparse
import fcntl
import io
import os
import time

from PIL import Image, ImageDraw, ImageFont

import mh

KEY_X = (5, 104, 203, 303, 402)  # Key windows in the panel, from HubDeck's camera measurements
KEY_Y = (1, 101, 199)


def get_feature(path: str, report_id: int) -> bytes:
    fd = os.open(path, os.O_RDWR)
    try:
        buf = bytearray(32)
        buf[0] = report_id
        fcntl.ioctl(fd, (3 << 30) | (32 << 16) | (ord("H") << 8) | 0x07, buf)  # HIDIOCGFEATURE
        return bytes(buf)
    finally:
        os.close(fd)


def panel_image() -> bytes:
    img = Image.new("RGB", (480, 272))
    px = img.load()
    for x in range(480):
        for y in range(272):
            px[x, y] = (x * 255 // 479, 40, y * 255 // 271)  # red grows rightwards, blue downwards
    d = ImageDraw.Draw(img)
    font = ImageFont.load_default(size=20)
    for row, y in enumerate(KEY_Y):
        for col, x in enumerate(KEY_X):
            d.rectangle([x, y, x + 71, y + 71], outline="white", width=2)
            d.text((x + 36, y + 36), f"r{row}c{col}", font=font, fill="white", anchor="mm")
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=85, optimize=False, progressive=False)
    return buf.getvalue()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--brightness", type=int)
    args = ap.parse_args()
    nodes = mh.find_nodes()
    for m in ("key", "dial"):
        mh.send_feature(nodes[m], mh.software_mode(m, True))
    time.sleep(0.6)

    for m, ids in (("key", {"geometry": 0x3B, "Screen brightness": 0x3C}),
                   ("dial", {"firmware": 0x48, "geometry": 0x4B, "Screen brightness": 0x4C})):
        for label, rid in ids.items():
            print(f"{m} {label} before: {get_feature(nodes[m], rid)[:20].hex(' ')}")

    jpeg = panel_image()
    reports = mh.image_reports("key", 0x35, 0, jpeg)
    t = time.monotonic()
    mh.send_all(nodes["key"], reports)
    print(f"panel image: {len(jpeg)} bytes, {len(reports)} reports, {time.monotonic() - t:.3f} s")

    if args.brightness:
        for m, rid in (("key", 0x3C), ("dial", 0x4C)):
            mh.send_feature(nodes[m], mh.screen_brightness(m, args.brightness))
            time.sleep(0.1)
            print(f"{m} Screen brightness after: {get_feature(nodes[m], rid)[:6].hex(' ')}")


if __name__ == "__main__":
    main()

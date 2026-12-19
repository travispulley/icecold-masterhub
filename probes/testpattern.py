# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow>=10.1"]
# ///
"""Put a recognisable test pattern on every output of the MasterHub.

Keys show their number; the Dial Screen shows TOP/L/R marks; Knob rings and Fader
lights get one colour each. Leaves the Key and Dial modules in software mode so the
pattern stays up; `--handback` returns them to their built-in animation instead.

    uv run probes/testpattern.py [--no-lighting] [--handback]
"""

import argparse
import colorsys
import io
import time

from PIL import Image, ImageDraw, ImageFont

import mh


def jpeg(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=85, optimize=False, progressive=False)  # standard Huffman tables
    return buf.getvalue()


def key_image(n: int) -> bytes:
    r, g, b = (int(c * 255) for c in colorsys.hsv_to_rgb(n / 15, 0.75, 0.55))
    img = Image.new("RGB", (72, 72), (r, g, b))
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 71, 71], outline="white")
    d.polygon([(2, 2), (16, 2), (2, 16)], fill="white")  # marks the top-left corner
    d.text((36, 38), str(n), font=ImageFont.load_default(size=36), fill="white", anchor="mm")
    return jpeg(img)


def dial_image() -> bytes:
    img = Image.new("RGB", (240, 240), (10, 30, 70))
    d = ImageDraw.Draw(img)
    d.ellipse([4, 4, 235, 235], outline="white", width=3)
    d.polygon([(120, 14), (100, 50), (140, 50)], fill="yellow")  # arrow pointing to the top
    big, small = ImageFont.load_default(size=44), ImageFont.load_default(size=30)
    d.text((120, 78), "TOP", font=small, fill="yellow", anchor="mm")
    d.text((120, 130), "DIAL", font=big, fill="white", anchor="mm")
    d.text((34, 130), "L", font=small, fill=(255, 80, 80), anchor="mm")
    d.text((206, 130), "R", font=small, fill=(80, 255, 80), anchor="mm")
    return jpeg(img)


KNOB_COLOURS = {0: (255, 0, 0), 1: (0, 255, 0), 2: (0, 0, 255)}
FADER_COLOURS = {0: (255, 0, 0), 1: (255, 200, 0), 2: (0, 255, 0), 3: (0, 255, 255), 4: (0, 0, 255)}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-lighting", action="store_true")
    ap.add_argument("--handback", action="store_true")
    args = ap.parse_args()
    nodes = mh.find_nodes()

    if args.handback:
        for m in ("key", "dial"):
            mh.send_feature(nodes[m], mh.software_mode(m, False))
        print("Key and Dial modules handed back to hardware mode")
        return

    for m in ("key", "dial"):
        mh.send_feature(nodes[m], mh.software_mode(m, True))
    time.sleep(0.6)

    t = time.monotonic()
    for n in range(15):
        mh.send_all(nodes["key"], mh.image_reports("key", 0x36, n, key_image(n)))
    print(f"15 Key images in {time.monotonic() - t:.3f} s")
    dj = dial_image()
    t = time.monotonic()
    mh.send_all(nodes["dial"], mh.image_reports("dial", 0x45, 0, dj))
    print(f"Dial image, {len(dj)} bytes, in {time.monotonic() - t:.3f} s")

    if not args.no_lighting:
        def light(module, report):
            mh.send(nodes[module], report)
            time.sleep(0.12)

        light("base", mh.effect("base", 0, 1))
        light("base", mh.colour("base", 0, 255, 255, 255))
        for module, colours in (("knob", KNOB_COLOURS), ("fader", FADER_COLOURS)):
            light(module, mh.effect(module, 0xFF, 1))
            for i, rgb in colours.items():
                light(module, mh.colour(module, i, *rgb))
        print("Lighting: Base white; Knob 0 red, 1 green, 2 blue; Fader 0 red, 1 yellow, 2 green, 3 cyan, 4 blue")


if __name__ == "__main__":
    main()

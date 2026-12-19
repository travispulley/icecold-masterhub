# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow>=10.1"]
# ///
"""Play Lighting effects one after another on every attached Base, Fader and Knob module,
labelled on the Screens (Keys show the effect number, the Dial its name) so a watcher can
say which one looked wrong. Colour is set first, since only static, breathing, strobe and
spring show it. Expects software mode already on (`calibrate.py init`).

    uv run probes/effects.py [--effects 0,2,3] [--hold 10] [--speed 50] [--colour 160,0,255]
"""

import argparse
import io
import time

from PIL import Image, ImageDraw, ImageFont

import mh

LEFTS, TOPS = (0, 100, 200, 300, 400), (0, 99, 198)
BRIGHTNESS = {"base": 10, "fader": 10, "knob": 4}  # Travis's comfortable levels


def jpeg(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=85, optimize=False, progressive=False)
    return buf.getvalue()


def label(nodes: dict[str, str], n: int, name: str, key_text: str | None = None) -> None:
    panel = Image.new("RGB", (480, 272))
    d = ImageDraw.Draw(panel)
    for y in TOPS:
        for x in LEFTS:
            d.text((x + 40, y + 37), key_text or str(n), font=ImageFont.load_default(size=48), fill="white", anchor="mm")
    mh.send_all(nodes["key"], mh.image_reports("key", 0x35, 0, jpeg(panel)))
    if "dial" in nodes:
        dial = Image.new("RGB", (240, 240))
        d = ImageDraw.Draw(dial)
        d.text((120, 95), str(n), font=ImageFont.load_default(size=60), fill="white", anchor="mm")
        d.text((120, 155), name, font=ImageFont.load_default(size=34), fill=(255, 220, 80), anchor="mm")
        mh.send_all(nodes["dial"], mh.image_reports("dial", 0x45, 0, jpeg(dial)))


def to_all(nodes: dict[str, str], build) -> None:
    for module in mh.M0_FAMILY:
        if module in nodes:
            mh.send(nodes[module], build(module))
            time.sleep(0.15)  # far below the Fader module's reported Lighting rate limit


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--effects", type=lambda s: [int(v) for v in s.split(",")], default=[0, 2, 3, 4, 5, 6, 7, 8, 9])
    ap.add_argument("--hold", type=float, default=10)
    ap.add_argument("--speed", type=int, help="send effect speed (02 30) once before the effects")
    ap.add_argument("--colour", type=lambda s: tuple(int(v) for v in s.split(",")), default=(160, 0, 255))
    ap.add_argument("--end", default="static", help="effect to leave on at the end")
    args = ap.parse_args()
    nodes = mh.find_nodes()
    print("Lighting on:", ", ".join(m for m in mh.M0_FAMILY if m in nodes))

    to_all(nodes, lambda m: mh.brightness(m, 0xFF, BRIGHTNESS[m]))
    to_all(nodes, lambda m: mh.colour(m, 0xFF, *args.colour))
    if args.speed is not None:
        to_all(nodes, lambda m: mh.speed(m, args.speed))
        print(f"speed {args.speed}")
    for n in args.effects:
        name = mh.EFFECTS[n]
        label(nodes, n, name, None if args.speed is None else f"s{args.speed}")
        to_all(nodes, lambda m: mh.effect(m, 0xFF, n))
        print(f"{time.strftime('%H:%M:%S')} effect {n} {name}", flush=True)
        time.sleep(args.hold)
    end = mh.EFFECTS.index(args.end)
    to_all(nodes, lambda m: mh.effect(m, 0xFF, end))
    label(nodes, end, args.end)
    print(f"left on {args.end}")


if __name__ == "__main__":
    main()

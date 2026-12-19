# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow>=10.1"]
# ///
"""Key window calibration, Key image placement, layers and solid fills on the Key module.

Each step is its own command so Travis can look between them. `init` puts the Key and
Dial modules in software mode once; later commands send no mode change, so what is on
the Screen stays until replaced. Nothing here issues a feature GET except `fill
--readback`, which sends software mode itself first (the lockup rule in
docs/protocol.md).

    uv run probes/calibrate.py init
    uv run probes/calibrate.py windows [--lefts 0,100,200,300,400] [--rights ...] [--tops ...] [--bottoms ...]
    uv run probes/calibrate.py align [--dx 0] [--dy 0] [--rounds 4]
    uv run probes/calibrate.py key 7 [--colour 200,0,200]
    uv run probes/calibrate.py fill key 3 0,200,0 | fill screen 0,0,200 | fill dial 200,100,0 [--readback]
    uv run probes/calibrate.py handback

`--preview FILE.png` on any image command also writes what was sent, for comparison.
"""

import argparse
import fcntl
import io
import os
import random
import time

from PIL import Image, ImageDraw, ImageFont

import mh

W, H = 480, 272
# Prior for the Key windows: the Vendor app's calibration defaults as HubDeck reports them
# (79x75 px windows, columns 100 apart, rows 99 apart, from (0, 0)). Edges are inclusive.
LEFTS = (0, 100, 200, 300, 400)
RIGHTS = (78, 178, 278, 378, 478)
TOPS = (0, 99, 198)
BOTTOMS = (74, 173, 271)
# Where a 72x72 Key image lands in the panel, from HubDeck's camera measurement (align.rs).
SLOT_X = (5, 104, 203, 303, 402)
SLOT_Y = (1, 101, 199)


def ints(s: str) -> tuple[int, ...]:
    return tuple(int(v) for v in s.split(","))


def jpeg(img: Image.Image, quality: int = 90) -> bytes:
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=quality, optimize=False, progressive=False)
    return buf.getvalue()


def font(size: int) -> ImageFont.ImageFont:
    return ImageFont.load_default(size=size)


def windows_image(lefts, rights, tops, bottoms) -> Image.Image:
    """Red outside the candidate windows, dark inside, a 1 px white frame on each candidate edge.

    Per side, what shows at the bezel says where the real edge is:
    white line = exact; red beyond the white = window reaches further; no white = window is smaller.
    Grid lines every 10 px (dark red outside, grey inside) let a big miss be counted.
    """
    img = Image.new("RGB", (W, H), (190, 20, 20))
    d = ImageDraw.Draw(img)
    for x in range(0, W, 10):
        d.line([(x, 0), (x, H - 1)], fill=(110, 0, 0))
    for y in range(0, H, 10):
        d.line([(0, y), (W - 1, y)], fill=(110, 0, 0))
    for row, (t, b) in enumerate(zip(tops, bottoms)):
        for col, (l, r) in enumerate(zip(lefts, rights)):
            d.rectangle([l, t, r, b], fill=(15, 15, 35))
            for x in range((l // 10 + 1) * 10, r, 10):
                d.line([(x, t), (x, b)], fill=(60, 60, 85))
            for y in range((t // 10 + 1) * 10, b, 10):
                d.line([(l, y), (r, y)], fill=(60, 60, 85))
            d.rectangle([l, t, r, b], outline=(255, 255, 255), width=1)
            cx, cy = (l + r) // 2, (t + b) // 2
            d.text((cx, cy), str(row * 5 + col), font=font(26), fill=(255, 230, 120), anchor="mm")
            small = font(11)
            d.text((l + 4, cy), str(l), font=small, fill=(200, 200, 220), anchor="lm")
            d.text((r - 3, cy), str(r), font=small, fill=(200, 200, 220), anchor="rm")
            d.text((cx, t + 3), str(t), font=small, fill=(200, 200, 220), anchor="mt")
            d.text((cx, b - 2), str(b), font=small, fill=(200, 200, 220), anchor="mb")
    return img


def noise_image(seed: int = 0x2545F491) -> Image.Image:
    """Black and white noise in 3 px cells, as HubDeck's align.rs: a 1 px shift shows as a jump."""
    rnd = random.Random(seed)
    small = Image.new("L", (W // 3 + 1, H // 3 + 1))
    small.putdata([230 if rnd.random() < 0.5 else 30 for _ in range(small.width * small.height)])
    return small.resize((small.width * 3, small.height * 3), Image.NEAREST).crop((0, 0, W, H)).convert("RGB")


def key_image(n: int, rgb: tuple[int, int, int]) -> Image.Image:
    img = Image.new("RGB", (72, 72), rgb)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 71, 71], outline="white")
    d.text((36, 37), str(n), font=font(34), fill="white", anchor="mm")
    return img


def save_preview(img: Image.Image, path: str | None) -> None:
    if path:
        img.save(path)
        print(f"preview: {path}")


def send_panel(node: str, img: Image.Image) -> None:
    data = jpeg(img)
    reports = mh.image_reports("key", 0x35, 0, data)
    t = time.monotonic()
    mh.send_all(node, reports)
    print(f"whole-panel image: {len(data)} bytes, {len(reports)} reports, {1000 * (time.monotonic() - t):.1f} ms")


def send_keys(node: str, images: dict[int, Image.Image]) -> None:
    reports = [r for n, img in images.items() for r in mh.image_reports("key", 0x36, n, jpeg(img))]
    t = time.monotonic()
    mh.send_all(node, reports)
    print(f"{len(images)} Key image(s), {len(reports)} reports, {1000 * (time.monotonic() - t):.1f} ms")


def get_feature(path: str, report_id: int) -> bytes:
    """Feature GET. Only call right after this process sent software mode (lockup rule)."""
    fd = os.open(path, os.O_RDWR)
    try:
        buf = bytearray(32)
        buf[0] = report_id
        fcntl.ioctl(fd, (3 << 30) | (32 << 16) | (ord("H") << 8) | 0x07, buf)  # HIDIOCGFEATURE
        return bytes(buf)
    finally:
        os.close(fd)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--preview")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("init")
    p.add_argument("--brightness", type=int, default=40)
    p = sub.add_parser("windows")
    p.add_argument("--lefts", type=ints, default=LEFTS)
    p.add_argument("--rights", type=ints, default=RIGHTS)
    p.add_argument("--tops", type=ints, default=TOPS)
    p.add_argument("--bottoms", type=ints, default=BOTTOMS)
    p = sub.add_parser("align")
    p.add_argument("--dx", type=int, default=0)
    p.add_argument("--dy", type=int, default=0)
    p.add_argument("--xs", type=ints, default=SLOT_X)
    p.add_argument("--ys", type=ints, default=SLOT_Y)
    p.add_argument("--rounds", type=int, default=4)
    p.add_argument("--hold", type=float, default=1.5)
    p = sub.add_parser("key")
    p.add_argument("index", type=int, nargs="+")
    p.add_argument("--colour", type=ints, default=(200, 0, 200))
    p = sub.add_parser("fill")
    p.add_argument("target", choices=["key", "screen", "dial"])
    p.add_argument("args", nargs="+", help="[key index] R,G,B")
    p.add_argument("--readback", action="store_true", help="software mode SET, the fill, then GET 0x03")
    sub.add_parser("handback")
    args = ap.parse_args()

    nodes = mh.find_nodes()
    key = nodes["key"]

    if args.cmd == "init":
        for m in ("key", "dial"):
            if m in nodes:
                mh.send_feature(nodes[m], mh.software_mode(m, True))
        time.sleep(0.6)
        for m in ("key", "dial"):
            if m in nodes:
                mh.send_feature(nodes[m], mh.screen_brightness(m, args.brightness))
        print(f"Key and Dial modules in software mode, Screen brightness {args.brightness}")

    elif args.cmd == "windows":
        img = windows_image(args.lefts, args.rights, args.tops, args.bottoms)
        save_preview(img, args.preview)
        send_panel(key, img)
        print(f"lefts {args.lefts} rights {args.rights} tops {args.tops} bottoms {args.bottoms}")

    elif args.cmd == "align":
        panel = noise_image()
        squares = {
            row * 5 + col: panel.crop((x + args.dx, y + args.dy, x + args.dx + 72, y + args.dy + 72))
            for row, y in enumerate(args.ys)
            for col, x in enumerate(args.xs)
        }
        save_preview(panel, args.preview)
        for i in range(args.rounds):
            print(f"round {i + 1}: whole panel")
            send_panel(key, panel)
            time.sleep(args.hold)
            print(f"round {i + 1}: 15 Key images cut at x {args.xs} y {args.ys} moved by ({args.dx}, {args.dy})")
            send_keys(key, squares)
            time.sleep(args.hold)

    elif args.cmd == "key":
        imgs = {n: key_image(n, args.colour) for n in args.index}
        save_preview(next(iter(imgs.values())), args.preview)
        send_keys(key, imgs)

    elif args.cmd == "fill":
        rgb = ints(args.args[-1])
        if args.target == "key":
            module, report = "key", mh.key_fill(int(args.args[0]), *rgb)
        else:
            module = "key" if args.target == "screen" else "dial"
            report = mh.screen_fill(module, *rgb)
        if args.readback:
            mh.send_feature(nodes[module], mh.software_mode(module, True))
            time.sleep(0.6)
        t = time.monotonic()
        mh.send_feature(nodes[module], report)
        print(f"sent {report[:7].hex(' ')} to {module} in {1000 * (time.monotonic() - t):.1f} ms")
        if args.readback:
            print(f"GET 0x03: {get_feature(nodes[module], 0x03)[:8].hex(' ')}")

    elif args.cmd == "handback":
        for m in ("key", "dial"):
            if m in nodes:
                mh.send_feature(nodes[m], mh.software_mode(m, False))
        print("Key and Dial modules handed back to hardware mode")


if __name__ == "__main__":
    main()

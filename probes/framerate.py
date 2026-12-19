# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow>=10.1"]
# ///
"""How many frames a second the Key Screen (whole-panel image) and the Dial Screen take.

Sends frames at a fixed rate (or as fast as writes go, --fps 0) for a few seconds, then one
green END frame. A yellow bar moves at the same speed whatever the rate: it crosses the
Screen in exactly 2 s while the Screen keeps up. Stutter means frames were dropped; a slower
crossing, or motion that goes on after the script prints "END sent", means they queue.
Every write is timed: a write that blocks is the device pushing back.

Expects software mode already on (`calibrate.py init`); sends no mode change and no GET.

    uv run probes/framerate.py key --fps 10
    uv run probes/framerate.py dial --fps 0 --weight heavy
    uv run probes/framerate.py both --fps 15
"""

import argparse
import io
import random
import statistics
import threading
import time

from PIL import Image, ImageDraw, ImageFont

import mh

SIZES = {"key": (480, 272), "dial": (240, 240)}
CMD = {"key": 0x35, "dial": 0x45}
CROSSING_S = 2.0
NFRAMES = 120


def jpeg(img: Image.Image, quality: int) -> bytes:
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=quality, optimize=False, progressive=False)
    return buf.getvalue()


def frame(module: str, k: int, fps: float, heavy: bool) -> Image.Image:
    w, h = SIZES[module]
    img = Image.new("RGB", (w, h))
    d = ImageDraw.Draw(img)
    for y in range(0, h, 4):
        d.rectangle([0, y, w, y + 3], fill=(20, 30 + y * 60 // h, 70))
    x = int(k * w / (CROSSING_S * fps)) % w
    d.rectangle([x - 8, 0, x + 8, h], fill=(250, 210, 40))
    d.text((w // 2, h // 2), str(k % 100), font=ImageFont.load_default(size=h // 3), fill="white", anchor="mm")
    if heavy:  # snow, so a frame weighs what a busy picture does
        rnd = random.Random(k)
        for _ in range(w * h // 250):
            sx, sy, r = rnd.randrange(w), rnd.randrange(h), rnd.randint(1, 3)
            d.rectangle([sx - r, sy - r, sx + r, sy + r], fill=(235, 242, 255))
    return img


def end_frame(module: str) -> bytes:
    w, h = SIZES[module]
    img = Image.new("RGB", (w, h), (0, 160, 60))
    ImageDraw.Draw(img).text((w // 2, h // 2), "END", font=ImageFont.load_default(size=h // 3), fill="white", anchor="mm")
    return jpeg(img, 85)


def run(module: str, node: str, fps: float, seconds: float, heavy: bool, out: dict) -> None:
    quality = 90 if heavy else 80
    shown_fps = fps or 30.0  # bar speed is set per frame; flat out assumes ~30
    frames = [jpeg(frame(module, k, shown_fps, heavy), quality) for k in range(NFRAMES)]
    reports = [mh.image_reports(module, CMD[module], 0, f) for f in frames]
    writes = []
    start = time.monotonic()
    k = 0
    while time.monotonic() - start < seconds:
        if fps:
            due = start + k / fps
            if (wait := due - time.monotonic()) > 0:
                time.sleep(wait)
        t = time.monotonic()
        mh.send_all(node, reports[k % NFRAMES])
        writes.append(time.monotonic() - t)
        k += 1
    elapsed = time.monotonic() - start
    mh.send_all(node, mh.image_reports(module, CMD[module], 0, end_frame(module)))
    out[module] = {
        "frames": k,
        "fps": k / elapsed,
        "kb": statistics.mean(map(len, frames)) / 1024,
        "write_ms": 1000 * statistics.mean(writes),
        "write_max_ms": 1000 * max(writes),
        "end": time.strftime("%H:%M:%S"),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("module", choices=["key", "dial", "both"])
    ap.add_argument("--fps", type=float, default=10, help="0 = as fast as writes go")
    ap.add_argument("--seconds", type=float, default=6)
    ap.add_argument("--weight", choices=["light", "heavy"], default="light")
    args = ap.parse_args()
    nodes = mh.find_nodes()
    modules = ["key", "dial"] if args.module == "both" else [args.module]
    out: dict = {}
    threads = [
        threading.Thread(target=run, args=(m, nodes[m], args.fps, args.seconds, args.weight == "heavy", out))
        for m in modules
    ]
    print(f"sending {args.weight} frames at {args.fps or 'max'} fps for {args.seconds:g} s; the bar should cross in {CROSSING_S:g} s")
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    for m, r in out.items():
        print(
            f"{m}: {r['frames']} frames, {r['fps']:.1f} fps sent, ~{r['kb']:.1f} KB a frame, "
            f"write {r['write_ms']:.1f} ms mean / {r['write_max_ms']:.1f} ms max; END sent {r['end']}"
        )


if __name__ == "__main__":
    main()

# /// script
# requires-python = ">=3.11"
# ///
"""Set Lighting on the Base, Fader module and Knob module. Nothing is saved to flash,
so a replug brings back the power-on rainbow.

    uv run probes/lighting.py brightness 10
    uv run probes/lighting.py effect static --module knob --index 2
    uv run probes/lighting.py colour 255 80 0 --module fader
    uv run probes/lighting.py speed 50 --module knob   (one per Module, no --index)
"""

import argparse
import time

import mh


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["brightness", "effect", "colour", "speed"])
    ap.add_argument("values", nargs="+")
    ap.add_argument("--module", choices=[*mh.M0_FAMILY, "all"], default="all")
    ap.add_argument("--index", type=lambda s: int(s, 0), default=0xFF, help="one light, default all")
    args = ap.parse_args()

    nodes = mh.find_nodes()
    for module in mh.M0_FAMILY if args.module == "all" else [args.module]:
        if module not in nodes:
            print(f"{module}: not attached")
            continue
        if args.what == "brightness":
            report = mh.brightness(module, args.index, int(args.values[0]))
        elif args.what == "effect":
            v = args.values[0]
            report = mh.effect(module, args.index, mh.EFFECTS.index(v) if v in mh.EFFECTS else int(v))
        elif args.what == "speed":
            report = mh.speed(module, int(args.values[0]))
        else:
            report = mh.colour(module, args.index, *(int(v) for v in args.values[:3]))
        mh.send(nodes[module], report)
        print(f"{module}: sent {report[:9].hex(' ')}")
        time.sleep(0.15)  # stay far below the Fader module's reported Lighting rate limit


if __name__ == "__main__":
    main()

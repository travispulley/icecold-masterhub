#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["websockets>=13"]
# ///
"""light: sets one Light, or every Light on a Module, and prints what the Service echoed back.

    uv run light.py [--to ws://127.0.0.1:2516/ws] <light> [--module <name>] [--colour #rrggbb] [--brightness 1-100]
                    [--effect <effect>]

<light> is base, fader:0 to fader:4, knob:0 to knob:2, or fader or knob for every Light on that Module. It means the first
Module of its kind, whose Module name is the kind; --module names another (--module fader2: the second Fader module the
Service saw). What you leave out stays as it is. With none of the three it changes nothing and prints the Light as it is
now. uv fetches the one library it needs (websockets) the first time, so that run needs the network.

It shows a Client in a second language: a write, matched to its echo by `id`, and the `error` the Service answers instead
when a value is wrong (the Service checks every value; this script checks only which Light you named).

What it changes: the hand-set Light you name, and it does not put it back. Each run is one undo step, so the Bench's undo
puts it back. Where a Placement shows on that Light, you change the hand-set Light beneath it, seen once the Placement
lets go; it says so.
Exit codes: 0 done, 1 the Service refused the write (its message is printed), 2 a wrong command line, 3 nothing answers at
--to or the Service closed the connection.
"""
import argparse
import json
import re
import sys
import uuid

from websockets.exceptions import ConnectionClosed, InvalidHandshake, InvalidURI
from websockets.sync.client import connect

COUNT = {"base": 1, "fader": 5, "knob": 3}  # Lights on a Module of each kind
SPOKEN = {"base": "Base", "fader": "Fader module", "knob": "Knob module"}


def which(text):
    """`base`, `fader`, `fader:2`, ... as (kind, index); index is None for a whole Module."""
    kind, colon, index = text.partition(":")
    if kind in COUNT and not colon:
        return kind, None
    if kind in ("fader", "knob") and index.isdigit() and int(index) < COUNT[kind]:
        return kind, int(index)
    raise argparse.ArgumentTypeError(f"{text} is not base, fader, fader:0 to fader:4, knob or knob:0 to knob:2")


def fail(code, line):
    print(f"light: {line}", file=sys.stderr)
    sys.exit(code)


def describe(place, light):
    return f"{place}: {light['colour']}, brightness {light['brightness']}, {light['effect']}"


parser = argparse.ArgumentParser(prog="light.py", description="Set a Light on the MasterHub through the Service.")
parser.add_argument("--to", default="ws://127.0.0.1:2516/ws", help="the Service's WebSocket (default %(default)s)")
parser.add_argument("light", type=which, help="base, fader, fader:N, knob or knob:N")
parser.add_argument("--module", help="the Module name, when it is not the first of its kind: base2, fader2, knob3")
parser.add_argument("--colour", help="#rrggbb")
parser.add_argument("--brightness", type=int, help="1 to 100")
parser.add_argument("--effect", help="off, static, breathing, strobe, spring, cycling, random, wave, water or rainbow")
args = parser.parse_args()  # a wrong command line exits 2
kind, index = args.light
module = args.module or kind  # a Module name: the kind, or the kind and a number from 2 up
if not re.fullmatch(kind + r"\d*", module):  # of the right kind; whether there is such a Module is the Service's to say
    parser.error(f"{module} is not a {SPOKEN[kind]}: its names are {kind}, {kind}2, {kind}3 and so on")
# The Lights as Places: a Module's name, and the index on it for a Fader or a Knob.
places = [module] if kind == "base" else [f"{module}:{i}" for i in range(COUNT[kind]) if index in (None, i)]

try:
    with connect(args.to, open_timeout=5) as ws:  # a script sends no Origin header, so the Service lets it in
        hello = json.loads(ws.recv(timeout=5))  # sent at once on connect: everything the Service holds
        shown = {s["place"] for s in hello["shown"]["lights"]}  # Places where a Placement shows over the hand-set Light
        write = {k: v for k, v in (("colour", args.colour), ("brightness", args.brightness), ("effect", args.effect)) if v is not None}
        if not write:  # nothing to set: say what the hand-set look holds
            entry = hello["modules"].get(module)  # keyed by Module name; a name no Module has had is not there
            if entry is None:
                fail(1, f"there is no Module {module}")
            for place in places:  # a Base holds its one `light`; a Fader or Knob module a list, `faders` or `knobs`
                light = entry["light"] if kind == "base" else entry[kind + "s"][int(place.partition(":")[2])]["light"]
                print(describe(place, light) + ("  (a Placement shows over it)" if place in shown else ""))
            sys.exit(0)
        id = f"light-{uuid.uuid4().hex[:8]}"  # copied into our own copy of each echo, and into an error
        ws.send(json.dumps({"type": "light", "module": module, **({} if index is None else {"index": index}), **write, "id": id}))
        echoed = 0
        while echoed < len(places):  # one echo per Light, each in full; other Clients' echoes and Control events pass by
            m = json.loads(ws.recv(timeout=5))
            if m.get("id") != id:
                continue
            if m["type"] == "error":
                fail(1, f"the Service refused it: {m['message']} ({m['code']})")
            place = module if kind == "base" else f"{module}:{m['index']}"
            print(describe(place, m) + ("  (a Placement shows over it)" if place in shown else ""))
            echoed += 1
except InvalidURI as e:
    fail(2, str(e))
except TimeoutError:
    fail(3, f"the Service at {args.to} did not answer within 5 s")
except (OSError, InvalidHandshake):
    fail(3, f"nothing answers at {args.to}: is the Service running?")
except ConnectionClosed:
    fail(3, "the Service closed the connection")

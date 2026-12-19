# Service messages

Status: **decided** 2026-12-08 in Define the Service's messages; hardware results from Calibrate the Key windows and try the untried outputs folded in 2026-12-09. Updated 2026-12-09 for the Bench iteration: saved state, Presets, undo and redo, `gesture`, re-joining after a resume. Updated 2026-12-09 for Applets: `shown` and `/shown/...`, the `hello` at once, the idle picture gone; placing Applets (`place`, `placement`, `applets`, `applet-log`, and `applets` and `placements` in `hello`); the Placements saved with the state and carried by Presets, undo and redo; uploaded files (`file`, `/file/...`). Updated 2026-12-10 for the simulated MasterHub (`bun run sim`): `simulated` in `hello`, `simulate`, and the `not-simulated` error; and for the worked examples, a third Applet folder: `example` in each Applet listed. Updated 2026-12-10 for many MasterHubs: the Service drives any number of Bases and Modules, each Module under a Module name; `module` is a Module name everywhere, and is added to Control events; each `hello` entry gains `kind`, `hub`, `pad` and `serial`; the `module` message carries the Module's whole entry; Places, `shown`, `/shown/...` and `/image/...` take Module names; the `module` write (`swap`, `forget`); `simulate` names a Module and adds MasterHubs; saved state is version 2, with `modules.json` beside it. `protocol` stays 1: with one MasterHub of one Module of each kind every message is what it was, with fields added. Updated 2026-12-10 for as it lies: each `hello` entry, and so each `module` message, gains `cells` and `turn`, where the Module lies on its Base; nothing else changes, and `protocol` stays 1. Updated 2026-12-11 for Key pixels: a Key module's `screen` gains `width` and `height`, and each of its `keys` its `window` and its `nudge`; the `nudge` write and echo; `protocol` stays 1. Updated 2026-12-11 for the Roller module: a sixth kind, `roller`, with an entry in `hello` and a `module` message like any other Module's, and a `turn` of `90`, which the table gave no Module before; the Service only listens to it, and never writes to it; its two rollers are Places (`roller:0`, `roller:1`), and an Applet's `places` may ask for `rollers`. Nothing else changes, and `protocol` stays 1. Updated 2026-12-11 for the history list: `history`, alone and in `hello`, gains `steps`, every undo and redo step in words (with the colour before and after where it changed one, and when it was made), and `at`, how many of them are in force; the `undo` and `redo` writes gain an optional `steps`, to go several steps as one action. `undo` and `redo` in `history` mean what they did, a plain `undo` or `redo` does what it did, and `protocol` stays 1. Updated 2026-12-11 for the void: the Service sends a Key Screen's void pixels black unless that Module's void is `shown`; a Key module's `screen` gains `void`, and the `screen` write and echo an optional `void`; saved state gains `void`; `protocol` stays 1. Updated 2026-12-11 for dark when idle: `hello` gains `settings`, `dark` and `display`; the `settings` write and echo; the `dark` message, both ways; with `firstTouch` `wake` the Control events of the touch that wakes a dark MasterHub are told to no one; saved beside the state, `settings.json`; `protocol` stays 1, and with the default, `never`, nothing changes for a Client that sends neither. The bytes behind every message are in [protocol.md](protocol.md).

What the Service and a Client say to each other. Rules this rests on, from How the browser reaches the MasterHub and What the demo web app shows: messages speak the glossary, never the wire; several Clients, no ownership, last write wins; the Service keeps every MasterHub's state and makes every JPEG.

## Connection

- One localhost port serves the Bench page (`/`), the WebSocket (`/ws`), the fitted images (`/image/...`), what the Screens show (`/shown/...`) and uploaded files (`/file/...`), see below. It listens on `127.0.0.1` port 2516 (the MasterHub's USB vendor id) and nowhere else.
- Text frames carry one JSON object each. Binary frames carry images (see "`image`") and uploaded files (see "`file`").
- Every message has a `type`. Unknown fields are ignored, and a Client ignores a message whose `type` it does not know, so fields and message types can be added later without a version bump: that is how `history` and `preset` came in at protocol 1, and how a Bench page from before them keeps working with a newer Service. `protocol` in `hello` changes only when an existing field changes meaning.

## Words used in fields

| Field | Values |
| --- | --- |
| `module` | a Module name: the Module's kind, `"base"`, `"key"`, `"fader"`, `"knob"`, `"dial"` or `"roller"`, for the first Module of a kind, and the kind with a number from 2 up for each later one: `"key2"`, `"fader3"` (see "Module names") |
| `kind` | `"base"`, `"key"`, `"fader"`, `"knob"`, `"dial"`, `"roller"`: what a Module is. A Module name begins with its kind. |
| `index` | on its Module: Key 0-14 (row by row from top-left), Fader 0-4 (left to right), Knob 0 bottom-left, 1 bottom-right, 2 top-centre, roller 0 or 1 (see `clicks`). Absent for a Dial and a Base. |
| `down` | `true` while a Key, Knob or the Dial is pressed |
| `at` | Fader position, 0 (bottom) to 100 (top) |
| `clicks` | Knob or Dial turn: `+1` one click clockwise, `-1` one click counter-clockwise. A roller's: `+1` for a step one way, `-1` for the other (the report bytes `01` and `00`). With the Roller module right way up (lying across, its contact end on the right), `+1` is down (the roller's top pushed toward a person sitting at the Module's bottom edge) and `-1` is up; `index` 0 is the right roller, at the contact end, and `index` 1 the left. What was seen, on one unit on 2026-12-11, by listening while one roller was pushed one way: `index` 1 is the left roller, the one at the end away from the contacts, and its top pushed up (away from a person sitting at the Module's bottom edge) gives `00`, `-1`. What follows from that, from the firmware reading and from there being two rollers: `index` 0 is the right roller, and `+1` is down on both; the Vendor app reads the bytes the same way. Both rollers were heard both ways on the device on 2026-12-10, with no note of which roller or which way each was. Many arrive in one short stroke: a Click of a roller is one report from the Module, not one detent, and on the vendor firmware some are lost in a fast stroke. |
| `colour` | `"#rrggbb"` |
| `brightness` | 1 to 100 (Lighting and Screens alike; 0 is never sent to a Module) |
| `effect` | `"off"`, `"static"`, `"breathing"`, `"strobe"`, `"spring"`, `"cycling"`, `"random"`, `"wave"`, `"water"`, `"rainbow"`. All ten are proven on the hardware. Each Module runs its effects on its own clock, so the same effect on two Modules is in step only as far as the Service sent them together. |
| `id` | optional, any string a Client puts on a write; copied into its echo and any error |
| `gesture` | optional, a string of at most 64 characters on a `light` or `screen` write; writes of one gesture are one undo step (see "Undo and redo") |
| `slot` | Preset slot, 0 to 5. The Bench shows 1 to 6; messages and errors that name a slot to a person say 1 to 6. |
| `place` | a Place: its Module's name and, for a Key, Fader, Knob or roller, `:` and its index there; the Module's name alone for a Dial or a Base. On the first Module of each kind: `key:0` to `key:14`, `fader:0` to `fader:4`, `knob:0` to `knob:2`, `dial`, `base`, `roller:0` and `roller:1` (27 in all). On later ones: `key2:3`, `fader2:0`, `dial2`, `base2`, `roller2:1`. Place order is Keys, Faders, Knobs, Dials, Bases, rollers; within a kind by Module (`key` before `key2`), then by index. A roller Place has no Light and no picture: an Applet on it hears its turns, and nothing is written to the Roller module. An LED is a Place too: its Light's Place, a dot, and the LED's number in that Light: `knob:0.2` (0 to 2 in a ring), `fader:3.7` (0 to 7 in a track), `base.14` (0 to 21 on a Base), `fader2:0.0`; no leading zeros. LED Places come last in Place order: those of Faders, of Knobs, then of Bases, by Module, then by the LED's number among its Module's LEDs. See "LEDs". |
| `applet` | an Applet's id: the name of its file (`solid` for `solid.ts` or `solid/index.ts`) |
| `placement` | a Placement's id, given by the Service (8 hex characters, never used for another). A Placement is always named by `placement`, so `id` keeps its one meaning. |
| `file` | an uploaded file's name: the SHA-256 of its bytes, 64 lower-case hex characters |

## Module names

The Service drives every Module it finds, however many there are of a kind and whichever Base each sits on, and knows each by a **Module name**.

- A Module name is the Module's kind, or the kind followed by a number from 2 up: `key`, `key2`, `fader3`, `dial2`, `base2`. The number has no leading zero and is at most 9999; `key1` is not a name.
- The Service binds a name to a Module's serial number the first time it sees that serial: the lowest free name of its kind. So the first Key module it ever sees is `key`, the next `key2`. A Module that reports no serial is bound by the USB port it is on instead. Seen on a port no name is bound to, it takes the name of the one Module of its kind that is bound by a port and not plugged in, when there is exactly one, and that name's port moves with it; with none, or with more than one, it is another Module and is named afresh.
- A Module keeps its name across replugs, a move to another pad or Base, and restarts. A bound name is never taken by another Module, whether or not its Module is attached. Two attached Modules that report one serial: the second is ignored, with a log line, and never appears in messages.
- The six kind names always exist, with nothing bound to them until a Module claims them, so a Service that has never seen a Module lists six absent Modules (a Roller module is `roller`, and a second `roller2`). A later name exists from when a Module claims it until it is forgotten (see "`module`" under Client to Service).
- With one MasterHub of one Module of each kind, every name is a kind.
- The bindings are kept on disk in a file of their own, outside the state: undo, redo and Presets never change which Module has which name. Only a `module` write does.

Which MasterHub a Module is on is read from its USB port (on Linux the name of its USB device in sysfs, such as `3-4.1.1.3`). A Base's own controller sits three ports below the hub at the top of the Base (`…1.4.4`, seen on one unit); a Module whose port lies under that top hub is on that Base. Each Module's `hub` is the Module name of its Base, and its `pad` its port below that top hub (`1.1.3`, or `3.1` on a pad nearer the top); a Base's `hub` is its own name and its `pad` `1.4.4`. Both are `null` when no such Base is known, or the Service cannot read the port. They say where the Module was last seen, so an absent Module keeps them. Nothing but grouping, and `cells` and `turn` below, depends on them. More than one MasterHub is proven only on the simulation: one real MasterHub exists where this was built. What is and is not known of a Module's place: [hardware.md](hardware.md#where-a-module-sits).

Where a Module lies on its Base is worked out from its pad and its kind, with the table of pads in [hardware.md](hardware.md#where-each-pad-is-on-the-bases-face), and every entry says it in two fields beside `hub` and `pad`:

- `cells`: `{ "column", "row", "columns", "rows" }`, the top left cell the Module covers and how many columns and rows it covers as it lies. A Base's face is a grid of 4 cells by 6. The frame is the same for every Base: the Base held so that its VERTICAL mark reads the right way up (the mark at the bottom right), columns counted 0 to 3 from the left and rows 0 to 5 from the top. A Module that hangs over an edge of its Base has cells outside those ranges: a `column` of -2, a `row` of -1.
- `turn`: how far the Module is turned clockwise from the right way up in that frame: `0`, `90`, `180` or `270`. Only a Roller module has a pad that gives `90`: its contacts are under an end cell, so a pad by a bottom edge holds it standing, `90`, and one by a top edge `270` (see below).
- Both are `null` when the Module is on no Base the Service knows (`hub` is `null`), on a pad the table does not hold, or on a Base the table does not fit, and `turn` is `null` whenever `cells` is. A Base has `cells` `{ "column": 0, "row": 0, "columns": 4, "rows": 6 }` and `turn` `0` when its controller is at `1.4.4`, and `null` for both otherwise: that is a Base the table does not fit, and every Module on it then has `null` for both too, whatever its pad, since on a Base wired differently a pad's name may be another pad's. A Client that draws a MasterHub from the cells of its Modules draws one whose Base has none some other way.
- They follow from `hub`, `pad` and the kind, so they change exactly when those do, and an absent Module keeps the cells of the pad it was last seen on.
- For example, a Key module on pad `3.1` has `"cells": { "column": -2, "row": 1, "columns": 4, "rows": 3 }, "turn": 0`: it hangs two columns over the Base's left edge. A Knob module on pad `2.1` has `"cells": { "column": 2, "row": 2, "columns": 2, "rows": 2 }, "turn": 180`: it lies upside down. A Roller module, 4 cells by 1, has its own rule: right way up it lies across with its contacts under its right end cell, by that cell's right edge. On pad `1.4.3` (a right edge) it has `"cells": { "column": -2, "row": 0, "columns": 4, "rows": 1 }, "turn": 0`, which is seen: it lies across row 0 and hangs two columns over the Base's left edge. On a pad by a bottom edge it stands, its contacts at the bottom: `1.1.3` gives `{ "column": 3, "row": -2, "columns": 1, "rows": 4 }`, `90`; on a pad by a top edge it stands with its contacts at the top, `270`. Only `1.4.3` has been seen; the rest follows from the rule.
- They say where the Module lies and nothing more: the Service sends a turned Module what it sends any other, so a picture on a Key module that lies on its side shows on its side. The table rests on one Base and on other projects' reports (hardware.md says which pads are seen), and the Knob module's turn has not been checked on the device, nor the Roller module's on any pad but `1.4.3`.

## Service to Client

### `hello`: everything the Service holds, sent at once on connect

Everything the Mirror draws. Every Module the Service has a name for is listed, attached or not; `present` says whether it is plugged in.

```json
{
  "type": "hello",
  "protocol": 1,
  "modules": {
    "base":  { "present": true, "kind": "base", "hub": "base", "pad": "1.4.4",
               "cells": { "column": 0, "row": 0, "columns": 4, "rows": 6 }, "turn": 0, "serial": "…",
               "firmware": "01.00.05.00",
               "leds": { "count": 22, "each": false, "seats": [ { "light": 0, "led": 0, "x": 0.0833, "y": 0 }, "... 22 in all" ] },
               "light": { "colour": "#ffffff", "brightness": 10, "effect": "static" } },
    "key":   { "present": true, "kind": "key", "hub": "base", "pad": "1.1.3",
               "cells": { "column": 0, "row": -1, "columns": 4, "rows": 3 }, "turn": 0, "serial": "…",
               "screen": { "brightness": 40, "void": "black", "panel": null, "width": 480, "height": 272, "probe": null },
               "windows": { "columns": [[1, 80], [101, 180], [200, 279], [300, 379], [399, 479]],
                            "rows": [[0, 74], [97, 174], [196, 271]], "custom": false },
               "keys": [ { "down": false, "image": "/image/key/0?r=3",
                           "window": { "x": 1, "y": 0, "width": 80, "height": 75 }, "nudge": { "x": 0, "y": 0 } }, "... 15 in all" ] },
    "fader": { "present": true, "kind": "fader", "hub": "base", "pad": "1.2.2",
               "cells": { "column": 0, "row": 4, "columns": 4, "rows": 2 }, "turn": 0, "serial": "…",
               "firmware": "01.00.05.00", "leds": { "count": 40, "each": false, "seats": [ "... 40" ] },
               "faders": [ { "at": 12, "light": { "colour": "#ff8800", "brightness": 10, "effect": "static" } }, "... 5" ] },
    "knob":  { "present": true, "kind": "knob", "hub": "base", "pad": "4.2",
               "cells": { "column": 2, "row": 2, "columns": 2, "rows": 2 }, "turn": 0, "serial": "…",
               "firmware": "01.00.05.00", "leds": { "count": 9, "each": false, "seats": [ "... 9" ] },
               "knobs": [ { "down": false, "light": { "colour": "#00ffaa", "brightness": 4, "effect": "static" } }, "... 3" ] },
    "dial":  { "present": false, "kind": "dial", "hub": null, "pad": null, "cells": null, "turn": null, "serial": null,
               "down": false,
               "screen": { "brightness": 40, "image": null } },
    "roller": { "present": true, "kind": "roller", "hub": "base", "pad": "1.4.3",
               "cells": { "column": -2, "row": 0, "columns": 4, "rows": 1 }, "turn": 0, "serial": "…",
               "rollers": [ {}, {} ] }
  },
  "presets": [ { "name": "Work", "savedAt": "2026-12-09T20:14:00Z" }, null, null, null, null, null ],
  "history": { "undo": 3, "redo": 0, "at": 3, "steps": [
    { "text": "Fader 2 Light: colour", "from": "#ffffff", "to": "#ff8800", "when": 1797020000000 }, "... 3" ] },
  "shown": { "lights": [ { "place": "base", "light": { "colour": "#ff0000", "brightness": 10, "effect": "static" } } ],
             "key": 1765311240812, "dial": 1765311240455 },
  "leds": [ { "place": "knob:0.1", "show": { "timeline": { "period": 1000, "keyframes": [
              { "at": 0, "colour": "#ff0000", "fade": false }, { "at": 500, "colour": "#000000", "fade": false } ] },
              "phase": 250, "start": 0, "placement": "3f9a01c2" } } ],
  "clock": 81234,
  "applets": [ { "applet": "solid", "name": "Solid", "description": "One colour on every Place it holds.",
                 "places": { "keys": { "min": 0, "max": 15, "shape": "any" }, "base": "optional" },
                 "settings": { "colour": { "type": "colour", "label": "Colour", "default": "#ff0000" } },
                 "builtin": true, "example": false }, "..." ],
  "placements": [ { "placement": "3f9a01c2", "applet": "solid", "places": ["key:7", "base"], "settings": {},
                    "pinned": false, "state": "running", "error": null } ],
  "settings": { "dark": { "when": "never", "minutes": 10, "firstTouch": "wake" } },
  "dark": false,
  "display": "on"
}
```

- `modules` is keyed by Module name, in this order: Bases, Key modules, Fader modules, Knob modules, Dial modules, Roller modules, each kind by number (`key`, `key2`). The six kind names are always there. With two MasterHubs it also holds `base2`, `key2` and so on, each entry in the shape of its kind above.
- Every entry has `present`; `kind`; `hub`, the Module name of the Base it is on, and `pad`, its USB port below that Base's top hub, both `null` when unknown (see "Module names"); `cells`, the cells it covers on that Base, and `turn`, how far it is turned there, both `null` when the Module is on no Base the Service knows, on a pad the table of pads does not hold, or on a Base the table does not fit (see "Module names"); and `serial`, the serial number its name is bound to, `null` while no Module has the name (and for a Module bound by its port). The rest is what a Module of its kind holds: a Base its `light`; a Key module its `screen` and 15 `keys`; a Fader module 5 `faders`; a Knob module 3 `knobs`; a Dial module `down` and its `screen`; a Roller module `rollers`, two empty objects, one for each of its rollers (it has no Light, no Screen and nothing held: a roller has no position, and a count of its turns is not state).
- A Module with Lighting (a Base, a Fader module, a Knob module) also says `firmware` and `leds` (see "LEDs"). `firmware` is the version it answered with when it last joined (`"01.00.05.00"`), `null` before its first join. `leds.count` is how many LEDs it has (22, 40, 9); `leds.each` is `true` when it lights each LED (the open firmware, whose version begins with `9`) and `false` when it lights whole Lights (the vendor firmware, and before its first join); `leds.seats` lists every LED by its number among the Module's LEDs: `light`, the Light it belongs to; `led`, its number in that Light; and `x` and `y`, where it sits in the Module's outline, 0 to 1, x to the right and y down. **The seats are assumed**: how many LEDs each Light has is known, but not which is first on a Module's data line or which way they run (a Base's are placed clockwise round its edge from the left end of the top, a track's from the bottom up, a ring's clockwise from the top). The fields change only when the Module joins, and a `module` message carries them then. A Key, Dial or Roller module has neither field. A Service from before LEDs sends neither.
- A Key module's `screen` says the size of its canvas, `width` and `height` (480 and 272): the Key Screen's own pixels, x to the right and y down. Each of its `keys` says its Key window, `window`, a rectangle of that canvas (every pixel in no window is a void pixel), and its `nudge`: how far that Key's hand-set Key image is moved from its Key slot, `x` and `y` in whole canvas pixels, -5 to 5 each, 0 and 0 at first (see "`nudge`"). Its `screen` says its `void`: `"black"`, the default, when the Service sends that Module's void pixels black, or `"shown"` when it sends them as they were written (see "`screen`"). Its `screen` also says its `probe`: `null`, or the probe set on it, `{ "show": "column", "at": 212 }`, `{ "show": "row", "at": 37 }` or `{ "show": "ruler" }`, which that Screen shows in place of everything else (see "`probe`"); it is no part of the hand-set look. A Dial module's `screen` has none of these. A Service from before 2026-12-11 sends none of the six, and sends void pixels as they were written.
- A Key module's `windows` is its table of Key windows in force: `columns`, for each of the five columns of Keys the first and the last column of pixels of its windows, and `rows`, for each of the three rows of Keys the first and the last row, both ends in; `custom` is `false` when that is the default table and `true` when it is one a person set for that Module (see "`windows`"). Each Key's `window` is from that table. A Service from before Key windows could be set sends no `windows`, and every `window` is of the default table.
- The `hello` is sent as soon as the Client connects: it waits for nothing.
- The look in `modules` is the hand-set look. `image` and `panel` are a URL of the fitted JPEG of that hand-set picture, or `null` for black.
- `shown` is what the MasterHub shows over it (see "`shown`" below): `lights` lists every Light where an Applet shows, as `{ "place": "base", "light": { ... } }` in Place order; every other key of `shown` is the name of a Module with a Screen (`key`, `dial`, `key2`), and its value the `r` of that Screen's newest picture, which `GET /shown/<module>` returns. `lights` is no Module name, so the two never meet.
- `leds` lists every LED that is not simply its Light, in Place order, each as a `led` message carries it (see "`led`"): what it plays and which Placement set it. `clock` is the shared clock when the `hello` was made, in ms: the time since the Service started, counted on the computer's monotonic clock, so it runs on steadily and never steps or goes back when the time of day is set (it does not count while the computer sleeps). It is the clock every `start` is on, the one a loop begun "now" is read from, and the one an Applet reads. A Service from before LEDs sends neither.
- `presets` always has six entries, slot 0 first: the name and save time (ISO 8601, UTC) of a filled slot, `null` for an empty one.
- `history` is the undo and redo steps as they are now: `steps`, each in words, oldest first; `at`, how many of them are in force; and `undo` and `redo`, how many steps each has. It holds what a `history` message holds, without the `type` (see "`history`" below, and "`undo` and `redo`").
- `applets` lists the Applets that can be placed, by id, as each says of itself: `name`, `description`, `places` (what it can be placed on: `keys`, `faders`, `knobs`, `rollers` and `leds` as `{ "min", "max" }`, Keys also with a `shape` of `any`, `row` or `block`; `dial` and `base` as `true`, `false` or `"optional"`; a kind left out is not allowed), `settings` (the fields of its form, by key: `text`, `number` with `min`, `max`, `step`, `colour`, `toggle`, `choice` with `options`, `picture`; each with a `label` and maybe a `default`), `builtin` (one of the Service's built-ins) and `example` (one of its worked examples, in `service/examples/applets/`); neither is one of the person's own, which replaces a built-in or an example of the same id. A Service from before the examples sends no `example`. It is empty until the Service has read its Applet folders, which it does at start; an `applets` message follows then (see below).
- `placements` is every Placement in force, the Pinned first, as each `placement` message carries it (see below).
- `settings` is what a person chose for the Service itself (see "`settings`"): `dark.when`, when the MasterHubs go dark (`"display"`, `"idle"` or `"never"`, the default); `dark.minutes`, 1 to 240, 10 at first; `dark.firstTouch`, `"wake"` (the default) or `"act"`. `dark` is `true` while the MasterHubs are dark (see "`dark`"). `display` is the computer's displays as the Service reads them when the `hello` is made: `"on"`, `"off"`, or `"unknown"` when it has no folder to read them from or no display is connected. A Service from before 2026-12-11 sends none of the three: it is never dark, and has no settings to set.
- `simulated: true` only when the MasterHubs are simulated (`bun run sim`): no device is attached, and `simulate` operates them (see "`simulate`"). A Service that drives real ones leaves the field out.
- A Service from before 2026-12-09 sends neither `presets` nor `history`; a Client that must work with one reads `modules` alone. A Service from before the history list sends `history` with the two counts and no `steps` and no `at`: a Client that must work with one has the counts, and no rows to show. A Service from before `cells` and `turn` sends neither: a Client reads a missing `cells` as `null`.
- An absent Module keeps its last state; its Controls read as released and its Faders keep their last `at`.
- Fader positions are right from the start: when a Fader module joins, the Service reads all five positions from the Module (feature GET `33`) before announcing it, so `at` never waits for a Fader to move.
- Knob, Dial and roller turn counts are not state: a Client counts `clicks` from its own connect.

### Control events

One message per change: `type` is the Control's kind and `module` the name of the Module it is on. The Service turns a Key module's full-state reports and a Fader module's all-five reports into per-Control changes.

```json
{ "type": "key",   "module": "key",   "index": 7, "down": true }
{ "type": "fader", "module": "fader", "index": 2, "at": 63 }
{ "type": "knob",  "module": "knob",  "index": 1, "clicks": 1 }
{ "type": "knob",  "module": "knob",  "index": 1, "down": true }
{ "type": "dial",  "module": "dial",  "clicks": -1 }
{ "type": "dial",  "module": "dial2", "down": false }
{ "type": "roller", "module": "roller", "index": 0, "clicks": 1 }
```

- A Client that draws one MasterHub of one Module of each kind acts on an event only when its `module` is the kind's own name; an event from `key2` is another Module's.
- One `clicks` message per detent, as the Module reports it; the Service does not add them up. A Roller module reports no detents: each step it reports is one `clicks` message of `+1` or `-1`, one per roller that stepped in the report (one report can carry both, index 0 first), and a short stroke is 11 to 24 of them. A roller has no press and no position, so a Roller module sends only these.
- Every Fader change is passed on, including a resting Fader's wobble of 1.
- A Base has no Controls. Its tilt-sensor report (about twice a second) is dropped and never becomes a message.
- One exception, only while a person has asked for it: the first touch on a dark MasterHub. With `dark.firstTouch` `"wake"` the Control events of the touch that woke it are told to no Client and no Placement (see "`dark`"). A Fader's position is held all the same, so the next `hello` and its next move are right.
- Every Client gets every event, whatever holds the Place. The Placement that holds it gets the event too: a `roller` event reaches only the Placement holding that roller's Place (`roller:0`, `roller2:1`), as a `knob` event reaches only the one holding that Knob.

### `module`: a Module joined, left, or is not where or what it was

```json
{ "type": "module", "module": "dial", "present": true, "kind": "dial", "hub": "base", "pad": "3.1",
  "cells": { "column": 0, "row": 2, "columns": 2, "rows": 2 }, "turn": 0, "serial": "…",
  "down": false, "screen": { "brightness": 40, "image": null } }
{ "type": "module", "module": "dial", "present": false, "kind": "dial", "hub": "base", "pad": "3.1",
  "cells": { "column": 0, "row": 2, "columns": 2, "rows": 2 }, "turn": 0, "serial": "…",
  "down": false, "screen": { "brightness": 40, "image": null } }
{ "type": "module", "module": "key2", "forgotten": true, "present": false }
```

- The message is the Module's name and its whole `hello` entry as it is now, so a Client learns of a Module first seen in mid-session from the message alone, and replaces what it held for that name. A Client that only wants to know whether a Module is there reads `module` and `present`, as before.
- It is sent when a Module joins (`present: true`) or leaves (`present: false`); when the Base, the pad or the serial of another Module is not what Clients were last told (a Base seen on a new port moves every Module under it; a `swap` gives a name another serial), with `present` as it is, and with the `cells` and `turn` of where it now is; and when a name is forgotten: `forgotten: true` for a later name, which is gone with everything kept under it, or the entry, unbound and at the defaults, for one of the six kind names, which stay.
- A Module first seen is given its name as its join begins, and is told when it has joined. When its join ends without that (the Module is left alone for its geometry, the join fails, or it is pulled out meanwhile), the name is told then, once, with its entry and `present: false`, so a connected Client knows every name a `hello` would list.
- `id` is present only on the copies that answer a Client's `module` write, on that Client's connection.

On joining, the Service first puts the Module back in the state it holds for its name (software mode, then what shows on it: brightness and picture, or Lighting, with what each Applet last showed there), then sends `present: true`. The Module's Controls then report as usual. Before the announce of a Fader module, a `fader` event may come for each Fader found elsewhere than held; for a Module never seen before, that event names a Module the Client has not been told of yet, and the entry that follows carries the same positions. A Placement runs whether or not its Modules are attached, and is told when one comes or goes.

After the computer wakes from sleep the Key and Dial modules are back in hardware mode and nothing unplugged them, so the Service re-joins every Module it holds: Clients see `present: false` and then `present: true` for each, and the join restores the held state as above. The Base, Fader and Knob modules are back at once; the Key and Dial modules wait until 6 s after the sleep before software mode, so from the timings they should be back about 7 to 8 s after the wake. A Roller module is joined again with the others, with its firmware version read again and nothing else sent: it is announced and heard as before. This is not yet proven on the device (see "Resume" in the design and "What it does not do" in [the README](../README.md#what-it-does-not-do)).

No Module is left out for being a second one of its kind. A Module that reports the serial of one already attached, and any product the Service has no kind for, is ignored with a log line and never appears in messages. A Roller module is not one of those: it is a kind, and joins like any other Module, but the Service only reads its firmware version and listens to it (no Light or Screen write names it: a `light` or `screen` write to one is refused as for any Module without one).

### Echo of a write

Every write the Service accepts goes to **every** Client, the writer included, in the same shape as the write but filled in: the full Light, the image URL. A Client draws from what the Service sends, never from what it sent. `id` is present only on the writer's copy.

```json
{ "type": "light",  "module": "knob", "index": 1, "colour": "#ff2200", "brightness": 4, "effect": "static", "id": "c17" }
{ "type": "screen", "module": "dial", "brightness": 40 }
{ "type": "screen", "module": "key",  "brightness": 40, "void": "black" }
{ "type": "image",  "module": "key",  "index": 7, "url": "/image/key/7?r=42" }
{ "type": "image",  "module": "key",  "panel": true, "url": "/image/key/panel?r=43" }
{ "type": "image",  "module": "dial", "url": null }
{ "type": "nudge",  "module": "key",  "index": 7, "x": 2, "y": -1 }
{ "type": "probe",  "module": "key",  "show": "column", "at": 212 }
{ "type": "probe",  "module": "key",  "show": null }
{ "type": "windows", "module": "key", "columns": [[0, 78], [99, 181], [202, 279], [301, 377], [400, 478]],
  "rows": [[2, 76], [95, 170], [198, 270]], "custom": true }
{ "type": "light",  "module": "fader2", "index": 0, "colour": "#00ff00", "brightness": 10, "effect": "static" }
{ "type": "image",  "module": "key2", "index": 7, "url": "/image/key2/7?r=44" }
```

`module` is the name of the Module written to, and an image URL holds it. `gesture` is not echoed. A write that changes nothing is still echoed, but it makes no undo step.

Light, Screen and nudge writes keep arrival order with pictures, undo, redo and Preset actions: while any of those is still being worked on (a picture still being fitted, say), later writes wait their turn, so echoes come in the order the writes were sent. A `probe` write is the one that does not wait: it is no part of the state, so it is applied and echoed at once (see "`probe`"), and a `probe` echo with `show: null` and no `id` also comes when the Service ends a probe itself. A message the Service refuses is answered at once, so its `error` can come before the echo of an earlier write that is still waiting.

### `settings`: the settings as they are now

```json
{ "type": "settings", "dark": { "when": "idle", "minutes": 25, "firstTouch": "wake" }, "display": "on", "id": "s1" }
```

The echo of a `settings` write, to every Client, always full: all three settings as they are now, and `display`, the displays' state as the Service reads it then (as in `hello`). `id` only on the writer's copy. A write that changes nothing is echoed too. A change of `display` alone is not told: a Client that wants it asks with a `settings` write that changes nothing, or reads the next `hello`.

### `dark`: the MasterHubs went dark, or woke

```json
{ "type": "dark", "dark": true }
{ "type": "dark", "dark": false }
```

Sent to every Client when the MasterHubs go dark and when they wake, whatever made them, and as the answer to a Client's `dark` write (its copy with its `id`, also when the write changed nothing).

- Dark is one thing for the whole Service: every MasterHub at once. Each Key and Dial Screen is sent a black picture and brightness 1 (a backlight cannot be turned off: brightness 0 is never sent to a Module), and each Light the `off` effect. Every LED is dark with its Light, whoever holds it: on a Module that lights each LED every LED is given back to its Light for as long as it is dark, and waking gives each its Timeline again with the start it had, so it is where it would have been. Nothing held changes, and no `led` message is sent for either. A Roller module is sent nothing, as ever.
- It is laid over everything and changes nothing. The hand-set look, the Arrangement, every Preset and every undo step are as they were; every write is held, echoed and saved as ever; Applets run on and their pictures are composed; `shown`, `/shown/<module>` and every echo go on saying what would show. Only what is sent to the Modules is held back. Dark is never saved, is no undo step and sends no `history`.
- Waking sends each Screen its picture and brightness in force and each Light what is in force, whatever changed meanwhile. A Module that joins while it is dark is brought up dark.
- It goes dark by `dark.when`: `"idle"`, once no Control has been touched and no Client has written for `dark.minutes`; `"display"`, while the computer's displays are off (the kernel's power state of each display connector, read every 2 seconds; the lock screen and the screen saver are not followed); `"never"`, only when a Client asks. With `"display"` and `display` `"unknown"` it behaves as `"idle"`, and the Service's log says so.
- Any Control wakes it at once, in every mode. Woken by a touch while the displays are still off, it goes dark again after one minute untouched. A Fader counts as touched when it has moved 2 or more from where it stood at the end of its last touch: a resting Fader wobbles by 1, and that neither wakes the MasterHubs nor keeps them awake (the `fader` events are told as ever). Where a Fader stands is first known from where it was found when its Module joined, which is no touch, so its first wobble after a Service start or a join is none either.
- With `dark.firstTouch` `"wake"` the touch that woke it does nothing else: its Control events are told to no Client and no Placement. That touch is a Key's, a Knob's or the Dial's press until its release; a Knob's, the Dial's or a roller's Clicks until 300 ms pass without one; a Fader's moves until 300 ms pass without one. The waking touch is the whole hand: every Control first touched while one of that touch is still down or turning is of it too, and told to no one until it ends in its turn; a Control first touched once all of it has ended is told. A Control held since before it went dark is no part of it: its release is told, one that wakes too, so no Client is left with a Control down. A Module that leaves with a swallowed Control down tells no release of it, as its press was told to no one. With `"act"` everything is told as ever.
- A Client's write is a touch too: every well-formed message but `simulate` (what it does to a Control is the touch) and `dark`, a picture and an upload included. It keeps the MasterHubs awake, and wakes them when they went dark by themselves. Dark that a Client asked for with `dark: true` is held against that: only a Control, a Client's `dark: false`, or the displays coming on (while they are followed; displays found on when `"display"` is chosen have not come on) wakes it, so a person can go on working in a Client with the MasterHub dark.
- A Service that stops while dark sends each Module what is in force first and waits until all of it has gone (a Lighting report goes to a Module every 110 ms; at most 2260 ms), then stops as ever: no Module is left dark. Dark is not kept over a restart.

### `preset`: a Preset slot after a save or clear

Sent to every Client; `id` only on the sender's copy.

```json
{ "type": "preset", "slot": 0, "name": "Work", "savedAt": "2026-12-09T20:14:00Z" }
{ "type": "preset", "slot": 0, "name": null }
```

`name: null` means the slot is empty now. A Preset load is not echoed as `preset`: it is echoed as the ordinary `light`, `screen`, `image` and `nudge` echoes for whatever changed, then `history`.

### `history`: the undo and redo steps

```json
{ "type": "history", "undo": 2, "redo": 1, "at": 2, "steps": [
  { "text": "Fader 2 Light: colour", "from": "#ffffff", "to": "#ff8800", "when": 1797020000000 },
  { "text": "Key 7: image set", "when": 1797020004000 },
  { "text": "Loaded Preset Night", "when": 1797020009000 } ] }
```

- `steps` is every undo and redo step the Service holds, oldest first, 100 at most. `at` is how many of them are in force: `steps[0]` to `steps[at - 1]` are done, and undo takes back the last of those; the rest are undone, and redo does the first of those again. `at` of 0 is the state before every step.
- `undo` and `redo` are how many steps each has, as before the list: `undo` equals `at`, and `redo` equals the length of `steps` less `at`.
- A step has `text`, what it did, in words; `when`, the time it was made, in milliseconds since 1970; and, only when it changed a colour, `from` and `to`, that colour before and after, as `#rrggbb`. The words are written once, in English, by the Service, when the step is made, so every Client shows the same; an undo, a redo or a `swap` of Module names never rewrites them, and no Client has to make words from echoes.
- The words of each kind of step:

  | Step | Words | `from` and `to` |
  | --- | --- | --- |
  | `light`, one Light | `Fader 2 Light: <fields>`, `Knob 0 Light: <fields>`, `Base Light: <fields>` | when the colour changed |
  | `light`, every Light of a Module (no `index`) | `Fader module Lights: <fields>`, `Knob module Lights: <fields>` | when the colour changed |
  | `screen` | `Key module Screen: brightness 60`, `Dial module Screen: brightness 60`; a Key module's void: `Key module Screen: void shown`, `Key module Screen: void black`; both changed in one write or one gesture: `Key module Screen: brightness 60, void shown` | none |
  | `image` | `Key 7: image set`, `Key 7: image cleared`, `Whole-panel image set`, `Whole-panel image cleared`, `Dial image set`, `Dial image cleared` | none |
  | `nudge` | `Key 7: nudged to 2, -1` | none |
  | `place` | `Placed Clock on Key 3`; on several Places, the first of them in Place order and how many more: `Placed Solid on Key 3 +2` | none |
  | `placement` with `settings` | `Clock on Key 3: settings` | when a `colour` setting changed |
  | `placement` with `places` | `Clock on Key 4: moved`, saying where it now is | none |
  | `placement` with `remove` | `Removed Clock from Key 3`, `Removed Drift from Key 0 +14`, `Removed Drift from Dial`, saying where it was | none |
  | Preset load | `Loaded Preset Night`; a name that already begins `Preset ` is not doubled: `Loaded Preset 3` | none |

- A Module other than the first of its kind is named, as its Module name is written, before everything else: `fader2 Fader 2 Light: colour`, `base2 Base Light: brightness 6`, `knob2 Knob module Lights: colour`, `key2 Key module Screen: brightness 60`, `key2 Key 7: image set`, `key2 Whole-panel image set`, `dial2 Dial image cleared`, `key2 Key 7: nudged to 0, 0`. A Place is said the same way: `Key 3`, `Fader 2`, `Knob 0`, `Roller 1`, `Dial`, `Base`, and `key2 Key 3`, `roller2 Roller 0`, `dial2 Dial`, `base2 Base` on a later Module, so `Placed Clock on key2 Key 3`.
- `<fields>` of a `light` step are those of colour, brightness and effect, in that order, that the step changed on any Light the write names. One alone is `colour`, `brightness 6` or `effect breathing` (the value as it is now, on the lowest-numbered Light where it changed; a colour is not written out, since `from` and `to` carry it); several are their names: `colour, brightness`. A gesture that ends where it began names the fields its last write carries, with that write's values.
- A `screen` step names what the step changed, brightness then void, each with its value as it is now; a write that carries both and changes one names that one. Where a `light` step of several fields says their names alone, a `screen` step says the values too: it has no colour for `from` and `to` to carry. A gesture that ends where it began says what its last write carried.
- A `light` step's `from` and `to` are the colour before and now of the lowest-numbered Light the write names whose colour changed. A `settings` step's are those of the first setting, in the Applet's own order, of type `colour` whose value changed; where the Placement held none, the value is the setting's `default`, so a colour set for the first time carries the Applet's default as `from`. A setting with no default and nothing set carries none.
- The Applet is said by its `name`, or by its id while it is not listed. A Preset is said by its slot's name when the load is carried out.
- A `probe`, a `module` write, a Preset save or clear, a `restart` and everything about a Pinned Placement are no steps, and have no words.
- Sent to every Client whenever what it says changes: a step made or dropped, and a step's words or colours changed. The writes of one gesture are one step (see "`gesture`"), so a `history` follows each write of a gesture that changes its step, with the counts as they were. A Client from before the list sees those as `history` messages with the counts it already had.
- Also sent, whether or not anything in it changed, after every undo, redo or Preset load that was carried out. The sender's copy carries its `id`. (An undo or redo with nothing to undo or redo, and a load of an empty slot, are answered with an `error` instead.)
- After an undo, redo or Preset load the `light`, `screen`, `image` and `nudge` echoes of what changed come first (a Key module's nudges after its pictures), with the sender's `id` on its copies, then `history`. A picture in a new state has a new URL, since every image change gets a new `?r=`.

### `shown`: what the MasterHubs show

Every Module shows the Arrangement over the hand-set look: on a Place where an Applet shows something, that, and the hand-set look elsewhere. The echoes and `modules` in `hello` describe the hand-set look; `shown` describes what is shown. Sent to every Client.

```json
{ "type": "shown", "place": "base", "light": { "colour": "#ffaa00", "brightness": 10, "effect": "breathing" } }
{ "type": "shown", "place": "base", "light": null }
{ "type": "shown", "module": "key", "r": 1765311240813 }
```

- With `place` (a Place with a Light: a Fader, a Knob or a Base, on any Module: `fader2:0`, `base2`): what shows on that Light while an Applet shows there, always full. What the Applet leaves out is the hand-set Light's, so a hand-set write beneath it that changes what shows is told again. `light: null` means the hand-set Light shows there again.
- The same message says what a Light shows on a Module that lights whole Lights while an LED of it is set alone: `effect` `"static"`, the one steady `colour` it shows in place of its Effect, and the Light's own `brightness` (see "LEDs"). `light: null` when no LED of it is set alone any more and no Applet shows on the Light. `hello`'s `shown.lights` lists such a Light too.
- With `module` (the name of a Key module or a Dial module: `key`, `dial`, `key2`): that Module's Screen has a new picture, which `GET /shown/<module>` returns. Every picture composed for it gets a larger `r`, whatever changed (a Client's `image` write, a Preset load, an Applet, a probe set, moved or ended). At most one message per Screen every 100 ms, and the newest picture is always told.
- A Screen is composed only when something on it changes, at most 30 times a second.

### `led`: what one LED plays

Sent to every Client when what an LED shows changes, and never while it only goes on playing.

```json
{ "type": "led", "place": "knob:0.1", "show": { "timeline": { "period": 1000, "keyframes": [
    { "at": 0, "colour": "#ff0000", "fade": false }, { "at": 500, "colour": "#000000", "fade": false } ] },
    "phase": 250, "start": 0, "placement": "3f9a01c2" } }
{ "type": "led", "place": "knob:0.1", "show": null }
```

- `show`: what the LED plays from now on, by itself; `null`: it is simply its Light again (what `light` echoes and `shown` say of the Light). `timeline` is the Timeline as it is sent to the Module, every colour after the share (see "LEDs"); `phase`, 0 to 65535 ms, shifts this LED along the loop; `start` is when its loop began, on the shared clock (`hello`'s `clock`): 0 is the Service's start, which is where every loop begins unless an Applet asked for "now"; `placement` is the Placement that set it.
- It says what shows: where two Placements have set the same LED (see "The smaller claim wins" under "LEDs"), only the one on top is told, and the other when the first goes.
- It is told the same on either firmware, whether or not the Module is attached, and while the MasterHubs are dark: it is what is held, as `shown` is. What a Module that lights whole Lights makes of it is told by `shown`.
- No write sets an LED: an Applet does (`service/applets/README.md`, "LEDs"). A Client reads.

### `placement`: a Placement placed, changed or removed

Sent to every Client; `id` only on the writer's copy.

```json
{ "type": "placement", "placement": "3f9a01c2", "applet": "solid", "places": ["key:7"], "settings": { "colour": "#0000ff" }, "pinned": false, "state": "running", "error": null }
{ "type": "placement", "placement": "3f9a01c2", "removed": true }
```

- One message, always full, for each Placement that a write placed, changed or restarted, and whenever a Placement's `state` or `error` changes by itself (its Worker crashed, or its Applet's files changed). `removed: true` when it is gone.
- Every accepted `place` and `placement` write is answered this way, even when nothing changed; the Placement it named carries the writer's `id`. A Placement whose `state` changed because of the write (removing a Pin lets a `blocked` one run) is sent too, without the `id`.
- A pin or unpin gives the Placement a new `placement`: it is answered with `removed: true` for the one the write named, then the Placement in full under its new `placement`, both carrying the writer's `id`.
- An undo, a redo or a Preset load sends one for each Placement it started, changed or removed, and names none: every one on its sender's copy carries the sender's `id`, as its `light`, `screen` and `image` echoes do.
- `places` lists the Places as they were given, the Keys among them put in index order (they are all on one Key module). `settings` is what a person chose; the Applet's own defaults fill in the rest.
- `pinned`: a Pinned Placement stays through every Preset load, undo and redo (see "`placement`" under Client to Service).
- `state`: `running`; `blocked` (a Pinned Placement holds one of its Places, or the Light of an LED it lists; it holds its Places all the same and runs again when the pin goes); `missing` (no Applet of that id is listed, its Places no longer fit the Applet's `places`, or one of its Places is on a Module the Service has no name for: it then runs once that Module is seen); `failed` (it crashed five times within five minutes: it stays stopped until its Applet's files change or it is restarted). `error` says why it is not running, or the last thing that went wrong; `null` when nothing has, and again after a `restart` or a change to its Applet's files.
- A crash (an uncaught error or unhandled rejection, a Worker that ends by itself, or one that has not answered the Service for 5 s) clears what the Placement showed and leaves it `running` with the `error`, while it waits to start again: 1 s after the first crash, then 2 s, 4 s and so on, at most 60 s.
- A change to an Applet's files in a watched folder (the person's own) restarts every Placement of it; a change to a shared helper (a name beginning `_`) restarts every Placement from that folder. A Placement whose Applet is gone is `missing`, and runs again when it comes back.
- Settings that change restart the Placement in a new Worker, and so do Places that change; one that is otherwise unchanged keeps running. A restarted Placement is told at once which of its Controls are down.

### `applets`: the Applets that can be placed

```json
{ "type": "applets", "applets": [ { "applet": "solid", "name": "Solid", "description": "…", "places": { }, "settings": { }, "builtin": true, "example": false } ] }
```

Sent to every Client whenever the list changes (an Applet file added, removed, or saying something new of itself), the first time once the Service has read its Applet folders at start; each entry as in `hello`.

### `applet-log`: a line from or about a Placement

```json
{ "type": "applet-log", "placement": "3f9a01c2", "line": "count 3" }
{ "type": "applet-log", "placement": "3f9a01c2", "line": "crashed: it broke" }
{ "type": "applet-log", "placement": "3f9a01c2", "line": "restarts in 1000 ms" }
```

Sent to every Client: a line the Applet logged, a message the Service dropped from it (once per kind of fault per run of its Worker, saying so), a crash and when it starts again, its failure, or a restart because its files changed. The journal gets the same line. A line the Applet logged is cut to 500 characters; past 20 in one second the rest of that second are dropped, and one line `<n> lines dropped` follows when the second ends.

### `error`: only to the Client whose message failed

```json
{ "type": "error", "code": "bad-value", "message": "brightness must be 1 to 100", "id": "c17" }
```

| `code` | When |
| --- | --- |
| `bad-message` | not JSON, no `type`, unknown `type`, or a binary frame with no header |
| `bad-value` | a field missing, of the wrong kind, or out of range; nothing to undo or redo; an `undo` or `redo` asked for more steps than there are; a Preset load of an empty slot; a Preset save or clear the disk refuses; a `windows` or `settings` write the disk refuses; a `place` or `placement` the Service refuses (see "`place`"); an upload the disk refuses; a write that names a Module the Service has no name for (`there is no Module fader7`); a `module` write the Service refuses (see "`module`"); a `simulate` on a Module that is not plugged in, or that plugs in one that is |
| `bad-image` | the image bytes do not decode as PNG or JPEG |
| `too-big` | an image, or an uploaded file, over 16 MB |
| `not-simulated` | a well-formed `simulate` sent to a Service that drives real MasterHubs |

A failed write changes nothing and is not echoed. A write to an absent Module is not an error: it is kept and applied when the Module joins.

## Client to Service

### `light`: set one Light, or every Light on a Module

`module` is the name of a Base, a Fader module or a Knob module. Any of `colour`, `brightness`, `effect`; the rest stay as they are. `index` absent on a Fader or Knob module sets all of its Lights; a Base has one Light and no `index`.

```json
{ "type": "light", "module": "knob", "index": 1, "colour": "#ff2200" }
{ "type": "light", "module": "fader", "brightness": 10, "effect": "static", "id": "c18" }
{ "type": "light", "module": "base", "colour": "#ffffff" }
{ "type": "light", "module": "fader2", "index": 0, "colour": "#00ff00" }
```

```json
{ "type": "light", "module": "knob", "index": 1, "colour": "#ff2200", "gesture": "g17" }
```

There is no effect speed: the `02 30` report changed nothing visible on this firmware, and the stock firmware stores its speed byte and never reads it. Strobe and spring run at rates the firmware fixes.

Errors, all `bad-value`: `module must be the name of a Base, a Fader module or a Knob module, such as base, fader or knob`; `there is no Module fader7` (a name no Module has had); `the Base has one Light and no index`; `index must be an integer 0 to 4` (0 to 2 on a Knob module); and those of the values.

### `screen`: Screen brightness, and a Key module's void

```json
{ "type": "screen", "module": "key", "brightness": 40 }
{ "type": "screen", "module": "key", "brightness": 55, "gesture": "g18" }
{ "type": "screen", "module": "dial2", "brightness": 40 }
{ "type": "screen", "module": "key", "void": "shown" }
{ "type": "screen", "module": "key", "brightness": 55, "void": "black" }
```

`module` is the name of a Key module or a Dial module; any other is `bad-value`, `module must be the name of a Key module or a Dial module, such as key or dial`, and a name no Module has had, `there is no Module key5`.

- A write carries `brightness`, `void` or both, and must carry one. What it leaves out stays as it is.
- `brightness` is an integer 1 to 100.
- `void` is a Key module's alone: `"black"` or `"shown"`. By default (`"black"`) the Service makes every void pixel of that Key Screen black as the last step of composing its picture, after the whole-panel image, the Key images and the Applets' pictures, so what the Module is sent and what `/shown/<module>` returns have black void: a lit pixel between the Keys bleeds into the edge of a Key window. `"shown"` sends the void pixels as they were written. Only a whole-panel image writes void pixels, so that is what `"shown"` lets through; nothing changes for an Applet, whose Surface is cut to its Key windows either way. A probe is no part of this: it shows over everything, the void included, whatever `void` is.
- The echo is always full: the Screen's `brightness` as it is now and, for a Key module, its `void`. A Dial module's echo has no `void`.
- Both are part of the hand-set look. A write that changes either is an undo step (one step for a write that carries both; writes with one `gesture` are one step), is saved in `state.json` and is carried by Presets. A write that changes nothing is echoed and makes no step.
- Errors, all `bad-value`: `brightness must be an integer 1 to 100`; `void is black or shown`; `a Dial Screen has no void` (a `void` on a Dial module); `nothing to set: give brightness or void` (a write to a Key module with neither; one to a Dial module with no `brightness` is told `brightness must be an integer 1 to 100`).

### `gesture`: a drag is one undo step

`light`, `screen` and `nudge` take an optional `gesture`, a string of at most 64 characters (a longer one, or one that is not a string, is `bad-value`). A Client that sends a write for every move of a slider puts the same `gesture` on all of them and a new one on the next drag; one that nudges a Key image a pixel a press puts one `gesture` on a run of presses. Consecutive accepted writes from one Client with the same `gesture`, to the same thing, are one undo step. A gesture is of one thing: one Light, every Light of a Module (a `light` with no `index`), one Screen's brightness, or one Key's nudge. Its `gesture` on a write to another thing begins a new step there, so each row of the list names what its step changed and an undo takes back that alone. A change of any other kind in between ends the gesture: a picture that changes something, an undo, a redo, a Preset load, a `place` or `placement` that is an undo step, or an accepted change from another Client or without a `gesture` (a write that changes nothing ends nothing). `gesture` is not echoed.

A gesture is one row of the `history` list. Its `when`, and its `from`, are those of its first write: the time the drag began, and the colour before it. Its words, and its `to`, follow its last write, so a `history` with the counts unchanged is sent after each write of the gesture that changes the row. A drag that ends where it began keeps its row, with no colours.

### `preset`: save, load or clear a Preset slot

```json
{ "type": "preset", "slot": 0, "action": "save", "name": "Work" }
{ "type": "preset", "slot": 0, "action": "load" }
{ "type": "preset", "slot": 0, "action": "clear" }
```

- `slot` is an integer 0 to 5. `name` is 1 to 40 characters after trimming; it only goes with `save`. A save with no `name` keeps the slot's name, or is "Preset N" (N is 1 to 6) for an empty slot.
- A save keeps the held state of every Module as it is when the save takes its turn, pictures, nudges and the Placements that are not Pinned included. A clear empties the slot. Both are echoed as `preset`.
- A load puts the saved state back: every Light, every Screen's brightness, every Key module's void, every picture, every Key's nudge and the Placements. A Module the Preset does not hold (one first seen since it was saved) stays as it is, and what the Preset holds for a name that has been forgotten since is left out; a Placement it holds on such a name comes back `missing`. Those it holds run, and those it does not hold are removed; a Placement with the same `placement`, `applet`, `places` and `settings` in both keeps running untouched. The Pinned Placements are not touched: one the Preset holds from before it was pinned comes back `blocked` where the Pin holds a Place. It is echoed as the ordinary `light`, `screen`, `image`, `nudge` and `placement` echoes for what changed, then `history`.
- Errors, all `bad-value` and only to the sender: `slot must be an integer 0 to 5`, `action must be save, load or clear`, `only a save takes a name` (a `name` on a load or clear), `name must be 1 to 40 characters`, `preset N is empty` (a load; N is 1 to 6), `could not save preset N: <why>` and `could not clear preset N: <why>` (the disk refused; nothing is echoed, and the Service logs the same line), `could not load preset N: <why>` (a Preset file edited by hand so that a Placement in it has a Pinned Placement's `placement`; nothing changes, and the Service logs the same line).
- A Preset action takes its turn with pictures, undo and redo: a save holds every write sent before it and none sent after, and a load never overtakes a picture still being fitted.

### `undo` and `redo`

```json
{ "type": "undo" }
{ "type": "redo", "id": "c20" }
{ "type": "undo", "steps": 3, "id": "c21" }
```

- Undo puts back the state as it was before the last undo step; redo undoes an undo. The Placements are put back only when a step crossed is an Arrangement step: across look steps alone they stay as they are (see "How the history works"). Both are echoed as the ordinary `light`, `screen`, `image`, `nudge` and `placement` echoes for what changed, then `history`. A nudge is part of the hand-set look, so an undo of a `nudge` write echoes the nudge as it was, as `nudge`, and the Key Screen is composed again. A Placement an undo brings back keeps its `placement`, and one that is unchanged keeps running untouched. The Pinned Placements are not touched: a step from before a pin still lists the Placement as it was, which comes back `blocked`.
- `steps`, optional, is how many steps to go: a whole number, 1 or more; left out, it is 1, and the write is what it was before the list. With `steps` the Service goes that many as one action, when the write's turn comes: one set of echoes for what differs between the state in force and the state reached, then one `history`. The states between are never applied: a Light that is the same at both ends is not echoed, whatever it was in between, and a Placement placed and removed between the two ends is never started and never echoed. One that the state reached holds comes back once, under its own `placement`.
- To go to a state of the list, a Client counts from `at` in the newest `history` it holds: the state after `n` of the `steps` is an `undo` with `steps` of `at - n` when `n` is less than `at`, and a `redo` with `steps` of `n - at` when it is more.
- Errors, all `bad-value` and only to the sender; nothing moves. `steps must be a whole number, 1 or more` is answered at once. The rest are judged when the write's turn comes, against the steps there are then (another Client's write may have dropped the redo steps meanwhile): with none, `nothing to undo` or `nothing to redo`, whatever `steps` says; asked for more than there are, `there is only 1 step to undo` or `there are only 4 steps to redo` (either verb in either form). A write asked for more steps than there are is refused whole, and is never done in part.

How the history works:

- The Service keeps one history for everything it drives: two stacks of states, 100 steps each, in memory only (a restart starts with none, and nothing of it is written to the state directory). Each step keeps, beside its state, its words, its colours and the time it was made, and they go with it from one stack to the other and back, so a step undone and redone reads as it did. When a 101st step is made the oldest is dropped, and its row with it. A state holds the hand-set look of every Module by its name, and the Placements. Which Module has which name is no part of a state: an undo never undoes a `module` write, and a state put back leaves a Module it does not hold as it is.
- Before an accepted `light`, `screen`, `image` or `nudge` write, a `place`, a `placement` with `settings`, `places` or `remove` (unless it says `"history": false`, below), or a Preset load changes the state, the state as it was becomes an undo step and the redo steps are dropped. A write that changes nothing makes no step (`settings` or `places` the Placement already has, in any key order, for one). A Preset load that changes nothing makes no step. A `restart` is not a step.
- Nothing about a Pinned Placement is a step: placing one, changing or removing one, pinning and unpinning. A pin takes a Placement out of the state and an unpin puts one in, and the state is saved either way, but neither is a step and neither drops the redo steps.
- A `place`, or a `placement` with `settings`, `places` or `remove`, that says `"history": false` is not a step: it changes the state in force and leaves both stacks as they are, the redo steps included, and it ends no gesture. It is for a Client that arranges things itself for a while, as the Bench's Tour does, so that the list holds what the person did. The change is part of the state in force from then on, and an undo or redo across look steps leaves it there (next bullet).
- Every step is one of two kinds. A **look step** is a `light`, `screen`, `image` or `nudge` step: it never changes a Placement. A `screen` write that sets a Key module's void is a look step like any other. An **Arrangement step** is a `place`, a `placement` with `settings`, `places` or `remove`, or a Preset load. An undo or redo, by one step or by a jump, that crosses look steps alone puts back the hand-set look of the state reached and leaves the Placements in force exactly as they are, under the same `placement` ids and still running: no `placement` is echoed. So undoing a colour takes back the colour and nothing else, whatever was arranged since with `"history": false` or pinned. One that crosses an Arrangement step puts back the hand-set look of the state reached and the Placements of that step's moment: for an undo those in force just before the oldest Arrangement step crossed, for a redo those in force when the last one crossed was undone. A jump ends where the same steps taken one at a time end. With no `"history": false` change and no pin in between, all of this is what it was before the two kinds: look steps never differ in their Placements.
- What is left: an Arrangement step puts back the whole Arrangement of its moment. A Placement placed by hand while the Tour runs, and undone at a later Stop or after the Tour has ended, puts back the Placements as they were just before it was placed, the Tour's of that Stop among them, in place of those in force; the redo puts back those that were in force.
- Saving or clearing a Preset is not a step: it changes a slot, not a MasterHub. A `module` write is not a step either.
- Controls (Fader positions included) and `present` are not part of a state, and neither is a Placement's `state`.

### `image`: a picture for a Key, a whole Key panel, or a Dial Screen

A binary frame: a JSON header, one newline byte (`0x0A`), then the PNG or JPEG bytes. No bytes after the newline clears the image.

```
{"type":"image","module":"key","index":7,"id":"c19"}\n<PNG bytes>
{"type":"image","module":"key","panel":true}\n<JPEG bytes>
{"type":"image","module":"dial"}\n
{"type":"image","module":"key2","index":0}\n<PNG bytes>
```

`module` is the name of a Key module, with exactly one of `index` or `panel`, or of a Dial module, with neither. Errors, `bad-value`: `module must be the name of a Key module or a Dial module, such as key or dial`, `there is no Module key5`, `a Key image needs exactly one of index or panel`, `a Dial image takes neither index nor panel`.

The Service fits any size: scaled to cover, centre-cropped, re-encoded as a baseline JPEG of exactly 72x72 (Key), 480x272 (whole panel) or 240x240 (Dial).

**Key images and the whole-panel image are layers**, on each Key module by itself: the whole-panel image is the background of the Key module's Screen, and a Key image covers that Key's window (the image on its Key slot, black round it). Setting the whole-panel image leaves Key images in place. Clearing a Key image (`url: null`) lets the whole-panel image show through that window again, or black if there is none; clearing the whole-panel image leaves black behind the Key images. A Key that should be black over a whole-panel image gets a black image.

The device holds one picture, not layers: a whole-panel image wipes every Key image, and a Key image covers only its Key slot (72x72, smaller than the window). The Service therefore draws the Key module Screen itself, as one picture of 480x272 pixels, x to the right and y down, and sends it as one whole-panel image, so every Key changes at the same moment. A pixel written is the pixel sent, to within JPEG coding:

- The whole-panel image (or black) is laid pixel for pixel. One of exactly 480x272 is not resized.
- Each Key is one plain rectangle of that picture, its Key window, by that Key module's table of Key windows in force. The default table: columns 1 to 80, 101 to 180, 200 to 279, 300 to 379 and 399 to 479, rows 0 to 74, 97 to 174 and 196 to 271, both ends in (80 or 81 wide, 75, 78 and 76 high: what is properly visible through each Key of one unit without an extreme angle, see [protocol.md](protocol.md)). A Key module may have a table of its own instead (see "`windows`"); the Key slots below are the firmware's and are the same whatever the table. Every pixel in no Key window is a **void pixel**: it lies between the Keys, outside what is properly visible through any of them.
- A Key image is laid on its Key slot, pixel for pixel and not smeared: 72x72, from x = 5, 104, 203, 303, 402 and y = 1, 101, 199 (the Module's own table: where its firmware puts a Key image), moved from there by that Key's nudge (see "`nudge`"). The rest of that Key's window, round the image, is black. Nothing of a Key image is drawn outside its own window. An Applet's picture for one Key lies on the slot too, never nudged; round it the rest of the window is black when the picture is opaque (it has no pixel with alpha under 255; an RGB picture is opaque), so it covers the hand-set image and the whole-panel image, and what lies beneath shows round it only when it has at least one see-through pixel.
- Last, every void pixel is made black, unless that Module's void is `"shown"` (see "`screen`"): lit, a void pixel bleeds into the edge of the window beside it. With the void shown, void pixels are sent as the whole-panel image wrote them. The whole-panel image the Service holds is not changed either way.

### `nudge`: move one Key's hand-set image, a pixel at a time

```json
{ "type": "nudge", "module": "key", "index": 7, "x": 2, "y": -1, "id": "c20", "gesture": "g4" }
```

- Each Key of each Key module has a nudge for its hand-set Key image: how far the image lies from its Key slot, in whole canvas pixels, `x` and `y` each -5 to 5, 0 and 0 at first. Positive `x` is right and positive `y` is down, on the canvas: they are not turned with the Module. `x` and `y` are the new nudge, not a step.
- The image is drawn only inside its Key window: nudged past the window's edge it is cropped there, and the window is black where the image no longer lies. The image the Service holds is whole (`/image/key/7` is as it was), so a nudge back brings all of it back.
- The nudge moves the hand-set Key image and nothing else: not the whole-panel image, not an Applet's picture on that Key (which lies on the Key slot, un-nudged), not a Surface. An Applet is not told it and cannot set it.
- It changes only when a `nudge` write, an undo, a redo or a Preset load changes it: setting, replacing or clearing the Key's image leaves it, and a Key with no image holds one all the same.
- It is echoed to every Client as `nudge` with the nudge as it is now (`id` on the writer's copy, `gesture` not echoed), and the Key Screen is composed again, so a `shown` for the Module follows. `hello` and `module` say it in each Key's `nudge`.
- It is part of the hand-set look: a write that changes it is an undo step, and writes with one `gesture` are one step (see "`gesture`"). A write that changes nothing is echoed and makes no step. It is kept under the Module name, as the image is: a `swap` leaves it with the name, and a `forget` drops it.
- It takes its turn with pictures, undo, redo and Preset actions, as a `light` write does.
- Errors, all `bad-value`, checked in this order: `module must be the name of a Key module`; `there is no Key 15` (`index` is anything but an integer 0 to 14); `a nudge is whole pixels from -5 to 5 each way` (`x` or `y` missing, not a whole number, or past 5 either way); the `gesture`'s; and `there is no Module key5` (a name no Module has had).

### `probe`: one line, or the ruler picture, over everything on a Key Screen

```json
{ "type": "probe", "module": "key", "show": "column", "at": 212, "id": "c7" }
{ "type": "probe", "module": "key", "show": "row", "at": 37 }
{ "type": "probe", "module": "key2", "show": "ruler" }
{ "type": "probe", "module": "key", "show": null }
```

A probe is for mapping, on the device, which pixels of a Key Screen show through its Keys. It is not a picture a person sets: it lies over the look for as long as it is set, and leaves the look exactly as it was.

- `show` is `"column"` (with `at`, the column's x, 0 to 479), `"row"` (with `at`, the row's y, 0 to 271), `"ruler"` (no `at`) or `null` (the probe ends; no `at`). Each Key module has at most one probe; a write replaces it.
- While a Module has a probe its Screen shows only the probe picture, the whole 480x272 canvas, over the whole-panel image, every Key image and every Applet, the void included. A column or a row is one white line, one pixel wide, on black. The ruler picture is black with a ruler across each row of Keys (canvas rows 37, 136 and 235, white) and down each column of Keys (canvas columns 40, 140, 240, 340 and 440, yellow), each from edge to edge: a mark on every second pixel, a tick every 5, a longer one every 10 with the coordinate over 10 beside it. `GET /shown/<module>` returns it, and a `shown` for the Module follows, as for any new picture. Nothing new is sent to the Module: the probe picture is one more whole-panel JPEG.
- It is no part of any state. It is not in the hand-set look, is not saved, makes no undo step and no `history`, takes no `gesture`, and no Applet is told of it. Undo, redo and a Preset load change what lies beneath it and leave it on top; when it ends, what lies beneath shows again, as it is then.
- It is echoed to every Client as `probe`, as it is now (`id` on the writer's copy); a write that changes nothing is echoed too. `hello` and `module` say it in the Key module's `screen.probe`.
- It may be written as fast as a `light`: it does not wait its turn behind pictures, undo, redo or Preset actions, but is applied and echoed at once. The Screen is composed at the Service's usual pace, at most 30 times a second, and the newest probe wins. A Client that steps a line sends the next write when the echo of the last is back.
- The Client that wrote it last owns it: it ends when that Client's connection closes. Any Client may change or end it, and then it is that Client's. It also ends when its Module is forgotten (before the `forgotten` message), and when the Service stops. Each of these is told to every Client as `{ "type": "probe", "module": "key", "show": null }`. A Module that is unplugged keeps its probe, and shows it again when it is back.
- Errors, all `bad-value`, checked in this order: `module must be the name of a Key module`; `a probe shows column, row, ruler or null`; `a column is a whole number from 0 to 479`, `a row is a whole number from 0 to 271` (`at` missing, not a whole number, or off the canvas); `only a column or a row takes at` (`at` with the ruler or with `null`); and `there is no Module key5` (a name no Module has had).

### `windows`: a Key module's own table of Key windows

```json
{ "type": "windows", "module": "key", "columns": [[0, 78], [99, 181], [202, 279], [301, 377], [400, 478]],
  "rows": [[2, 76], [95, 170], [198, 270]], "id": "c9" }
{ "type": "windows", "module": "key2", "columns": null, "rows": null }
```

Which pixels show through each Key is somewhat a matter of taste, of the unit and of where it is looked at from. The default table is what one person mapped on one Key module; this write sets another for one Key module, and the Bench's Map the windows makes one.

- `columns` is five ranges, one for each column of Keys from the left, and `rows` three, one for each row of Keys from the top: each `[first, last]`, the first and the last column (or row) of pixels of those Keys' windows, both ends in. Both `null` puts the default table back. Both or neither.
- The table belongs to the Module, not to the look. It is kept by the Module's serial number, in `windows.json`, at once, before the echo. It is no part of any state: not in `state.json`, not in a Preset, no undo step and no `history`, it takes no `gesture`, and undo, redo and a Preset load leave it alone. It stays with the Module when its name changes: after a `swap` each of the two names has the table of the Module it now names, forgetting a Module's name keeps its table, and a Module that comes back under another name has its table still.
- A table equal to the default is stored as none, and echoed with `custom: false`.
- Echo, to every Client (`id` on the writer's copy): `{ "type": "windows", "module", "columns", "rows", "custom" }`, the table now in force, `custom` `false` when it is the default. A write that changes nothing is echoed too. `hello` and `module` say the same in the Key module's `windows`, and each Key's `window` is from it; when a name comes to have another table through a `swap`, or through a Module joining under it, the `module` messages of that change carry it and no `windows` echo is sent.
- Everything about that Module follows the table in force, at once: its Key Screen is composed again and sent, so the void is the pixels in no window of that table (black unless the void is shown), a nudged Key image is cropped at the new windows (the nudges stay as they are), and an opaque Key picture blacks its new window. A Placement with Keys on that Module has a Surface and Key windows of another size: it is ended and started again in the same Places, with the same `placement` id and settings, and no `placement` message says so unless its state changed (an `applet-log` line does: `started anew: the Key windows of key changed`). The probe lies over everything as before.
- Like `place`, it takes its turn with pictures, undo, redo and Preset actions.
- Errors, all `bad-value` and only to the sender, and nothing changes; checked in this order: `module must be the name of a Key module`; `there is no Module key3`; `columns and rows are both given, or both null to put the default back`; `columns must be five pairs of whole numbers, each [first, last]`, `rows must be three pairs of whole numbers, each [first, last]`; `in columns, 80 to 1 has its first after its last`; `columns lie in 0 to 479: 399 to 480 does not`, `rows lie in 0 to 271: 196 to 272 does not`; `in columns, 1 to 101 must end before 101 to 180 begins` (each range ends before the next begins: no overlap, in order). The columns are checked before the rows. Nothing else is asked: a window need not hold its Key slot. Then, when its turn comes: `no Module has the name key: a table of Key windows is kept by its Module's serial number` (a name nothing is bound to), and `the Key module key2 reports no serial number: a table of Key windows is kept by its Module's serial number`. Last, for a write that would change the table: `could not save the Key windows: <why>` (the disk refused; nothing changes and nothing is echoed, and the Service logs the same line). A change is written to `windows.json` before it is applied, as a Pinned Placement is to `pinned.json`, so a table in force is a table kept; the same write sent again is tried again.
- A Client that never sends `windows` sees nothing change: every Key module has the default table.

### `settings`: when the MasterHubs go dark

```json
{ "type": "settings", "dark": { "when": "idle" } }
{ "type": "settings", "dark": { "minutes": 25, "firstTouch": "act" }, "id": "s1" }
```

Changes any of `dark.when` (`"display"`, `"idle"`, `"never"`), `dark.minutes` (a whole number 1 to 240) and `dark.firstTouch` (`"wake"`, `"act"`); what it leaves out stays as it is. See "`dark`" under Service to Client for what each does.

- The settings are the Service's own, kept at once in `settings.json`, outside every state: a write is no undo step, sends no `history`, is in no Preset, and no undo, redo or Preset load touches them.
- A change is put on disk before it is applied: one the disk refuses is refused, `could not save the settings: <why>`, nothing has changed, and the same write sent again is tried again. It waits only for the `settings` write before it.
- Echoed to every Client as `settings`, always full (see "`settings`" above).
- Errors, all `bad-value`: `nothing to set: give dark with when, minutes or firstTouch`; `dark.when is display, idle or never`; `dark.minutes must be a whole number 1 to 240`; `dark.firstTouch is wake or act`. A write with one bad setting changes none.

### `dark`: dark now, or awake now

```json
{ "type": "dark", "dark": true }
{ "type": "dark", "dark": false, "id": "d1" }
```

Makes the MasterHubs dark now, or wakes them now, whatever `dark.when` is; at once, as a `probe` is, since it is no part of the state. Answered with a `dark` message to every Client (see "`dark`" above). Dark asked for this way is held until a Control is touched, a Client sends `dark: false`, or, while the displays are followed, they come on. Woken this way while the displays are off, it goes dark again after one minute untouched. Error: `dark must be true or false`.

### `place`: an Applet on some Places

```json
{ "type": "place", "applet": "solid", "places": ["key:3", "key:4"], "settings": { "colour": "#00ff00" }, "pinned": false, "id": "c21" }
```

- The Places may be on any Modules, with one rule: **the Keys are all on one Key module**, since a Surface is a rectangle of one Key Screen. Faders, Knobs, rollers and LEDs may come from several Modules, and the Applet gets them in the order given. An LED Place (`knob:0.2`) is counted as an LED and as nothing else: an Applet takes LEDs only when its `places` has `leds` (see "LEDs"). An Applet whose `places` take the Dial or the Base takes at most one Dial and one Base, any one: `dial2`, `base`.
- A new Placement of that Applet on those Places, running at once and echoed as `placement`, then `history`: placing is an undo step, and the Placement is saved with the state. `settings` may leave out any setting (its default is used) and may be left out; `pinned` may be left out (`false`). A `picture` setting is `{ "file": "<sha256>" }`, naming a file uploaded first (see "`file`").
- With `"history": false` the Placement is placed, echoed and saved exactly as ever, and placing it is no undo step: the undo and redo steps stay as they are (the redo steps are not dropped), and no `history` follows. See "How the history works". Anything but `false` there is `bad-value`: `history is false or left out`.
- With `pinned: true` it is a Pinned Placement: it goes only on Places no Placement in force holds, a `blocked` one included; it is kept in `pinned.json`, outside the state, written before the echo; and placing it is not an undo step, so no `history` follows.
- A Place has at most one holder: nothing is ever moved to make room.
- It takes its turn with pictures, undo, redo and Preset actions, like them; at start it also waits until the Service has read its Applet folders, so one sent before `applets` arrives is not refused for that.
- Errors, all `bad-value` and only to the sender, and nothing is placed:
  - `places must be a list of Places, such as ["key:3"]`, `key:99 is not a Place`, `key:1 is listed twice`;
  - a Place on a Module the Service has no name for: `there is no Module key3`;
  - `there is no Applet nothing`;
  - Places that do not fit the Applet: `count cannot go on base: it takes 1 to 15 Keys, got 0` (the second half says what the Applet asks); Keys on two Key modules, `solid cannot go on key:0, key2:1: its Keys must all be on one Key module, not on key and key2`; two Dials or two Bases, `solid cannot go on dial, dial2: it takes one Dial at most, got 2`;
  - settings that do not fit its `settings`: `there is no setting shade`, `setting colour must be a colour, #rrggbb`;
  - a `picture` setting naming a file that is not kept: `setting picture names no uploaded file: 9f2c…` (the whole name);
  - a Place that is held: `key:7 is held by solid (3f9a01c2)`, naming the holder; an LED of a Light a Pinned Placement holds, for a Placement that is not Pinned: `knob:0.1 is held by ring (5b0c77aa)`; and a Pinned Placement on a Light while one that is not Pinned holds an LED of it, with the same sentence, naming that LED and its holder;
  - a Pinned one the disk refuses to keep: `could not save the Pinned Placements: <why>` (the Service logs the same line).

### `placement`: change, restart or remove a Placement

```json
{ "type": "placement", "placement": "3f9a01c2", "settings": { "colour": "#0000ff" } }
{ "type": "placement", "placement": "3f9a01c2", "places": ["key:8", "key:9"] }
{ "type": "placement", "placement": "3f9a01c2", "pinned": true }
{ "type": "placement", "placement": "3f9a01c2", "restart": true }
{ "type": "placement", "placement": "3f9a01c2", "remove": true, "id": "c22" }
```

- Exactly one of `settings`, `places`, `pinned`, `restart` (`true`) or `remove` (`true`). Echoed as `placement` (`removed: true` for a removal). `settings`, `places` and `remove` are undo steps when they change something, and are saved, unless the Placement is Pinned: then they are written to `pinned.json` before the echo, and are not steps. `restart` is neither.
- Any of them may also carry `"history": false`: the change is made, echoed and saved exactly as ever, and is no undo step, so the undo and redo steps stay as they are and no `history` follows. It changes nothing for a `pinned`, a `restart` or a Pinned Placement, which are no steps anyway. Anything but `false` there is `bad-value`: `history is false or left out`.
- `pinned: true` pins the Placement: it leaves the state and becomes a Pinned Placement under a new `placement`, which stays through every Preset load, undo and redo. Older states (a Preset saved before, an undo step) still list it as it was, under its old `placement`; one of them restored brings that copy back `blocked`, and a person can remove it. `pinned: false` unpins it: it goes back into the state under a new `placement`. Either is answered with `removed: true` for the old `placement` and the Placement in full under the new one, both carrying the writer's `id`; neither is an undo step. Both `pinned.json` and the state are written before the echo, the one that gains the Placement first (`pinned.json` for a pin, the state for an unpin), so a crash between the two leaves it in both and never in neither: at the next start the state's copy is only `blocked` beside the Pin. A stop that begins meanwhile waits for both. A `placement` is never used for another Placement, after a restart too.
- Pinning a `blocked` Placement is refused, naming the Pin in its way. Unpinning is refused while a Placement of the state, `blocked` or not, lists one of the Pin's Places: the error names it, and the person removes it first.
- `settings` replaces all of the Placement's settings and restarts it, as a change of `places` does. Both are checked against the Applet as it is listed now, as for `place`; a Place the Placement already holds stays its own.
- `restart` starts it again in a new Worker, a `failed` or `missing` one included; its count of crashes starts again, and its `error` goes.
- `remove` stops it; what it showed goes at once, and the hand-set look shows there again.
- Errors, all `bad-value` and only to the sender: `there is no Placement 3f9a01c2`; `a placement message takes exactly one of settings, places, pinned, restart or remove`; `restart must be true`, `remove must be true`; `pinned must be true or false`; those of `place` for its settings and Places; `solid (3f9a01c2) is already pinned`, `solid (3f9a01c2) is not pinned`; `dial is held by solid (5be0c7a4)` for a pin or unpin refused as above; `knob:0 is held by ring (5b0c77aa), which is Pinned: unpin it first` for an unpin of a Placement on an LED while another Pinned Placement holds that LED's Light (unpinned, it could not keep the LED); `could not save the Pinned Placements: <why>` and, for an unpin, `could not save state: <why>` (the disk refused; nothing changes, and the state is written back if an unpin got that far). The first is logged by the Service with the same line; the second is logged by the Store, as `could not save state: <why>` once per cause, as any failed save is (below). A pin whose `pinned.json` is written but whose state is refused stands: the state is saved again at the next change or at stop, as any failed save is.

### `module`: two Module names change hands, or one is forgotten

```json
{ "type": "module", "module": "key2", "swap": "key", "id": "c24" }
{ "type": "module", "module": "key2", "forget": true }
```

- Exactly one of `swap` or `forget` (`true`). Neither is an undo step, and no `history` follows: which Module has which name is outside every state. Both are written to `modules.json` at once. Like `place`, it takes its turn with pictures, undo, redo and Preset actions.
- `swap` names another Module name of the same kind: the two names change hands. Everything kept under a name stays with the name (its hand-set look, the Placements on its Places, what they show), so the look and the Placements of `key` now show on the Module that was `key2`. Each of the two that is attached leaves and joins again under its new name, without being closed: Clients get `present: false` for it, then one `module` message for each of the two names with its new `serial` (these two carry the writer's `id` on its copy), then `present: true` once its join has restored what its new name holds. That join sends the Module nothing until whatever was still going out to it under its old name (a picture, a Lighting report) has gone, so `present: true` may follow a moment later than after a replug. One of the names may be absent, or have nothing bound to it.
- `forget` unbinds a Module that is not plugged in and drops everything kept under its name: its hand-set look and what it showed. It is refused while the Module is attached, and while a Placement in force lists one of its Places. A later name (`key2`) is gone: it is answered with `{ "type": "module", "module": "key2", "forgotten": true, "present": false }`, and its `/image/...` and `/shown/...` paths answer 404. One of the six kind names stays, with nothing bound to it and at the defaults: it is answered with its entry. The state on disk is saved without what the name held. A Preset from before still holds that look, and leaves it out when it is put back. The undo and redo steps no longer hold it: a step that changed nothing but what was kept under that name is gone from the list (one `history` then follows the answer), and the other steps go where they went. The same Module plugged in again is one never seen: it takes the lowest free name of its kind and starts from the defaults.
- Errors, all `bad-value` and only to the sender, and nothing changes: `module must be the name of a Module, such as key, fader2 or dial`; `a module message takes exactly one of swap or forget`; `swap must be the name of another Module of the same kind as key2`; `forget must be true`; `there is no Module key3` (either name); `the Key module key2 is plugged in: a Module is forgotten only while it is out`; `key2:0 is held by solid (3f9a01c2): remove it before key2 is forgotten`.

### `file`: upload a file for a `picture` setting

A binary frame, as an image is: a JSON header, one newline byte (`0x0A`), then the file's bytes, at most 16 MB.

```
{"type":"file","id":"c23"}\n<PNG bytes>
```

- The Service keeps the bytes as uploaded, once, named by their SHA-256 in lower-case hex, and answers the sender only:

  ```json
  { "type": "file", "file": "9f2c…", "id": "c23" }
  ```

- The same bytes uploaded again are the same file, with the same name. The Service keeps any bytes and does not look at them; a `picture` setting is meant for PNG, JPEG, GIF or WebP.
- It takes its turn with pictures, undo, redo, Preset actions and `place`, so a `place` sent after it finds the file kept.
- Errors, only to the sender: `too-big` (`a file is at most 16 MB`); `bad-value` for an `id` that is not a string, or `could not keep the file: <why>` when the disk refuses (the Service logs the same line).

### `simulate`: a hand on a simulated MasterHub

Only simulated MasterHubs (`bun run sim`, whose `hello` says `simulated: true`) can be operated this way: the message is what a person's hand does to the device. It is one of three things: a `control` operated, a `module` plugged in or pulled out (`present`), or something added that was never there (`add`). The other fields are those of the Control events and of `module`.

```json
{ "type": "simulate", "control": "key",   "index": 7, "down": true }
{ "type": "simulate", "control": "fader", "index": 2, "at": 63 }
{ "type": "simulate", "control": "knob",  "index": 1, "clicks": -1 }
{ "type": "simulate", "control": "knob",  "index": 1, "down": true }
{ "type": "simulate", "control": "dial",  "clicks": 3 }
{ "type": "simulate", "control": "dial",  "down": false }
{ "type": "simulate", "control": "roller", "index": 1, "clicks": -3 }
{ "type": "simulate", "control": "key",   "module": "key2", "index": 7, "down": true }
{ "type": "simulate", "module": "dial", "present": false }
{ "type": "simulate", "add": "masterhub" }
{ "type": "simulate", "add": "fader", "hub": "base2" }
```

- `control` `key`: `index` 0 to 14 and `down`. `fader`: `index` 0 to 4 and `at` 0 to 100. `knob`: `index` 0 to 2 and exactly one of `clicks` or `down`. `dial`: exactly one of `clicks` or `down`, and no `index`. `roller`: `index` 0 or 1 and `clicks`, and never `down` (a roller has no press: `a roller takes clicks`). `clicks` turns by that many Clicks, 1 to 100 either way, positive clockwise (for a roller, positive is `+1`, down); a roller's Click is one report, as the device sends one. With `control`, `module` names the Module the Control is on, which must be of the Control's kind; left out, it is the first of that kind (`key` for a Key).
- `module` with `present` and no `control`: plugs the Module of that name in (`true`), where it was, or pulls it out (`false`). A name that was forgotten, while no Module has it, plugs in the simulated Module that was forgotten under it: the Service has never seen it, so it takes the lowest free name of its kind, which may be the same name or another. A kind name nothing is bound to yet (`dial` on a simulation started without a Dial) plugs a new Module of that kind into the first MasterHub.
- `add`: `"masterhub"` plugs in a whole new MasterHub, a Base and one Module of each kind but the Roller module; `"base"`, a Base alone; `"key"`, `"fader"`, `"knob"`, `"dial"` or `"roller"`, one new Module of that kind on the MasterHub of the Base `hub` names, or on the first MasterHub when `hub` is left out. Each is a Module never seen, so it is given the lowest free name of its kind and told with a `module` message when it has joined. A Module added to a MasterHub goes, of the pads where it overlaps no Module there, on the one where the fewest of its cells lie off the Base, the first in the table's order of those; when there is none (a MasterHub that already has one of each kind, or a Roller module added to a MasterHub laid out as the device first lay, whose four Modules leave it no pad), on the first pad no Module is on, so it overlaps another, as it could not on a real Base.
- The simulated Module sends the input report the device would, and the Service reads it as it reads the device's, so the answer is the Control events of "Control events" above, to every Client and to the Placement holding the Place: a Key press is `{ "type": "key", "module": "key", "index": 7, "down": true }`, and a turn of three Clicks is three `clicks` messages. Nothing else answers it. A Control left as it already is (a Key let go that is not down, a Fader moved to where it is) sends nothing.
- `present` is a plug or an unplug, as with the device: `module` messages, the held state restored on joining, the Controls released on leaving. The simulated Module keeps where its Controls are: pulling a Module out lets go of its Keys, Knobs or Dial; a Fader stays where it is, and can be moved while its Module is out, which the next join reads (feature GET `33`). A Key or Dial module still joining is in hardware mode and reports nothing, as the device does; its next report carries every Key the hand holds down.
- It is not a write: it waits for nothing, is no undo step, and changes nothing saved but the Module names a new Module is given.
- Errors, only to the sender, and nothing happens: `bad-value` for one not well formed, whether or not the Service is simulated (`a simulate message takes a control, a module with present, or add`, `a simulate message takes a control or a module with present, not both`, `control must be key, fader, knob, dial or roller`, `index must be an integer 0 to 14`, `index must be an integer 0 to 1`, `a roller takes clicks`, `at must be an integer 0 to 100`, `a knob takes exactly one of clicks or down`, `clicks must be an integer 1 to 100, or -1 to -100: positive is clockwise` (a roller's says `positive is down`), `the Dial takes no index`, `module must be the name of a Module, such as key, fader2 or dial`, `fader has no key: module must name a Module of the Control's kind`, `present must be true or false`, `down must be true or false`, `add must be masterhub, base, key, fader, knob, dial or roller`, `hub must be the name of a Base, such as base or base2`, `a MasterHub and a Base are added on their own: only a Module takes a hub`, `a simulate message that adds takes add, and hub for a Module: nothing else`); `bad-value` for an operation on a Module that is not plugged in (`the Dial module is not plugged in`, `the Key module key2 is not plugged in`; a Fader excepted), a plug of one that is (`the Knob module is already plugged in`), a name no Module has (`there is no Module knob9`, `there is no Base base9`), or a Module added to a Base with a Module on each of its 27 pads (`the Base of MasterHub 1 has no free pad: there is a Module on each of its 27`); `not-simulated` from a Service that drives real MasterHubs (`this Service drives a real MasterHub: simulate is only for a simulated one (bun run sim)`).
- `bun run sim` starts with one MasterHub with a Module of each kind but the Roller module; `--hubs <n>` starts with that many, and `--hub <kinds>`, given once for each MasterHub, with those Modules on it (`--hub base,key,fader,fader`: two Fader modules on one Base). Its Modules are on real pads, so `cells` and `turn` are those of a real Base: the first Module of each kind on the first, third … MasterHub lies as the device first did (the Key module one row over the top), and on the second, fourth … as it lies now (the Key module two columns over the left, the Knob module turned half a turn); a MasterHub made with a Roller module in its list (`--hub base,key,fader,knob,dial,roller`, or `--modules`) lies as it lies now whatever its number, with the Roller module on `1.4.3` (across row 0, hanging two cells over the left edge), since that is the only arrangement found that holds a Module of every kind at once; any further Module goes where an added one does.

## LEDs

A Light is its LEDs taken together: 22 round a Base, 8 in each Fader's track, 3 in each Knob's ring. Each can be given to an Applet by itself, and plays a **Timeline** there: a short loop of colours that its Module runs by itself, in step with every other Module of its MasterHub. All of it is proven on the simulated MasterHub only: single LEDs need a Module on the open firmware, which no device runs yet.

**LED Places and the smaller claim.**

- An LED is a Place: its Light's Place name, a dot, and its number in that Light (`knob:0.2`, `fader:3.7`, `base.14`). LED Places exist on every Module with Lighting, on either firmware and attached or not, so an arrangement is the same wherever it is loaded. `hello`'s `modules` say which LEDs a Module has and where each sits (`leds.seats`).
- An Applet asks for them with `leds: { "min", "max" }` in its `places`, alone or with other Places, and is placed on them with `place` as on any Place.
- **The smaller claim wins.** A Placement on `knob:0` holds the Knob and its ring. If another is placed on `knob:0.1`, that LED is the second one's; the first keeps the Knob and the other two LEDs, goes on running, and is told. What it plays on the taken LED is kept underneath: it shows again when the LED is given back, and still shows while the second plays nothing there. Two Placements cannot hold the same LED Place, as with any Place.
- **A Pin holds.** A Pinned Placement that lists a Light's Place holds every LED of that Light against Placements that are not Pinned: none is placed or moved onto one (`knob:0.1 is held by ring (5b0c77aa)`), a Placement is not pinned onto a Light while one that is not Pinned holds an LED of it (the same sentence, naming that LED and its holder), and one that a Preset, an undo or a redo puts there is `blocked` until the Pin goes. A Pinned Placement on an LED and any Placement on its Light do not conflict: the Light's holder has the rest.
- LED Places are Arrangement like any Place: saved with the state (under `ledPlacements`, see "What the Service holds, and when"), carried by Presets, undone and redone.

**What an LED shows** is the top of: its Light (the hand-set Light, or what an Applet set for the whole Light); what the holder of the Light's Place played on that LED; what the holder of the LED's own Place played on it. `hello`'s `leds` and the `led` message tell the top of the last two, for every LED where there is one.

**A Timeline** is `{ "period", "keyframes" }`: `period` 1 to 65535 ms; 1 to 8 keyframes, each `{ "at", "colour", "fade" }` with `at` in ms from 0 to under the period, rising. `fade: true`: the colour runs in a straight line from the keyframe before to this one; `false`: the colour before holds until `at`, then jumps. The loop closes: the keyframe before the first is the last. One keyframe is a steady colour (a plain colour is told as `{ "period": 1, "keyframes": [ { "at": 0, "colour": "#ff8800", "fade": false } ] }`).

**How a Client draws a played LED.** Nothing is sent while a Timeline runs, so a Client works the colour out itself, with whole numbers only, exactly as the Module does. `T` is the shared clock now: `hello`'s `clock` plus the time since that `hello` arrived. With the LED's `start`, `phase` and `timeline` (`period`, and keyframes `k[0]` to `k[n-1]`):

1. `d = T - start`.
2. `pos = (d + phase) mod period`, from 0 to `period - 1` also when `d` is negative.
3. `i` is the last keyframe with `at <= pos`; if there is none, `i = n - 1`. `j` is the keyframe after `i`, and after the last comes the first.
4. If `n` is 1, or `k[j]` has no fade: the colour is `k[i]`'s.
5. Otherwise, with `L = (k[j].at - k[i].at) mod period` (and `L = period` if that is 0) and `e = (pos - k[i].at) mod period`, each of red, green and blue is `(a * (L - e) + b * e) / L` with the remainder dropped, where `a` is `k[i]`'s value and `b` is `k[j]`'s.

These are the steps of the firmware's contract (the firmware repository's `docs/per-led.md`, "The colour of an LED on a timeline"), with the shared clock in place of bus time. For each MasterHub the Service settles, when its first Module joins, which bus time is the shared clock's 0, and never moves it: the `start` a Module is sent is that bus time and `start`, the same number on every Module of the MasterHub, every time. Bus time is the MasterHub's own USB clock, and that and the computer's clock do not run at quite one rate (tens of parts in a million apart is usual: seconds in a day). So the LEDs of one MasterHub, which play on its bus time alone, stay in step with each other whatever the computer's clock does; and what a Client draws from the shared clock agrees with the device to within a few ms when the MasterHub's first Module has just joined, and parts from it at that rate from then on, as a loop begun "now" does. The Service asks each MasterHub its bus time every 10 s, so that what it sends arrives on time; it does not move a `start` for it. `service/src/leds/timeline.ts` is that arithmetic (`colourAt`), and reproduces every test vector of the contract. A Module draws a frame every 20 ms. The Light's brightness then dims every LED of the Light, whatever it plays: it is the master dimmer, and a Client that draws brightness applies it to played LEDs too.

**In step.** `start` is on the one shared clock, and 0 unless an Applet asked for its loop to begin when it called. So two LEDs playing Timelines of the same period are in step wherever they are on one MasterHub, and what the Service sends the Modules of a MasterHub together takes effect on all of them in the same drawn frame: it is committed at one bus time. Two MasterHubs are on different USB clocks: each is in step within itself, and the two agree to a few ms when they join and part from each other as their clocks do.

**The share.** Every colour sent for one LED is held to a total of 330 (red + green + blue): a colour over that is multiplied by `330 / total`, each channel rounded down. A pure colour reaches 255; white shows as `#6e6e6e`. What an LED shows then depends on its own colour only. `timeline` in `led` and in `hello`'s `leds` is the Timeline after the share: the colours sent. The 330 is from one reading of the vendor firmware's drive limit, not a measurement.

**16 Timelines a Module.** A Module holds 16 different Timelines at a time, those kept underneath a taken LED counted too; equal Timelines are one. The Applet whose `play` would need a 17th is refused with a line in its log (an `applet-log`: `base can hold 16 Timelines, and this would be the 17th: the LED keeps what it showed`), the LED keeps what it showed, and the Placement goes on running. The same on either firmware.

**On a Module that lights whole Lights** (`leds.each` `false`: the vendor firmware) no LED can be set by itself, and nothing new is sent to it. A Light with an LED set alone shows **one steady colour** in place of its Effect: the colour of its lowest-numbered LED that has been set alone; for a Timeline its brightest keyframe (the first of them when several are as bright), after the share, so a blink that begins dark still shows. The Light is static in that colour at its own brightness until none of its LEDs is set alone; then it is the hand-set Light again, Effect and all. `shown` tells it, as it tells a Light an Applet shows (see "`shown`"), and `led` tells each LED as ever. When the Module comes back on the open firmware, its Lights go back and its LEDs play.

**Joins, the stop.** At every join, and after the computer wakes, a Module that lights each LED is set its bus time and sent everything it is to show, with the starts it had: it is in step with the Modules that never left. When the Service stops, every LED goes back to its Light and every Light to its hand-set look.

## Images back to Clients

`GET /image/<module>/<0-14>` and `/image/<module>/panel`, for a Key module (`/image/key/7`, `/image/key2/panel`), and `/image/<module>` for a Dial module (`/image/dial`), return the fitted JPEG of that hand-set picture as it is held now (404 when black, and for a name no Module has). The `?r=` in a URL changes on every new image so a browser never shows a stale copy; the Service ignores it. It counts on from the clock at each start, so no URL is used again for another picture after a restart.

`GET /file/<sha256>` returns an uploaded file's bytes as uploaded, with a `content-type` read from its first bytes (`image/png`, `image/jpeg`, `image/gif`, `image/webp`, else `application/octet-stream`) and `x-content-type-options: nosniff`, so an upload is never served as a page; 404 for a name no kept file has.

`GET /shown/<module>`, for a Key module or a Dial module (`/shown/key`, `/shown/dial`, `/shown/key2`), returns the picture last composed for that Module's Screen: what it shows, the whole Key Screen (480x272) or the Dial Screen (240x240); while a probe is set on a Key module, the probe picture. One URL per Screen, sent with `cache-control: no-store`; a `shown` message with `module` says when to fetch it again. 404 before the Screen's first picture, which is composed when its Module first joins or something on it first changes, and for a name that is no Module with a Screen.

## What the Service holds, and when

- State (every Light, every Screen's brightness, every Key module's void, every image and every Key's nudge of every Module, each under its Module name, and every Placement that is not Pinned; never a probe, which is held only while the Service runs and its writer is connected) is held while the Service runs and **saved on disk**, so a Service restart or crash comes back with it, its Placements running. The Pinned Placements are kept apart from it, also on disk, and so are the Module names. For an `image` write the Service keeps the fitted picture only, never the file a person uploaded; a file uploaded for a `picture` setting is kept as uploaded.
- Where: the state directory, `$XDG_STATE_HOME/masterhub`, else `~/.local/state/masterhub` (an empty or relative `XDG_STATE_HOME` counts as unset). `state.json` is the current state; `presets/<0-5>.json` is one Preset (`name`, `savedAt`, the state); `images/<sha256>-<w>x<h>.png` is each fitted picture, stored once and lossless, so a restored picture is the same picture; `files/<sha256>` is each uploaded file, stored once; `pinned.json` is the Pinned Placements, `{ "version": 1, "placements": [...] }`; `modules.json` is the Module names (below). A saved state names its Placements under `placements` (each `{ id, applet, places, settings, pinned }`); a `state.json` or Preset file from before Applets has none and loads as it is, with no Placements. A Placement that lists an LED Place is kept under `ledPlacements` instead (below). Every file is written under a temporary name and renamed into place.
- A saved state (`state.json`, and `snapshot` in a Preset file) is **version 2**: the same content as version 1, keyed by Module name.

  ```json
  {
    "version": 2,
    "lights":     { "base": [ { "colour": "#ffffff", "brightness": 10, "effect": "static" } ],
                    "fader": [ "... 5 Lights" ], "fader2": [ "... 5" ], "knob": [ "... 3" ] },
    "brightness": { "key": 40, "key2": 40, "dial": 40 },
    "keys":       { "key": [ "<sha256>-72x72.png", null, "... 15 in all" ], "key2": [ "... 15" ] },
    "panel":      { "key": null, "key2": "<sha256>-480x272.png" },
    "dial":       { "dial": "<sha256>-240x240.png" },
    "nudge":      { "key": [ [0, 0], [2, -1], "... 15 pairs in all" ], "key2": [ "... 15" ] },
    "void":       { "key": "black", "key2": "shown" },
    "placements": [ { "id": "3f9a01c2", "applet": "solid", "places": ["key2:7", "base"], "settings": {}, "pinned": false } ],
    "loaded":     { "slot": 2, "changed": true }
  }
  ```

  `lights` holds each Base (one Light), Fader module (five) and Knob module (three); `brightness` each Key module and Dial module; `keys` each Key module's 15 Key images and `panel` its Whole-panel image; `dial` each Dial module's image; `nudge` each Key module's 15 nudges, one for each Key's hand-set image, as pairs `[x, y]` of whole numbers from -5 to 5; `void` each Key module's void, `"black"` or `"shown"`. A picture is the name of its file in `images/`, or `null` for black. A name under a part its kind has no place in (`lights.key`, `nudge.dial`) makes the file unusable. `loaded` is `state.json`'s alone: the Preset slot last loaded or saved (`null`: none), and whether the state has changed since. A Preset file is `{ "name", "savedAt", "snapshot" }`.
- **`ledPlacements`**: a Placement that lists any LED Place (`knob:0.2`) is written under `ledPlacements`, beside `placements`, in `state.json`, in a Preset's `snapshot` and in `pinned.json`, each as under `placements` with one field more: `at`, its position in the one list the two make (`{ "id": "…", "applet": "chase", "places": ["knob:0.0", "knob:0.1"], "settings": {}, "pinned": false, "at": 2 }`). Reading puts the two back into one list in that order; an entry with no `at`, or one past the end, goes last. With no such Placement the key is not written, and a file without it reads as it always did. Why two lists: a Service from before LEDs does not know an LED Place and calls a file that holds one unusable; it does not read `ledPlacements`, so it reads everything else as ever, and what it then saves has no LED Placements, the rest kept. An entry of `ledPlacements` that lists no LED Place makes the file unusable (`ledPlacements[0] lists no LED Place`), and so does one that breaks a rule of `placements` (an `id` that `placements` holds too, a Place that is no Place, two Placements on one LED Place) or whose `at` is not a whole number, 0 or more. The version stays 2, and `pinned.json`'s 1.
- `nudge` is always written, for every Key module of the state. A `state.json` or Preset file from before the nudge has none, and is still version 2: absent, or absent for a Key module that `keys` holds, it reads as 0, 0 for every Key of that Module, so the file loads and looks as it did; loading such a Preset puts every nudge of the Key modules it holds back to 0, 0, echoed as `nudge` in the load's one undo step. Anything else under `nudge` makes the file unusable, as any other wrong shape does, and nothing of the file is read: a name that is not a Key module's, a list that is not 15 pairs (`nudge.key is not 15 pairs`), or a pair that is not two whole numbers from -5 to 5 (`nudge.key[3] is not two whole numbers from -5 to 5`). A version 1 file holds none, and reads as 0, 0.
- `void` is always written, for every Key module of the state. A `state.json` or Preset file from before it has none, and is still version 2: absent, or absent for a Key module the file holds, it reads as `"black"`, so loading such a Preset puts the void of every Key module back to black, echoed as `screen` in the load's one undo step. Anything else under `void` makes the file unusable: a name that is not a Key module's, or a value that is neither (`void.key is not black or shown`). A version 1 file holds none, and reads as black.
- **Version 1**, written by a Service from before Module names, held one Module of each kind: `lights` (`base`, `fader`, `knob`) and `brightness` (`key`, `dial`) as above, and `keys` (15), `panel` and `dial` bare, with no name over them. It is read as the five Modules named by their kind, so nothing in it is lost. Before this Service first writes over a version 1 `state.json` or Preset file, it copies the file beside itself as `state.json.v1` or `presets/<slot>.json.v1`, flushed to the disk, with a log line, and never touches the copy again (one already there is left as it is). A file that is only read stays as it was: a Preset file is written only when its slot is saved. The pictures and uploaded files a `.v1` copy names are kept as those of any saved state are, so going back to an older Service is copying the `.v1` files back over the files they came from. `pinned.json` is as it was.
- `modules.json` is which Module has which Module name: `{ "version": 1, "modules": { "key": { "serial": "…", "port": "3-4.1.1.3" }, "key2": { "serial": "…", "port": null } } }`, each bound name with the serial it is bound to (`null` for a Module bound by its port) and the USB port it was last seen on (`null` when unknown), from which `hub` and `pad` are worked out. It is written whenever a Module is given a name or seen on a new port, and by a `module` write. A name with nothing bound to it is not in the file. A state that names a Module the file does not (the file was lost) still loads: that name exists with nothing bound to it.
- `windows.json` is the table of Key windows of each Key module that has one of its own, by the Module's serial number: `{ "version": 1, "windows": { "<serial>": { "columns": [[0, 78], "... 5 ranges"], "rows": [[2, 76], "... 3"] } } }`. A Key module with no entry has the default table, and a table equal to the default is not written. It is written at once on every `windows` write that changes a table, before the change is applied (one the disk refuses is refused, see "`windows`"), and only then: a state directory in which no table was ever set has no such file. Outside every state, as `modules.json` is. An unusable one (not JSON, the wrong shape, a table that breaks a rule of the `windows` write) means the default for every Key module, a log line, and the file set aside as `windows.json.bad`; it holds no clean-up back.
- `settings.json` is the settings: `{ "version": 1, "dark": { "when": "idle", "minutes": 10, "firstTouch": "wake" } }`. A setting the file leaves out is its default, and with no file all three are (`never`, 10, `wake`). An unusable one means the defaults, a log line, and the file set aside as `settings.json.bad`. It is outside the state, as `modules.json` is, and written at once on each change. Whether the MasterHubs are dark is in no file.
- Going back to a Service from before the Roller module: that Service does not know the Module name `roller` or the Places `roller:0` and `roller:1`. Given a `modules.json` that names a Roller module it calls the file unusable, sets it aside as `modules.json.bad` and names every Module afresh. Given a `state.json` that holds a Placement on a roller it calls the file unusable, sets it aside as `state.json.bad` and starts from the defaults, so the hand-set look and the Arrangement go too; a Preset file that holds a roller Place reads as an empty slot and is set aside when that slot is next saved or cleared, and a `pinned.json` that holds one is set aside as `pinned.json.bad` and the Pins are gone. So before going back to such a Service, remove every Placement on a roller (also from the Presets and the Pins) and forget the Roller module while it is unplugged.
- When: `state.json` is written 500 ms after the last change and again at stop; a Preset file when it is saved; `pinned.json` at once, on every change to a Pinned Placement, and `state.json` with it for a pin or an unpin; `modules.json` at once, on every change to the Module names (a write still under way when another change comes is followed by one more, with the names as they then are). The saved state is read at start and held before any Client or Module sees it: the `hello` and every Module's join send it; one log line then names the directory and says `restored, <n> pictures, <m> Placements` (the Pinned among them) or `none saved, starting from defaults`. A Service started with no state directory (the tests) reads and writes nothing, and logs no such line; it keeps uploaded files in a temporary folder of its own, removed when it stops.
- Nothing on disk changes until the Service holds its port, so a second Service that fails at the port touches none of the running one's files.
- A missing `state.json` means the defaults below. An unusable one (not JSON, or the wrong shape, a Placement that is not well formed included: two on one Place, an `id` twice, a Pinned one, a Place that is no Place) means the defaults, a log line, and the file set aside as `state.json.bad` (then `state.json.bad.1` and so on, never over an earlier one). An unusable Preset file reads as an empty slot, and is set aside when its slot is next saved or cleared. An unusable `pinned.json` (not JSON, cut short, the wrong shape, two Pinned Placements on one Place, an `id` twice, one not marked `pinned`, or an `id` a Placement in `state.json` has) means no Pinned Placements, a log line, and the file set aside as `pinned.json.bad` in the same way. An unusable `modules.json` (not JSON, the wrong shape, a name that is no Module name) means no names: it is logged and set aside as `modules.json.bad`, and every Module is named afresh in the order it is seen; since it names no picture and no file, it holds no clean-up back. A picture file that is missing, will not decode or is the wrong size leaves that picture black, with a log line. One that is there but cannot be used (anything but a missing file) also has the file that names it, `state.json` at start or a Preset file when it is loaded, copied to the next free `.bad` name, with a log line naming both; the original stays in place and in use. When a `.bad` file with the same bytes is already there, no new copy is made and the line says `already kept as <name>`.
- Picture files that no saved state or Preset names are removed at start and after a Preset is saved or cleared, and so are temporary picture files left by an interrupted write. Uploaded files that no saved state, Preset or Pinned Placement names, and temporary ones, are removed at start only, so a file uploaded in this run is kept at least until the next start. Only those names are removed: any other file or directory in `images/` or `files/` is left alone. What a `.v1` copy names counts as named. While any file was unusable at start, any set-aside or copied-aside file (`*.bad`, `*.bad.<n>`) is there, or a `.v1` copy cannot be read, no picture file or uploaded file is removed, since those files may name some of them; deleting them lets clean-up resume at the next start.
- A saved Placement runs once the Service has read its Applet folders at start; until then the `hello` lists it as `missing`. One whose Applet is not listed stays `missing` and holds its Places all the same. The same goes for a Pinned one.
- No `placement` is ever given twice: at start the Service counts every `placement` that `state.json`, a Preset or `pinned.json` holds as given, so a Preset loaded later never brings back one that now means another Placement.
- A save that fails is logged once, as `could not save state: <why>` (not again while the cause stays the same), and tried again at the next change or at stop. One still failing at stop is logged again, as `could not save state at stop: <why>`. It never stops the hand-back.
- Not saved: undo and redo steps (they start empty), Controls, which Modules are present, each Module's firmware (read at every join), what each Applet showed and what each LED played (a saved Placement starts afresh, and plays again). A Placement on a Module the Service has no name for (a Preset from before that Module was forgotten) is kept as it is, `missing`, and runs once a Module is given that name.
- Defaults, for every Module nothing is saved for (at a first start, and for each Module first seen later): Screens at brightness 40 and black, a Key module's void black, Base and Fader Lighting static white at 10, Knob Lights at 4 and off, so they stay dark unless something needs them.
- The Screens always show the Arrangement over the hand-set look, and so does the Lighting, whether or not a Client is connected: each Module is given what shows on it as it joins (after a start, the saved state), and every change after. A Client connecting or leaving changes nothing on a MasterHub. Each Screen is composed and sent by itself. One MasterHub's two Screens keep up at 30 pictures a second together on the device; on the simulation, twelve MasterHubs' 24 Screens each kept an Applet's 20 pictures a second, for most of one processor core; every picture tears a little (the device draws into the picture it shows), so slow, soft motion hides it best.
- Output is newest-wins per target: if a Client sends images faster than a Screen draws, the Service drops the stale ones and sends only the newest. Every accepted write is still echoed.

# Writing an Applet

An **Applet** is a small TypeScript program the Service runs, which draws on and listens to the Places it is given. A
**Place** is one part of a MasterHub that can be given to an Applet: a Key with its Key window (`key:0` to `key:14`), a
Fader with its Light (`fader:0` to `fader:4`), a Knob with its Light (`knob:0` to `knob:2`), a Dial with its Dial Screen
(`dial`), a Base's Light (`base`), or a roller of a Roller module (`roller:0`, `roller:1`: no Light, no press, no picture; it is
heard turning). Those are the 27 Places of one MasterHub with one Module of each kind. The Service
drives any number of Modules and names each one, and a Place on a second Module of a kind begins with that Module's name:
`key2:3`, `fader2:0`, `dial2`, `base2`, `roller2:1` (see [Places on more than one Module](#places-on-more-than-one-module)). A
**Placement** is one Applet running on a set of Places with its own settings; the same Applet can be placed more than
once, and each Placement runs in a Bun Worker of its own. One Place has one holder. Where an Applet shows nothing, the
hand-set look (what a person set by hand: pictures, Lights, Screen brightness) shows through, so an indicator can hold a
Light all the time and be seen only when it has something to say.

The built-ins in this folder are Applets like any other, and worked examples: `picture.ts`, `signal.ts`, `preset-dial.ts`,
`drift.ts`, `ripple.ts`.

## Where the files go

- Three folders, read in this order. Built-ins: here, `service/applets/`. Worked examples: `service/examples/applets/`, which
  the Bench lists under their own heading, "Examples". Your own: `$XDG_CONFIG_HOME/masterhub/applets/`, else
  `~/.config/masterhub/applets/` (under `bun run sim`, the folder `--own` names, if any).
- An Applet is `<id>.ts` or `<id>/index.ts`, and its id is that name: lower-case letters, digits and `-`, starting with a
  letter or digit. One of your own with a built-in's or an example's id replaces it, with a line in the journal; an example
  with a built-in's id is left out, with a line. So to change an example, copy it into your own folder and edit the copy.
- A file whose name begins with `_` is a shared helper for the Applets in its folder, never an Applet itself.
- An Applet imports `"masterhub"` (the Worker makes that the Service's own API), Bun's and Node's built-in modules, and
  packages installed in its own folder (`<id>/node_modules`). It is ordinary Bun TypeScript running as you: it may use
  the network, files and child processes. Start a child process asynchronously, kill it from `onStop`, and give it a time
  limit that holds without the Worker: a Worker that is terminated (one blocked in a synchronous child, say, once it stops
  answering) does not take its children with it, nor does Bun's own `timeout` option survive it. Signal runs its check under
  coreutils `timeout -s KILL`, in a process group of its own (`detached: true`), and kills that group from `onStop`.
- The Service writes `masterhub.d.ts` and `tsconfig.json` into your folder when they are missing, so an editor checks
  an Applet as it is typed. Delete either and the next start writes it again.
- The built-ins and the examples run from a copy the Service makes when it starts, so an edit to them changes nothing until
  the next start (`startService` has `applets.watchBuiltin` for building and testing them). Your own folder is watched.

## The definition

The file's default export is `defineApplet({ ... })`:

```ts
import { defineApplet, draw } from "masterhub";

export default defineApplet({
  name: "Unread mail",
  description: "Breathes a Light while a mailbox has unread mail.",
  places: { base: true },
  settings: {
    colour: { type: "colour", label: "Colour", default: "#ffaa00" },
    maildir: { type: "text", label: "Maildir" },
  },
  start(ctx) {
    const check = async () => {
      (await unread(ctx.settings.maildir)) > 0
        ? ctx.base!.light.set({ colour: ctx.settings.colour, effect: "breathing" })
        : ctx.base!.light.clear();
    };
    const timer = setInterval(check, 30_000);
    ctx.onStop(() => clearInterval(timer));
  },
});
```

- `name` and `description`: what the Bench shows.
- `places`: what it can be placed on, and a Placement must fit it. `keys: { min, max, shape }` where `shape` is `any`,
  `row` (side by side in one row, no gap) or `block` (a filled rectangle); `faders`, `knobs`, `rollers` and `leds`: `{ min, max }`; `dial` and
  `base`: `true` (needed), `false` or left out (not taken), or `"optional"`. Every Placement holds at least one Place.
  `leds` are single LEDs, counted by themselves (see [LEDs](#leds)): an LED is not its Light's Fader, Knob or Base.
  The counts are of Places, whichever Modules they are on: `faders: { min: 1, max: 10 }` lets one Placement take the
  Faders of two Fader modules. Keys are always those of one Key module, so 15 is the most there can be; `dial` and `base`
  are one Dial and one Base at most.
- `settings`: a flat list of fields the Bench turns into a form, by key: `text`, `number` (with `min`, `max`, `step`),
  `colour` (`#rrggbb`), `toggle`, `choice` (with `options`), and `picture` (a file a person uploads: PNG, JPEG, GIF or WebP,
  at most 16 MB). Each has a `label`, and all but `picture` may have a `default`. A setting nobody chose and with no default
  is `undefined`. A picture setting arrives as `{ file, path }`: the uploaded file's name (its SHA-256) and where it lies,
  to read or to hand to the kit. The Service refuses a value outside `min` and `max`, so give a `number` that becomes a
  wait a `max`: any Client can fill in settings, and `setTimeout` takes a delay over 2³¹−1 ms (about 24.8 days) as 1 ms.
- `start(ctx)`: called once per run of the Placement. It may be `async`.

## What `ctx` gives

Only the Places the Placement holds are there. Every Place has `module`: the Module name of the Module it is on (`key`,
`fader`, `dial`; `key2`, `fader2` for a second Module of a kind), and its `present` and `on("present", fn)` are that
Module's.

- `placement`: the Placement's id.
- `settings`: what the person chose, else the default.
- `keys`: its Keys in reading order (left to right, then top to bottom). They are all on one Key module: a Placement never
  holds Keys on two. Each has:
  - `module`, `index`, `column`, `row`: which Key module it is on, and which Key it is there (rows of five);
  - `window`: its Key window on the Key Screen, in Screen pixels; `inSurface`: the same rectangle from the Surface's
    top-left corner;
  - `present`: whether the Key module is attached; `down`: whether the Key is down now;
  - `show(picture)`: a 72x72 picture laid on the Key slot; not smeared. Round it, the rest of the Key window is black
    when the picture is opaque (RGB, or RGBA with no pixel whose alpha is under 255: all the kit's `solid` and `fit`
    pictures, and an SVG over a ground of its own), and what lies beneath when it has at least one see-through pixel;
    `clear()`: the hand-set look again;
  - `on("down" | "up", fn)`, and `on("present", fn)` when the Key module comes or goes.
- `surface`: when it holds a Key, the smallest rectangle of the Key Screen covering all its Key windows (`x`, `y`, `width`,
  `height`, in Screen pixels, gaps included); `show(picture)` of exactly that size, of which only its own Key windows
  show; `clear()`.
- `faders`: in the order the Placement lists them, which may take them from several Fader modules. Each has `module`,
  `index`, `at` (its position, 0 at the bottom to 100 at the top), `light`, `present`, `on("move", fn)` and
  `on("present", fn)`.
- `knobs`: in the order the Placement lists them, from one Knob module or several. Each has `module`, `index`, `down`,
  `light`, `present`, `on("turn", fn)` (one Click: `1` clockwise, `-1` counter-clockwise), `on("down" | "up", fn)` and
  `on("present", fn)`.
- `rollers`: in the order the Placement lists them, from one Roller module or several. Each has `module`, `index` (0 or 1),
  `present`, `on("turn", fn)` and `on("present", fn)`. It has no `light`, no `down` and no `show`: a Roller module has
  neither Light nor press, and the Service never writes to it. `fn` is given `1` or `-1`: one report of the Module, not one
  detent, so a short stroke is a dozen Clicks or more, and a fast one may report few (the firmware drops some). Add them up
  yourself. With the Module right way up (lying across, its contact end on the right), `1` is down (the roller's top
  pushed toward a person sitting at the Module's bottom edge) and `-1` up. What was seen, on one unit, by listening
  while one roller was pushed one way: `index` 1 is the left roller, at the end away from the contacts, and its top
  pushed up gave `-1`. What follows, from the firmware reading and from there being two rollers:
  `index` 0 is the right roller, at the contact end, and `1` is down on both. Index 0 and the down direction were heard
  only in an earlier, unlabelled listen. See [protocol.md](../../docs/protocol.md#roller-module-0204-m0).
- `dial`: one Dial at most. `module`, `down`, `present`, `show(picture)` (240x240), `clear()`, `on("turn", fn)`,
  `on("down" | "up", fn)`, `on("present", fn)`.
- `base`: one Base at most. `module`, `light`, `present`, `on("present", fn)`.
- `leds`: the LEDs it holds by their own Places, in the order the Placement lists them, from any Modules. Each has `place`,
  `module`, `light`, `index`, `x`, `y`, `each`, `own`, `present`, `play(what, options)`, `clear()`, `on("own", fn)` and
  `on("present", fn)`: see [LEDs](#leds).
- `light.set({ colour, brightness, effect })` on a Fader, Knob or the Base: any of the three, and what it leaves out is the
  hand-set Light's; `brightness` is 1 to 100, and `effect` one of `off`, `static`, `breathing`, `strobe`, `spring`,
  `cycling`, `random`, `wave`, `water`, `rainbow` (`EFFECTS` from `"masterhub"` lists them, for a `choice` setting).
  `light.clear()`: the hand-set Light again. `light.leds`: the LEDs of that Light, by their number in it (8 in a Fader's
  track, 3 in a Knob's ring, 22 round a Base): see [LEDs](#leds).
- `frames(fn)`: calls `fn(now)` once per frame with the shared clock (at most 30 a second) while the Applet keeps up: a tick
  that comes while the last one's `fn`, or the promise it returned, is still running is skipped. Returns the function that
  stops it; an Applet that animates only now and then stops its ticks when it is still.
- `clock.now()`: the shared clock in ms, the same number in every Applet at one moment.
- `neighbours(key)`: for one of its Keys (or its index), the other Placements holding the Keys to its `left`, `right`, `up`
  and `down` on the same Key module, each as `{ placement, applet }`; a side with no Key, or no other Placement there, is
  absent. A Key on another Key module is never a neighbour.
- `onNeighbours(fn)`: called whenever any of its Keys' neighbours changes.
- `channel(name)`: small JSON messages among all running Placements, relayed by the Service. `send(msg)` goes to every other
  Placement listening on that name, never back to the sender; `on((msg, from) => ...)` hears them, with who sent each.
  A message sent from an `onStop` function is not relayed: a Placement that is stopping cannot hand anything on, so the
  others must notice it has gone (the Baton example does, by a timeout).
- `presets`: the six Preset slots. `list()` (null for an empty slot), `current()` (`{ slot, changed }`: the slot last loaded
  or saved, and whether anything changed since), `load(slot)` (resolves once it is in force, or rejects with the Service's
  sentence), and `on(fn)` when any of that changes. A load stops every Placement the Preset does not hold, unless it is
  Pinned; when that is the one that asked, its promise never settles.
- `log(...parts)`: one line to the journal and the Bench's message log.
- `onStop(fn)`: runs when the Placement stops (removed, changed, restarted, the Service stopping); together they get 200 ms.
- `configDir`: the Service's configuration folder (`$XDG_CONFIG_HOME/masterhub`, else `~/.config/masterhub`; under
  `bun run sim`, the `config` folder in its state folder), when it has one; `undefined` when it has none.

A roller is heard and nothing more, so an Applet on one adds the Clicks up itself and shows the sum on a Place that can show
it (here only the log), or sends it on a `channel` (saved as `roll-count.ts`, so it does not replace the example `tally.ts`):

```ts
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Roll count",
  places: { rollers: { min: 1, max: 2 } },
  start(ctx) {
    let total = 0;
    for (const roller of ctx.rollers) roller.on("turn", (clicks) => ctx.log(`${roller.module}:${roller.index} ${(total += clicks)}`));
  },
});
```

The Applet is told the state of its Controls at the start (`down`, `at`), so a Key already down is never taken for a press.
An event reaches only the handlers already set with `on`: a press that comes while an `async` `start` is still awaiting
(drawing its first pictures, say) is not kept for later, so set the handlers before the first `await`.
A Placement runs whether or not its Modules are attached; what it last showed is put back when one joins.

## Places on more than one Module

The Service drives every Module it finds: two Fader modules on one Base, or several MasterHubs. It knows each by a
**Module name**: the kind (`key`, `fader`, `knob`, `dial`, `base`, `roller`) for the first Module of that kind it ever saw, then
`key2`, `fader2` and so on, bound to the Module's serial number so that it stays with the Module. An Applet never has to
ask for this: a person chooses the Places, and the Applet is handed them. What changes for the Applet is small:

- **Every Place in `ctx` says its Module**: `key.module`, `fader.module`, `ctx.dial.module`, `ctx.base.module`. With
  `index` that is the Place's name: `` `${fader.module}:${fader.index}` `` is `fader2:3`.
- **Its Keys are all on one Key module.** A Surface is a rectangle of one Key Screen, so the Service refuses a Placement
  with Keys on two (`its Keys must all be on one Key module, not on key and key2`). To show on two Key modules, place the
  Applet twice; two Placements can still work together over a `channel`, and on the shared clock.
- **Its Faders, Knobs and rollers may come from several Modules**, in the order the Placement lists them. `index` alone no
  longer tells two of them apart (`fader:0` and `fader2:0` are both index 0), so keep what you remember by the Fader, Knob or
  roller object itself, or by its position in `ctx.faders`, never by `index`.
- **`dial` and `base` are any one Dial and any one Base**: `dial2`, `base` is a fair pair. They need not be on the same
  MasterHub as the Placement's other Places.
- **`present` is per Module.** With Places on two Modules, one can be unplugged while the other stays: each Place's
  `present` and `on("present", fn)` follow its own Module.
- **`neighbours` looks only within the Key module.** A Key on another Key module is never beside one of yours.
- **The Lighting budget is each Module's own**: ten reports a second on `fader`, and ten more on `fader2`.

This Applet takes up to ten Faders, so it can hold those of two Fader modules, and lights each Fader's Light while that
Fader is the highest of them all:

```ts
import { defineApplet, type Fader } from "masterhub";

export default defineApplet({
  name: "Highest",
  description: "Lights the Light of whichever of its Faders is highest.",
  places: { faders: { min: 2, max: 10 } },
  settings: { colour: { type: "colour", label: "Colour", default: "#00ff80" } },
  start(ctx) {
    let lit: Fader | undefined; // the Fader itself: two Faders on two Modules can share an index
    const update = () => {
      const top = ctx.faders.reduce((a, b) => (b.at > a.at ? b : a));
      if (top === lit) return; // a Light already set is not set again: the Lighting budget is each Module's own
      lit?.light.clear();
      (lit = top).light.set({ colour: ctx.settings.colour, effect: "static" });
      ctx.log(`highest: ${top.module}:${top.index}`); // its Place: `fader:2`, or `fader2:2` on a second Fader module
    };
    for (const fader of ctx.faders) fader.on("move", update);
    update();
  },
});
```

Placed on `fader:0` to `fader:4` it works on one Fader module; placed on those and `fader2:0` to `fader2:4`, the same
code compares all ten. The Level example ([`../examples/applets/level.ts`](../examples/applets/level.ts)) is written the
same way. You need no second Module to try it: `bun run sim --hub base,key,fader,fader,knob,dial` simulates a MasterHub
with two Fader modules. More than one Module of a kind, and more than one MasterHub, are proven on the simulation only.

## Pictures

- A picture is `{ data, width, height }`, raw RGB or RGBA, of exactly the size of where it goes. RGBA is laid over what is
  beneath, so a badge over a hand-set picture is possible. The kit makes them. On a Key, a picture with no see-through
  pixel covers the whole Key window (black round the picture); one see-through pixel, and what is beneath shows round it.
- While a Client has a probe set on a Key module (the Bench's Ruler and Probe), that Key Screen shows the probe over
  everything, an Applet's pictures included. The Applet is not told and runs on; its pictures show again when it ends.
- The sizes come from `"masterhub"`, each `{ width, height }`: `KEY_PICTURE` (72x72, what a Key's `show` takes),
  `DIAL_SCREEN` (240x240, what the Dial's `show` takes) and `KEY_SCREEN` (480x272, what Key windows and the Surface are
  rectangles of). `KEY_WINDOWS` and `isVoid` come from there too.
- On a Key, whichever of the Key's `show` and the Surface's `show` came last shows there.
- The Key Screen is one plain canvas of 480x272 pixels, x to the right and y down, and a pixel shown is the pixel sent.
  Each Key is one rectangle of it, its Key window: what is properly visible through it without an extreme angle, from
  columns 1 to 80, 101 to 180, 200 to 279, 300 to 379 and 399 to 479 and rows 0 to 74, 97 to 174 and 196 to 271. The
  windows are not one size (80 or 81 wide; 75, 78 and 76 high), so read `key.window` and never assume one; the outermost
  pixel or two of a window are at the fringe of what is seen. `KEY_WINDOWS` is all 15 of the default table, by Key index: right for designing a picture, but not what a given Key module has, since a person can set a Key module's own table. What your Placement's own Module has is what you are given: each Key's `window` and `inSurface`, and the `surface`. When that table changes, the Placement is started again with the new ones and the same settings. A Key slot,
  where a Key's `show` picture lies, is 72x72 inside its window: 3 to 4 px from the window's left edge and 1 to 4 px from
  its top.
- A pixel in no Key window is a **void pixel**: it lies between the Keys and shows through none. `isVoid(x, y)` says so of
  a Key Screen pixel by the default table, as `KEY_WINDOWS` is (add `surface.x`, `surface.y` to a Surface pixel first); on
  your own Module a pixel is void when it is in none of your Keys' `window`s. Key rectangles are in Key Screen pixels, void
  included, so motion drawn on the Surface crosses from Key to Key at an even speed, and an Applet that draws across Keys
  can skip the void or count on it. What falls outside its own Key windows is never shown.
- The Service sends void pixels black, so nothing lit between the Keys bleeds into a Key's edge, unless a person has set
  that Key module's void to be shown (the Bench's **Show void pixels**; `void` on a `screen` write). Nothing changes in this
  API either way: an Applet's Surface is still cut to its Key windows, and no Applet's picture reaches a void pixel. Only a
  Whole-panel image does, and only while that Module's void is shown.
- The Service composes a Screen at most 30 times a second, and only when something on it changed; per Placement the newest
  picture wins. A picture shown outside a frame tick (a press) is composed at once when the limit allows. Every Screen
  tears, and a whole Key Screen frame is a 480x272 picture to send, so slow, soft motion looks best.

## The kit: `draw`

`draw.solid` returns the picture itself; the other three return a Promise of it, so `await` them.

- `draw.solid(colour, width, height)`: one colour, opaque.
- `draw.svg(svg, width, height)`: an SVG (text, shapes, gradients), scaled to fit within that size with its shape kept and
  centred, and drawn at the size it is shown, so edges and text stay sharp. What it leaves uncovered is clear: give it a
  background of its own for an opaque picture, as Preset dial does.
- `draw.fit(input, width, height)`: any PNG, JPEG, GIF or WebP (bytes, or a picture setting's `path`), upright, covering the
  size and cropped about its centre, as a Client's picture is.
- `draw.frames(input, width, height)`: every frame of an animated GIF or WebP, each fitted, and how long each shows in ms
  (`{ frames, delays }`). A still picture is one frame with a delay of 0: show it once, with no frame ticks. A delay shorter
  than a frame tick cannot be kept; Picture shows one frame a tick at most, timed from the file's own delays. A Worker's
  memory is the Service's, so the kit keeps at most 128 MB of frames: when the file's frames at the size asked
  (frames x width x height x 4 bytes, counted from the file before anything is decoded) would take more, it decodes only the
  first, gives it with a delay of 0, and says why in `firstOnly`. Log that once and show the first frame, as Picture does.
  Across all 15 Keys (479x272) that is 257 frames; on one Key's Surface (81x78 at most), over 5000.

Every picture comes back RGBA of the size asked for. `fit` and `frames` look at the first bytes before anything is decoded,
and anything but a PNG, JPEG, GIF or WebP (an SVG or a TIFF, say) rejects with `not a PNG, JPEG, GIF or WebP picture`;
`draw.svg` is for SVG the Applet writes itself. A file that cannot be decoded rejects too: catch it, say so once in the log,
and show nothing, as Picture does.

## Lights: the Lighting budget

A Module takes at most 10 Lighting reports a second, shared by all its Lights (each Module has that budget to itself), and
each property (colour, brightness, Effect) is one report. So a Light cannot be animated frame by frame. Set an Effect instead: it costs one report, then runs
by itself on the Module's own clock. An Applet that sets Lights faster than the budget is never let past it; what it set
last is sent when there is room.

Each `light.set` replaces the Applet's last one whole, and what it leaves out is the hand-set Light's, not what the Applet
set before. A Knob's hand-set Effect is `off` until a person changes it, so a colour alone on a Knob's Light shows nothing:
set `effect: "static"` with it, as the Mixer example does.

## LEDs

A Light is its LEDs taken together: 22 round a Base, 8 in each Fader's track, 3 in each Knob's ring. Each LED is a Place of
its own, named by its Light's Place, a dot, and its number in that Light: `base.14`, `fader:3.7`, `knob:0.2`, `fader2:0.0`.
An Applet reaches LEDs in two ways:

- **By their own Places.** `leds: { min, max }` in `places` asks for single LEDs, as `keys` asks for Keys; a person places
  it on any LEDs, of one Light or of several Modules, and they arrive as `ctx.leds`, in the order the Placement lists them.
- **Through a Light it holds.** A Fader's, a Knob's or the Base's `light.leds` are the LEDs of that Light, by number. The
  Placement holds them because it holds the Light, and needs no `leds` in `places` for that.

**The smaller claim wins.** A Placement on `knob:0` holds the Knob and its ring. If another is placed on `knob:0.1`, that
LED is the second one's, and the first keeps the Knob and the other two LEDs and goes on running. Each LED of a Light says
whether it is still the Placement's own (`own`): it is, until another Placement holds that LED's own Place, and
`on("own", fn)` tells when one is taken or given back. `own` says who holds the LED, not what shows there. What is played
on a taken LED is kept underneath: it shows again when the LED comes back, and it may still show meanwhile, for as long as
the Placement that took the LED shows nothing on it (it has played nothing there yet, or it has crashed and is not
running). So an Applet that reads `own: false` knows the LED is another's to set, not that its own colour has gone. An LED
in `ctx.leds` is always `own`.

An LED has:

- `place`, `module`; `light` and `index`: which Light of its Module it belongs to, and its number in that Light;
- `x`, `y`: where it sits in its Module's outline, 0 to 1, x to the right and y down, so "from the bottom up" can be
  written once for any Module. The tables are assumed until the Modules have been measured: a Base's LEDs run round its
  edge, clockwise from the left end of the top edge; a track's LED 0 is at the bottom; a ring's LED 0 is at the top;
- `play(what, { phase, from })`: what the LED plays from now on, by itself. `what` is a Timeline, or a plain colour
  (`"#ff8800"`), which is a Timeline of one keyframe. `clear()`: what is underneath again (what the Light's holder played
  on it, else its Light);
- `each`, `own`, `present`, and `on("own" | "present", fn)`.

A **Timeline** is a short loop of colours: `{ period, keyframes }`. `period` is 1 to 65535 ms. There are 1 to 8 keyframes,
each `{ at, colour, fade }`: `at` in ms from 0 to under the period, rising; `fade: true` runs the colour in a straight line
from the keyframe before to this one, `fade: false` holds the colour before until `at` and then jumps. The loop closes: the
keyframe before the first is the last. `play` throws a `TypeError` for a Timeline that breaks a rule, saying which.

```ts
// A blink: red for half a second, dark for half a second.
const blink = { period: 1000, keyframes: [{ at: 0, colour: "#ff0000", fade: false }, { at: 500, colour: "#000000", fade: false }] };
for (const led of ctx.leds) led.play(blink);
```

**In step by default.** Unless told otherwise, every loop began at the Service's one epoch: two LEDs playing Timelines of
the same period are in step wherever they are, on any Module of the MasterHub, with nothing written for it. `phase` (0 to
65535 ms) shifts one LED along the loop, so a chase round the LEDs an Applet holds is one Timeline and a phase for each:

```ts
// A dot that runs round ctx.leds once every two seconds, a tail fading behind it.
const n = ctx.leds.length, period = 2000;
const dot = { period, keyframes: [{ at: 0, colour: "#00a0ff", fade: false }, { at: Math.floor((2 * period) / n), colour: "#000000", fade: true }] };
ctx.leds.forEach((led, i) => led.play(dot, { phase: period - Math.floor((i * period) / n) }));
```

`from: "now"` begins the loop at the call instead, for a look that must start with what set it off.

**The Module runs it.** A Timeline is handed to the Module once and plays there by itself, on the clock every Module of a
MasterHub shares, so nothing is sent while it runs and nothing runs in the Applet. Anything that repeats belongs in a
Timeline, never in `frames`: a `play` on every frame is a flood of changes, each a little late, where one Timeline is
exact.

**The share.** A colour's red, green and blue are held to a total of 330 for each LED: a pure colour reaches 255, and white
shows as 110 each. A colour over that is scaled down, each channel alike, so what an LED shows depends on its own colour
only, and nothing one Applet does dims another's LEDs. What Clients are told for an LED is the colour after the share.

**16 Timelines a Module.** A Module holds 16 different Timelines at a time, counting those kept underneath a taken LED.
Equal Timelines share one, so 22 LEDs on one blink with 22 phases take one. A `play` that would need a 17th is refused
with a line in the Placement's log, the LED keeps what it showed, and the Placement goes on running.

**`each`: what the Module can do.** Only the open firmware lights each LED. A Module on the vendor firmware lights whole
Lights, and its LEDs say `each: false`: a Light with an LED set alone then shows one steady colour in place of its Effect,
that of its lowest-numbered LED that has been played on (for a Timeline, its brightest keyframe, so a blink that begins
dark still shows), at the Light's own brightness, until none of its LEDs is. `each` is read when the Module joins, so it
changes with `present`. An arrangement is the same on either firmware, and an Applet need not ask; one that draws
something only single LEDs can show may say so in its log when `each` is false.

The Light's brightness is the master dimmer over all its LEDs, and while the MasterHubs are dark every LED is dark.

## What restarts a Placement

- A change to its settings or its Places, or a person's Restart in the Bench. Pinning or unpinning gives it a new id: a new
  run. A Preset load, an undo or a redo leaves a Placement with the same id, Applet, Places and settings running untouched.
- **Any edit under its own folder** (or to its file): the Service watches your folder, and a changed file restarts every
  Placement of that Applet (changes within 200 ms count as one). A change to a `_` helper restarts every Placement of every
  Applet in that folder. So an Applet keeps what it wants to remember in `ctx.configDir` (a file of its own there, outside
  `applets/`), never beside its own file. `node_modules` and names beginning with `.` are not watched.
- A crash (an uncaught error or unhandled rejection, or a Worker that ends by itself): logged with the error, what it showed
  cleared, and restarted after 1 s, then 2 s, 4 s and so on up to 60 s. Five crashes within five minutes and it is
  `failed`: it stays stopped until its files change or a person restarts it.
- Stuck: the Service pings every Worker every 2 s. One that has not answered for 5 s (or not started within 5 s) is
  terminated, and that counts as a crash. So never block the Worker for long: a busy loop that runs for seconds is stopped.
- Flooding: more than 2000 messages to the Service within 2 s (every `show`, `clear`, `light.set`, log line and channel
  message is one) ends the run at once, as a crash, with `flooding` in the log. An Applet that shows on every frame tick
  sends a few hundred in that time; a loop that posts sends 2000 within a few ms. So show and set from events and frame
  ticks, never in a loop.

When a Placement stops, everything it showed is cleared at once, and its `onStop` functions get 200 ms before its Worker is
terminated.

## What an Applet cannot do

- Set a Screen's brightness: it belongs to the whole Screen, so it stays in the hand-set look.
- Hold a Place another Placement holds. A person arranges the Places; the Service never moves a Placement.
- Hold Keys on two Key modules, or draw one picture across two Key Screens: place it once on each.
- Log without end: a line over 500 characters is cut, and past 20 lines in a second the rest of that second are dropped,
  with one `<n> lines dropped` line after it.
- Send a channel message over 64 KB once serialised: it is dropped (the first in a run is logged).

**A rule for every Applet: never run what a setting holds.** A Client can arrange Applets and fill in their settings, and
any program on the machine can be a Client, so every setting value can come from anyone. The Service keeps its side (no
setting type carries a command or a path, and a picture setting names an uploaded file by its hash), but what an Applet does
with a value is up to the Applet: never use one as a command, a path or shell text. Pick by name from a folder of your
own instead, as Signal picks its check from `signals/` by a file name it checks first.

## A worked example: Ripple, and handoff between neighbours

Neighbouring Placements can animate together with no more than this: Key rectangles are in Screen pixels and the clock is
shared. Two Placements that draw the same function of position and time line up with no messages at all. That is Drift:
each Drift Placement draws `gradient(rect, screen, now)` for its own Surface on the frame ticks, and the gradient at one
Screen pixel and one moment is the same colour in every Placement, so two Drifts side by side are one picture.

When one Placement must tell the others something, it uses a channel. Ripple (`ripple.ts`) sends a ring outwards from a
pressed Key across every Ripple Placement: a soft band about 28 px wide, black inside and outside it, that fades as it
goes. Place it on Keys 0, 1 and 2, and again on Keys 3 and 4: press Key 0, and the ring crosses Keys 1 and 2 and goes on
across Keys 3 and 4 as if the two Placements were one.

1. **Say where and when, not what to draw.** On a Key down, the Placement that holds the Key sends where the ring began
   (its Key window's centre, in Screen pixels) and when (the shared clock), and handles the same ring itself, since a
   channel never sends back to the sender:

   ```ts
   key.on("down", () => {
     const w = key.window;
     const ring = { x: w.x + w.width / 2, y: w.y + w.height / 2, at: ctx.clock.now() };
     channel.send(ring);
     begin(ring);
   });
   channel.on((msg) => { if (isRing(msg)) begin(msg); });
   ```

   Any Applet may send on a channel, so what is heard is checked (`isRing`) before it is used.

2. **Draw from the clock.** Every Placement draws the same ring from the same numbers: at `now` its radius is
   `0.4 px/ms × (now − at)` about `(x, y)`, and its strength `1 − (now − at) / 1300`, full at the start and nothing at
   1.3 s, when it is 520 px out, past the corner of the Key Screen farthest from any Key. A Placement that heard the message
   a few ms late draws the same ring as the one that sent it, so the ring meets itself at the boundary.

3. **Animate only while there is something to draw.** `begin` asks for frame ticks when the first ring starts; each tick
   drops rings 1.3 s old and draws the rest over black; with none left it stops the ticks and clears the Surface, so the
   hand-set look shows again. The ring has faded to nothing by then, so nothing pops out:

   ```ts
   function frame(now: number): void {
     rings = rings.filter((r) => now - r.at < LASTS_MS);
     if (rings.length === 0) {
       stopFrames?.();
       stopFrames = undefined;
       surface.clear();
       return;
     }
     // ... draw, then surface.show(...)
   }
   ```

4. **Draw only what shows.** The Surface of Keys 0 and 14 is all of the Key Screen but its first column (479x272), but only their two Key windows show. So
   Ripple loops over each Key's `inSurface` rectangle and leaves the rest black, and adds `surface.x`, `surface.y` to get
   back to Screen pixels, where the rings are.

`neighbours(key)` and `onNeighbours` cover the rest: a Placement that should hand something to whichever Placement holds
the Key beside it can ask who that is, and send it on a channel they share.

## The built-ins

- **Picture** (`picture`): 1 to 15 Keys in a block. One picture across its Surface (covering it, cropped about the centre),
  and optionally another while any of its Keys is down; an animated GIF or WebP plays at its own speed. One with more
  frames than the kit keeps at that size shows its first frame, with one `cannot play` line in the log.
- **Signal** (`signal`): any mix of Places, at least one: Keys of any shape, up to five Faders, up to three Knobs, a Dial, a Base. It runs a
  check at its start and again `every` seconds (default 30, from 1 to 86400, a day) after each run ends. While the last run
  exited 0, each of its Lights shows `colour` (default `#ffaa00`) with `effect` (default `breathing`) at the hand-set
  brightness, and its Key windows and the Dial Screen fill with the colour, pulsing softly between 35 % and 100 % every
  2 s; otherwise it shows nothing, and the hand-set look shows through. It is the unread-message indicator, and anything
  else a small program can test. **A check** is an executable file in `signals/` beside `applets/` in the configuration folder
  (`~/.config/masterhub/signals/`, or under `$XDG_CONFIG_HOME`): a shell script with a `#!` line and `chmod +x`, or any
  program. Exit 0 means on, anything else off. It runs with no arguments and no input, its output is thrown away, and one
  still running after `every` seconds, or 10 if that is less, is killed with everything it started, and counts as off.
  Signal's `check` setting names it by its file name alone (letters, digits, `.`, `_` and `-`): a path or any other name is
  refused with a line in the log, so nothing a Client sends can run a program outside that folder. A name with no executable
  file is said once in the log and looked for again at each run, so the file can be written after the Placement is made.
  Try a check by hand first (`~/.config/masterhub/signals/unread; echo $?`), since what it prints goes nowhere:

  ```sh
  #!/bin/sh
  # unread: on while the mail folder has new mail
  [ -n "$(ls -A "$HOME/Mail/INBOX/new" 2>/dev/null)" ]
  ```
- **Preset dial** (`preset-dial`): a Dial, and meant to be Pinned. The Dial Screen shows the name of the Preset last loaded
  or saved (or "No Preset"), with a dot beneath it once anything has changed since. A turn steps through the filled slots,
  wrapping round, and shows the one turned to with "press to load"; a press then loads it. Left alone for `returnAfter`
  seconds (default 3, from 0.1 to 60) after a turn, it shows the current one again. A press with nothing turned to, at rest
  or once `returnAfter` has passed, does nothing, so a Dial pressed by accident never drops what changed since the last
  load; to go back to the current Preset on purpose, turn until it shows and press. Unpinned, it is stopped by a load of any
  Preset that does not hold it, as every unpinned Placement is.
- **Drift** (`drift`): Keys in a block, a Dial, or both. The slow, soft colour gradient the MasterHub showed while idle,
  drawn in Screen pixels so separate Placements line up. A first start of the Service, with no saved state, places Drift on
  the 15 Keys and on the Dial (of the first Key module and the first Dial module, when there are several).
- **Ripple** (`ripple`): any Keys. A press sends a ring outwards from that Key across every Ripple Placement.

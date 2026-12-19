# Examples

Worked examples of the two ways to make a MasterHub do something: **Applets**, which the Service runs on the Places you
give them, and **Clients**, which are programs of any kind that talk to the Service from outside. Each is short, does
something worth having as it stands, and was written to be read and copied. Which to write when:
[Client or Applet?](clients/README.md#client-or-applet)

You need no MasterHub to try any of them: `bun run sim` in `service/` starts the Service on a simulated MasterHub, and
the Bench it serves has a **Tour** that places these Applets for you, a few at a time, and says what to try
(see [Trying it with no device](../README.md#trying-it-with-no-device)). `bun run sim --hubs 2` simulates two MasterHubs,
for trying an example on a second Module of a kind (`key2`, `fader2`).

## Applets: [`applets/`](applets/)

The Service lists these in the Bench under **Examples**, beside the built-ins, so they can be placed like any other
Applet. To change one, copy its file into your own Applets folder (`~/.config/masterhub/applets/`) and edit it there:
yours replaces the example of the same name, and every save restarts its Placements. The guide to everything an Applet
is given is [Writing an Applet](../applets/README.md); the five built-ins in [`../applets/`](../applets/) are worked
examples too.

Each file opens with what it is, the Places it takes, what it shows how to do, and what to try. "The Dial" and "the Base"
below mean one Dial and one Base, whichever you give it: an Applet works the same on a second Module of a kind, and its
Keys are always those of one Key module.

| Applet | Places | What it is | Read it to see how to |
| --- | --- | --- | --- |
| [`clock`](applets/clock.ts) | the Dial, 1 to 5 Keys in a row, or both | The time, as an analogue or digital face on the Dial Screen, or `HH:MM` across Keys | draw text and shapes with `draw.svg`; wait on a timer for the next change rather than run on frame ticks; work with whichever Places it is given |
| [`tally`](applets/tally.ts) | one Key | Counts its presses; a hold sets it back to 0 | tell a press from a hold; keep what it remembers in a file under `ctx.configDir` |
| [`level`](applets/level.ts) | 1 to 20 Faders, of one Fader module or several | Each Fader's Light shows where its Fader is, from one colour to another | follow `move` events; stay inside the Lighting budget; give a Light back with `light.clear()`; hold the Faders of two Fader modules in one Placement |
| [`mixer`](applets/mixer.ts) | 3 Knobs and a Base; optionally a Key | The Knobs mix the Base's Light by hue, saturation and brightness | count Clicks; use a Knob's press; drive Places on three Modules from one Placement |
| [`timer`](applets/timer.ts) | the Dial; optionally the Base | A countdown: turn to set, press to start and pause; the Base strobes at 0 | keep a small state machine; ask for frame ticks only while something moves; set an Effect once and let the Module run it |
| [`preset-keys`](applets/preset-keys.ts) | 1 to 6 Keys | A Key for each Preset slot: shows its name, loads it on a press | use `ctx.presets`; handle a load the Service refuses; why an Applet that loads Presets is Pinned |
| [`marquee`](applets/marquee.ts) | 1 to 15 Keys in a block | A line of text scrolling across the Keys | draw once and move pixels each frame; line up with other Placements by drawing in Screen pixels on the shared clock |
| [`meter`](applets/meter.ts) | 1 to 15 Keys in a block | A live graph of processor use, memory or load | read the system; draw only when a sample arrives; draw raw pixels on a Surface of any shape |
| [`catch`](applets/catch.ts) | 4 to 15 Keys; optionally the Dial | A reaction game: press the Key that lights before it goes out | run a game from timers; show and clear one Key at a time; keep a round's state in one place |
| [`baton`](applets/baton.ts) | 1 to 15 Keys | A dot handed from one Baton Placement to the next where their Keys meet | find the Placements beside your Keys with `neighbours`; send a channel message to one Placement; keep exactly one of something among Placements that come and go |
| [`command`](applets/command.ts) | one Key | Runs a program of yours from `commands/` and shows running, done or failed | let a Key start a program safely: named by file, never by a setting's text; under a time limit; killed on stop |
| [`beacon`](applets/beacon.ts) | 1 to 22 LEDs | An LED or more that plays a look (steady, a blink, breathing) while a check of your own passes | hold single LEDs; hand the Module a Timeline once and send nothing while it plays; give an LED back; run a check safely, as Signal does |
| [`chase`](applets/chase.ts) | 2 to 40 LEDs | A dot that runs round the LEDs it holds, with or without a fading tail | make one Timeline into a chase with a phase for each LED; stay in step across Modules with nothing written for it; run nothing in the Applet after its start |

Beacon and Chase light single LEDs (`base.14`, `knob:0.2`), which only a Module on the open firmware can do: `bun run sim`
simulates such Modules, so both can be tried there. On a real MasterHub today, whose Modules run the vendor firmware, a
Light with one of their LEDs shows the LED's colour, steady, in place of its Effect (`bun run sim --firmware vendor` shows that).

The tests that place each one on a simulated MasterHub and work its Controls are `../test/examples-set1.test.ts`,
`../test/examples-set2.test.ts` and `../test/examples-leds.test.ts`: read them for how to test an Applet of your own.

## Clients: [`clients/`](clients/)

Five small programs, each one file, in TypeScript and Python: print every Control event, set a Light, put a picture on
a Key, arrange Applets from the command line, and make a Light follow a Fader. Their [README](clients/README.md) says how
a Client connects and what it costs to write one.

Every one takes `--to`, so it can be pointed at a simulated Service: `--to ws://127.0.0.1:2517/ws`. Each says which
Module it means and looks at the `module` of every event, so none mixes up two MasterHubs: the first Module of a kind
unless told another (`--module fader2`, or a Place such as `key2:3`).

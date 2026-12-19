# Ice Cold MasterHub on Linux

Ice Cold is an open Service for the Cooler Master MasterHub, the modular desk controller made of a Base and snap-on Modules: 15 Keys
over a Screen, 5 Faders, 3 Knobs, a Dial with a round Screen, and 2 rollers that the Service only listens to. Cooler Master's own software is Windows-only. This runs
on Linux, drives every Control, Screen and Light of every MasterHub you plug in, and lets small programs of your own
decide what each part does.

**You do not need a MasterHub to try it.** A simulated one is built in.

**Experimental, and a work in progress.** Ice Cold is one person's work, run on one MasterHub only, over a protocol
Cooler Master has not documented. It may misbehave on yours, and nobody can promise it cannot harm it: read
[Is it safe for the device?](#is-it-safe-for-the-device) before you plug one in. The simulated MasterHub risks nothing.

**Your help is very much appreciated.** Contributions, feedback and testing all are:

- **Try it**, on the simulated MasterHub or on your own, and say what worked and what did not: in
  [Discussions](https://github.com/travispulley/icecold-masterhub/discussions) or in an issue.
- **Send a change**: [CONTRIBUTING.md](CONTRIBUTING.md) says how.
- **Please share it.** If you know someone with a MasterHub, or a place where its owners talk, pass this on: a star, a
  post or a link is how it finds the people it is for.

Development is on Linux first. macOS support is next on the list, and Windows support is wanted too: neither is ruled
out, and help with either is welcome.

![The Bench on a simulated MasterHub](docs/images/bench-simulated.png)

![The Bench on three simulated MasterHubs](docs/images/bench-many.png)

*Several MasterHubs on one Service: each has a section of its own in the Bench, and one Applet (Level, here) can hold
Faders on two of them.*

Ice Cold is unofficial. It is not made, endorsed or supported by Cooler Master. "MasterHub" and "Cooler Master"
belong to their owners and are used here only to say which hardware this is for.

## What is here

- **The Service** ([`service/`](service/)): one program that holds the MasterHub over Linux hidraw and offers it on a
  local WebSocket. It keeps what you set across restarts, replugs and sleep, with six Presets and undo, and hands the
  Modules back to their built-in animation when it stops. It drives every Module it finds: two of a kind on one Base,
  or several MasterHubs at once ([more below](#more-than-one-masterhub-or-two-modules-of-a-kind)).
- **The Bench**: a web page the Service serves, drawn like the MasterHub as it lies on your desk (each Module where it is
  on its Base, turned as it is), with a section for each MasterHub when there are several. Every Control shows live; click a part to set its picture or its Light; place Applets on it; take the
  **Tour**. Every LED of every Light has a dot where it sits, drawn while an Applet has set LEDs of that Light alone and showing what its Module shows; point at a Module to see the rest, click one to see what it plays, or place an Applet on it. A Key module is drawn as its Screen's 480 x 272 pixels really are: each Key a rectangle of them, the void
  between the Keys left empty. The Service sends those void pixels black, so nothing lit between the Keys bleeds into a
  Key's edge, unless you tick **Show void pixels** for that Key module. A Key's own image can be nudged a pixel at a time, and a **Pixel view** shows the Screen
  pixel for pixel ([Key pixels](service/README.md#key-pixels-the-canvas-the-void-and-the-nudge)). A **History** panel
  lists every undo step in words, with the colour before and after where one changed, and a click on a row goes
  straight to that state ([Saved state, Presets and undo](service/README.md#saved-state-presets-and-undo)).
- **Applets**: small TypeScript programs the Service runs on the parts of the MasterHub you give them: a Key, a row of
  Keys, a Fader and its Light, the Dial and its Screen, a roller. Several run at once, each on its own Places, and none can disturb
  another's. Save a file and it is running. [Writing an Applet](service/applets/README.md).
- **Clients**: any program in any language can connect to the WebSocket and read or set everything the Service drives.
  [The messages](docs/service-messages.md).
- **Every LED its own**, on the simulation: a Light's LEDs can each be given to an Applet (`base.14`, `knob:0.2`) and play
  a Timeline, a short loop of colours the Module runs by itself, in step across the Modules of a MasterHub. That needs the
  open firmware, which no device runs yet; a real MasterHub, on the vendor firmware, shows such a Light in one steady
  colour instead. The Bench draws each LED and places Applets on them, and the Tour has a Stop for it
  ([Every LED its own](service/README.md#every-led-its-own)).
- **Examples** ([`service/examples/`](service/examples/)): thirteen Applets and five Clients, each short and written to be
  copied from: a clock, a countdown timer, a colour mixer on the Knobs, Fader level Lights, a system meter, scrolling
  text, a reaction game, a Key that runs a program of yours, a dot chasing round single LEDs, and more.
- **A simulated MasterHub**, or as many as you ask for: the same stand-in the tests use, which checks everything the
  Service sends against the rules of the real hardware. With it the Bench becomes the device: press Keys, drag Faders and
  turn Knobs with the mouse.

## Try it with no device

You need [Bun](https://bun.sh). The simulation opens no device, so it should run wherever Bun does; it has only been run on Linux.

```bash
git clone <this repo> masterhub && cd masterhub/service
bun install
bun run sim
```

Open <http://127.0.0.1:2517/>. Press **Tour**: it places Applets a few at a time and tells you what to try. Switch from
**Set up** to **Operate** and the pointer works the Controls. Nothing is kept unless you ask
([the options](service/README.md#trying-it-with-no-device)).

To see more than one MasterHub, or two Modules of a kind, which is more hardware than most desks hold:

```bash
bun run sim --hubs 3                                        # three MasterHubs, each a Base and a Module of each kind but the Roller module
bun run sim --hub base,key,fader,fader --hub base,dial      # two MasterHubs, Module by Module: two Fader modules on the first
```

## Use it with a MasterHub

Linux only. Tested on one MasterHub: a Base with a Key, Fader, Knob and Dial module, at the firmware versions listed in
[the protocol notes](docs/protocol.md); a Roller module was later attached to it and listened to.

```bash
sudo cp udev/70-masterhub.rules /etc/udev/rules.d/ && sudo udevadm control --reload   # once; then replug the MasterHub
cd service && bun install
bun src/main.ts              # the Bench is at http://127.0.0.1:2516/ ; Ctrl-C hands the MasterHub back
```

To have it start when you log in, install the user unit: [Running it on the MasterHub](service/README.md#running-it-on-the-masterhub).
Never run it beside the vendor's app or another program that drives the MasterHub.

### More than one MasterHub, or two Modules of a kind

Plug them in: there is nothing to set up. The Service drives every Module it finds, and with one MasterHub of one
Module of each kind nothing here is any different from before.

- **Every Module has a name.** The first Key module the Service ever sees is `key`, the next `key2`, then `key3`; the
  same for `fader`, `knob`, `dial`, `roller` and `base`. A name belongs to that Module's serial number, so a Module keeps its name,
  its pictures and Lights, and the Applets placed on it when you replug it, move it to another pad or another Base, or
  restart the Service.
- **In the Bench** each MasterHub has a section of its own, holding the Modules on its Base as they lie, and the names
  show once there are two Modules of a kind. An Applet can be placed on Places of several Modules (`fader:0` and `fader2:0`, say),
  but its Keys are all on one Key module.
- **Swap two names** when the Module you think of as the first was not the first one seen: everything kept under `key`
  (its look, its Placements) then shows on the other Key module. **Forget** a Module you have unplugged for good, and its
  name and what was kept under it go. Both are in the Bench: select any part of the Module, and they are under
  "Module name";
  [the details](service/README.md#more-than-one-masterhub-or-two-modules-of-a-kind).

This part is **proven on the simulated MasterHub only**. One real MasterHub, with one Module of each of the five kinds
the Service drove before the Roller module, is all it has been run on; which Base a Module is on is worked out from how that one unit is wired
([the hardware notes](docs/hardware.md#more-than-one-of-a-kind-more-than-one-masterhub)). Each MasterHub needs a USB
port that can power it, and a dozen are more USB devices than one controller holds.

### Is it safe for the device?

The Modules accept commands that update firmware, write flash, or leave a Module unresponsive until it is replugged.
The Service's transport refuses to send any of them, whatever the code above it asks: there is one allow-list per kind
of Module, a never-send list, and a rule against the one read that can wedge a Key or Dial module. The simulated
MasterHub enforces the same rules against the Service in every test. The rules, and how each was learned, are in
[the protocol notes](docs/protocol.md#safety-rules). Nothing here changes a Module's firmware or anything it stores.

That said: this is one person's work on one unit, built on an undocumented protocol. Use it at your own risk: it
comes with no warranty ([LICENSE](LICENSE)).

## Make it do something

An Applet is one file. This one breathes the Base's Light while a mail folder has new mail:

```ts
import { defineApplet } from "masterhub";
import { readdir } from "node:fs/promises";

export default defineApplet({
  name: "New mail",
  description: "Breathes the Base's Light while a mail folder has new mail.",
  places: { base: true },
  settings: { colour: { type: "colour", label: "Colour", default: "#ffaa00" } },
  start(ctx) {
    const check = async () => {
      const mail = await readdir(`${process.env.HOME}/Mail/INBOX/new`).catch(() => []);
      if (mail.length > 0) ctx.base!.light.set({ colour: ctx.settings.colour, effect: "breathing" });
      else ctx.base!.light.clear();
    };
    void check();
    const timer = setInterval(check, 30_000);
    ctx.onStop(() => clearInterval(timer));
  },
});
```

Save it as `~/.config/masterhub/applets/new-mail.ts`, and it appears in the Bench to be placed. Start from an
[example](service/examples/) that is close to what you want.

A Client is even less. This prints every Key, Fader, Knob, Dial and roller event, each saying which Module it is from:

```ts
const ws = new WebSocket("ws://127.0.0.1:2516/ws");
ws.onmessage = (e) => {
  const m = JSON.parse(String(e.data));
  if (["key", "fader", "knob", "dial", "roller"].includes(m.type)) console.log(m);
};
```

## What it does not do

- **More than one MasterHub, and two Modules of a kind, are not proven on real hardware.** They are built, and tested
  on the simulated MasterHub; one real MasterHub with one Module of each of the five kinds the Service drove before the Roller
  module is what this was run on.
- **The Roller module is only heard.** Its rollers are Controls and Places, but the Service sends it nothing beyond one read of its firmware version at each
  join, not even a Light, since the Service knows of none (the vendor firmware has no Lighting; whether the board carries LEDs is not known).
  Which roller is index 0 and which way is down rest on one deliberate listen of the other roller and on a reading of the
  Module's firmware ([the protocol notes](docs/protocol.md#roller-module-0204-m0)). The Service's handling of a Roller
  module was built and tested on the simulated MasterHub. On the device the Service has joined one Roller module
  (2026-12-11) and a Client has heard one stroke of a roller through it (twelve turns of index 1, all `-1`; which
  roller was pushed was not noted). Index 0 and `+1` have not been heard through the Service on the device.
- **Where Modules sit on a Base rests on one Base and on other projects' reports.** The Service reads from USB which
  Base a Module is on and which pad, and a table of where each pad is on the Base's face gives the cells the Module
  covers and which way round it is; the Bench draws each MasterHub as it lies, with a button that turns the drawing to
  match your desk. Five pads of that table are seen on one Base and the rest are reported by other projects; the drawing
  is proven on the simulation only; a Base the table does not fit is drawn kind by kind. Nothing sent to a turned Module
  is turned: a Key module on its side shows its pictures on its side. See [the hardware notes](docs/hardware.md), which
  also cover the tilt sensor and what USB allows with several MasterHubs.
- **Which pixels show through a Key is mapped on one unit, by eye.** A Key Screen is one plain canvas of 480 x 272
  pixels and a pixel written is the pixel shown, but the keycaps are lenses over it. The table of Key windows is what
  the owner mapped on one Key module (2026-12-11): what is properly visible through each Key without an extreme angle.
  From an extreme angle a pixel or two more can be glimpsed, and another unit may differ; the Bench's ruler picture,
  Probe and Map the windows map it on a device, and what the walk records can be set as that Key module's own table
  in place of the default. See [Key pixels](service/README.md#key-pixels-the-canvas-the-void-and-the-nudge).
- **Dark when idle has been seen on one desktop only.** The MasterHubs can go dark with the computer's displays, after
  some minutes untouched, or when asked ([Dark when idle](service/README.md#dark-when-idle)); it is off until you
  turn it on in the Bench's Settings. On Travis's desktop the MasterHub went dark when the display slept and came back
  when a mouse movement woke the display; going dark after minutes untouched, or when asked, is built and tested on
  the simulated MasterHub and not yet seen on a device. A dark Screen is a black picture at the lowest brightness,
  not a backlight turned off: that is as dark as the stock firmware lets a Screen go.
- **One picture does not span two Key modules.** An Applet's Keys are all on one Key module.
- **Lights cannot be animated frame by frame.** A Module takes about ten Lighting changes a second, so Applets set an
  Effect and let the Module run it. Effects on different Modules do not stay in step.
- **Linux only, for now,** for a real device: there is no Windows or macOS transport yet. macOS is next on the list
  after Linux. Windows is wanted too, and is behind only because the author has no Windows machine to need it on: many
  MasterHub owners do, so a Windows transport is a contribution that would be especially welcome.
- **Not yet confirmed on a real device:** coming back by itself after the computer sleeps, and the user unit starting
  at boot. Both are built, and the first is tested on the simulated MasterHub.
- No bindings to other programs (audio volume, OBS, and so on) are included. Those are Applets and Clients waiting to
  be written, and the examples show how.

## Documents

| | |
| --- | --- |
| [service/README.md](service/README.md) | Running the Service: the simulation, the user unit, several MasterHubs and Module names, Key pixels (the canvas, the nudge, the Pixel view and its Probe), saved state, Presets, sleep and resume |
| [service/applets/README.md](service/applets/README.md) | Writing an Applet: everything it is given, the drawing kit, the built-ins |
| [service/examples/README.md](service/examples/README.md) | The example Applets and Clients |
| [docs/service-messages.md](docs/service-messages.md) | Every message between the Service and a Client |
| [docs/protocol.md](docs/protocol.md) | What the Service sends the MasterHub, byte for byte, the safety rules, and the proof for each |
| [docs/hardware.md](docs/hardware.md) | The Base as a USB hub, how the Service finds which Base and pad a Module is on, orientation, more than one MasterHub |
| [GLOSSARY.md](GLOSSARY.md) | The words used everywhere here: Key, Place, Placement, Preset and the rest |

`probes/` holds the small scripts that established the protocol on a real device. They talk to the hardware directly
and are not needed to use anything here.

## Developing

```bash
cd service
bun run test         # the whole suite, on the simulated MasterHub; it never touches a device
bun run typecheck
```

Every test runs the real Service over the simulated MasterHub, which fails the test if the Service sends anything the
hardware would punish. New behaviour comes with a test of that kind.

## Related work

Ice Cold has two more repos. [`icecold-masterhub-firmware`](https://github.com/travispulley/icecold-masterhub-firmware) is open firmware for the
Base and the Modules: none of it runs on hardware yet.
[`icecold-masterhub-accessories`](https://github.com/travispulley/icecold-masterhub-accessories) is accessories you make yourself: printed parts so
far, with room for boards.

This stands on what others worked out and published about the MasterHub's protocol, with thanks:
[HubDeck](https://github.com/Przemotar/hubdeck), OpenMasterHUB (`hoxton314/openmasterhub`),
[OpenMasterHub](https://github.com/OpenMasterHub/openmasterhub), OpenStreamHub (`goniszewski/OpenStreamHub`),
`cooltek-sdk-probe` (`projectzero7`), and the opendeck-masterhub plugins (`KamilKobylarek`, `sergeron`). Where their
accounts differed, the probes in this repo settled it on real hardware.

## Licence

Copyright Travis Pulley. This work is under the [Mozilla Public License 2.0](LICENSE): use it, change it and build on
it freely, and if you pass on a changed version of a file from here, share that file's changes under the same licence.

To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md).

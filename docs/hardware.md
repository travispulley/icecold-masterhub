# The hardware: what the Base is, where Modules sit, and how many you can have

What a program can and cannot learn from a MasterHub about its own shape. Words follow the [glossary](../GLOSSARY.md).
Each fact says how it is known: **seen** means read from one MasterHub (a Base with a Key, Fader, Knob and Dial module, and
lately a Roller module) on Linux for this project, or looked at on that unit; **reported** means another open project found it and it has not been checked here; **spec sheet**
means Cooler Master's own published figures; **simulation** means it is proven on the simulated MasterHub and in the tests,
and on no real device.

The short version:

- The Base is a USB 2.0 hub with a Light and a tilt sensor of its own. Every Module is a separate USB device.
- Modules never talk to each other, and the Base never talks to them. Anything that looks like the Modules working
  together is done by software on the computer.
- The Service drives every Module it finds, however many there are of a kind and however many Bases they are on, and
  knows each by a Module name bound to its serial number. **More than one of a kind and more than one MasterHub are
  proven on the simulation only; one real MasterHub is what this was tested on.**
- Where a Module sits is not reported by anything, but the USB port it appeared on says which Base it is on and which
  pad. The Service reads that, and uses it to group Modules by MasterHub. Where each pad is on the Base's face is in a
  table below, so a layout can be worked out from the ports alone: the Service tells every Client the cells each Module
  covers and its turn, and the Bench draws each MasterHub as it lies. **The table is seen for five pads of one Base and
  reported for the rest; the Bench's drawing is proven on the simulation only.**

## The Base is a tree of USB hubs

Plug in a Base and the computer sees nine 4-port USB 2.0 hubs (Prolific `067b:2586`) arranged as a tree, three levels
deep, before any Module is attached (**seen**; another project **reports** the same count). A top hub feeds four more,
and one of those feeds another four:

```
computer
└── top hub
    ├── port 1: hub
    │   ├── port 1: hub ── port 3: Key module
    │   ├── port 2: hub ── port 2: Fader module
    │   ├── port 3: hub
    │   └── port 4: hub ── port 4: the Base's own controller
    ├── port 2: hub
    ├── port 3: hub ── port 1: Dial module
    └── port 4: hub ── port 2: Knob module
```

That is one real arrangement (**seen**), drawn from `lsusb -t`. Each pad of four pogo contacts on the Base's face is one
port of one of those hubs, carrying power and USB data (the contacts being power, ground and the two data lines is an
inference from the Modules being plain USB devices). The Base's own controller, which runs its Light and its tilt sensor,
is a USB device on the tree like any Module.

So everything the Base does for a Module is what a USB hub does: power, and a path to the computer. There is no
handshake between a Module and the Base, and a Module can be written to the moment it appears (**seen**).

### What the Base adds, and what it does not

| With the Base you get | You do not get |
|---|---|
| Power and USB for every Module over one cable | Any message from one Module to another |
| A fixed port for every pad, so which Base and which pad a Module is on can be read (below) | A report of the layout from the Base itself |
| The Base's Light: one colour for the whole strip | Effects that stay in step across Modules: each Module runs its Effects on its own clock, and they drift apart |
| A tilt sensor (below) | Any shared clock, shared state or relaying |

The things in this project that span Modules (an Applet holding Places on three Modules, Placements animating together,
Presets) are all made by the Service on the computer. A Module has only a magnet, pegs and a pogo pad to connect with, so
it cannot be plugged in without a Base; but nothing the Service does depends on the Base beyond finding the Modules on it.

## Where a Module sits

Nothing tells the computer "the Dial is at the top right". But because every pad is a fixed USB port, **the port a
Module appeared on says which pad it is on**. On Linux that port path is the name of the Module's USB device in sysfs
(for example `3-4.1.1.3`, **seen**): the bus, then the port taken on each hub on the way down.

**What the Service does with it.** It reads each Module's port path when it finds the Module, and works out two things,
which every Client is told with the Module (`hub` and `pad` in [the messages](service-messages.md#module-names)):

- **Which Base the Module is on.** In the tree above the Base's own controller sits three ports below the Base's top hub,
  at `1.4.4` (**seen**, on one unit). So the Service takes a Base's port path, drops its last three numbers, and has
  that Base's top hub; a Module whose port path lies under that top hub is on that Base. With the Key module at
  `3-4.1.1.3` and the Base's controller at `3-4.1.4.4`, the top hub is `3-4` and both are on one MasterHub.
- **Which pad.** The rest of the Module's path, below the top hub: `1.1.3` for that Key module, `3.1` for the Dial module
  in the tree above. Where that pad is on the Base's face comes from the table [below](#where-each-pad-is-on-the-bases-face),
  and with the Module's kind it gives the cells the Module covers and its turn, which Clients are told too (`cells` and
  `turn`).

**That rule comes from one unit.** If another Base is wired differently (its controller at another depth, say), the
Service finds no Base for its Modules: their `hub` and `pad` are `null`, and so are their `cells` and `turn`, and a
Client that groups Modules by MasterHub has no MasterHub to put them under. With its controller at the same depth but on
another port, its Modules are found on it, and neither it nor any of them has `cells` or a `turn`. Nothing else depends
on the rule: every Module is still found, named and driven, since Modules are found by USB vendor and product id and
told apart by serial number.
The Service's reading of the port path has been tested on a made-up sysfs tree laid out as the one above, and by the
simulation, whose Modules sit on the real pads of the table below, in the two arrangements seen on the device, under
port paths of the same form (**simulation**). It has also run against the one real Base, on three USB ports of the
computer and with its Modules in two arrangements: every Module was put under that Base each time (**seen**).

### Where each pad is on the Base's face

Photographed from above with no Module on it, the Base's face shows 27 pads of four pogo contacts: one for each port of
the tree that is not the Base's controller (**seen**). It also shows twelve pegs, at the centres of every other cell like
the dark squares of a chessboard, one 14-contact connector (two rows of seven) whose purpose is not known, and in one
corner a mark with the words VERTICAL and HORIZONTAL. Against a ruler lying beside it the face is about 187 mm by
123 mm, so a cell is about 31 mm (to within 3%: the ruler lay on the table, lower than the face).

The face is a grid 4 cells by 6, and each Module states its footprint in its USB product name (**seen**): `Base, 4x6`,
`15xKey w/ IPS, 4x3`, `5xFader, 4x2`, `3xKnob, 2x2`, `1xDial w/ IPS, 2x2`, `2xRoller, 4x1`. Every pad lies inside one
cell, about a sixth of a cell in from the middle of that cell's top, bottom or right edge. None lies by a left edge
(**seen**).

To read the table, hold the Base so that VERTICAL reads the right way up, which puts the mark at the bottom right.
Columns count 0 to 3 from the left, rows 0 to 5 from the top. An entry is the pad's column, its row, and the edge of the
cell it lies by. Port `1.4.4` is the Base's controller.

| Hub | Port 1 | Port 2 | Port 3 | Port 4 |
|---|---|---|---|---|
| `1.1` | 1, 2, right | 3, 1, right | 3, 1, bottom | 3, 2, top |
| `1.2` | 3, 5, right | 3, 5, bottom | 1, 5, bottom | 1, 4, right |
| `1.3` | 2, 0, top | 2, 0, right | 3, 0, top | 3, 0, right |
| `1.4` | 0, 0, top | 1, 0, top | 1, 0, right | the controller |
| `2` | 2, 2, top | 2, 2, right | 3, 2, right | 3, 2, bottom |
| `3` | 1, 3, bottom | 1, 2, top | 0, 2, top | 1, 1, bottom |
| `4` | 3, 4, bottom | 3, 3, bottom | 3, 3, right | 3, 4, right |

**From a pad to the cells a Module covers.** A Module's contacts are under one of its cells, so a pad fixes both where a
Module of a given kind lies and which way it is turned. With the Module the right way up in the frame above, the
contacts of a Key, Dial or Fader module are under its bottom right cell, by that cell's bottom edge. So a pad by a
right edge holds one of those turned a quarter turn, and a pad by a top edge holds it upside down. A Roller module, 4
cells by 1, has its contacts under an end cell, by that cell's end edge: right way up it lies across with its contacts
under its right end cell, by that cell's right edge. So a pad by a right edge holds it across (turn `0`, its right end
on the pad's cell), a pad by a bottom edge holds it standing with its contact end at the bottom (turn `90`), and a pad
by a top edge standing with its contact end at the top (turn `270`). Pad `1.4.3` (column 1, row 0, right) is **seen**:
there it lies across row 0 and hangs two cells over the Base's left edge. The other 26 follow from the rule and are not
seen. For example a Dial module on pad `1.1.3` (column 3, row 1, bottom)
covers columns 2 and 3 of rows 0 and 1, and a Key module on pad `3.1` (column 1, row 3, bottom) covers rows 1 to 3 of
columns -2 to 1: it hangs two cells over the Base's left edge. A Module may hang over an edge (**seen**: a Key and a
Roller module, two cells each). The arrangement the device lies in now is the only one found, by its owner, that holds a
Module of every kind at once (Base, Key, Fader, Knob, Dial and Roller module): it hangs the Key module and the Roller module
over the Base's left edge. That no other holds all six is not proven: it is only that none has been found.

**How this is known.**

- Where the pads are: **seen**, in the photograph.
- Which port serves which pad: five are **seen**. With a Dial, Fader, Roller, Knob and Key module on pads `1.1.3`,
  `1.2.2`, `1.4.3`, `2.1` and `3.1`, the layout worked out from the ports with this table was the layout on the desk.
  The other 22 are **reported**, from two tables: [HubDeck](https://github.com/Przemotar/hubdeck)'s, which says where
  each kind of Module lies on each port, and [OpenMasterHub](https://github.com/OpenMasterHub/openmasterhub)'s, captured
  on hardware one Module at a time. A third project, OpenMasterHUB (`hoxton314/openmasterhub`), has published one too.
- Two checks on the reported part. Every one of HubDeck's 130 entries lands on a pad that is really there, and only with
  its grid turned half a turn from the frame above (the other way round, 16 ports of 26 do). And each hub's four ports
  come out as neighbours on the face, which nothing in the tables assumes.
- HubDeck's table has no port `3.4`, and for some kinds it puts port `1.2.1` where port `3.1` is. Both are placed
  here from OpenMasterHub's captures.
- The Knob module's contacts are under a corner cell as the Dial module's are (**reported**); which way up it then
  stands has not been checked here.

**What the Service and the Bench do with it.** The Service holds this table (`service/src/lie.ts`, whose test reads the
table on this page, so the two cannot drift) and tells every Client, for each Module on a Base the table fits (its
controller at `1.4.4`), the cells it covers and its turn ([`cells` and `turn`](service-messages.md#module-names)); on any
other Base neither the Base nor a Module on it has cells, whatever their pads. The Bench draws each MasterHub as it
lies: each Module over its cells, its Controls where they are on the device and a Screen's picture turned as the device
shows it, hanging over the Base's edge where it does. A button turns the whole drawing a quarter turn, for a Base that
lies another way round on the desk; the browser keeps it, and nothing in the Service changes. When the table does not
plainly fit a MasterHub (its Base has no cells, a Module on it is on a pad the table does not hold, or two of its
Modules would overlap), the Bench draws that MasterHub kind by kind, as it always did.

How each part is known: where the pads are is **seen**; which port serves which pad is **seen** for five pads and
**reported** for the other 22 (above); the cells and turns the Service reports are tested against the arrangement on the
desk (**seen**, through those five pads); the Bench's drawing is **simulation**, on simulated MasterHubs laid out in the
two arrangements seen, until it is held against the desk.

**What is still not done.** Nothing sent to a turned Module is turned. A Module has no sensor of its own, and its Screen
does not turn its picture: software that knows the rotation must rotate what it sends, and the Service sends pictures as
it always has, so a Key module that lies on its side shows them on its side (the Bench draws it so). Deciding what a
turned Key module should mean for an Applet that draws across Keys has not been started. The Knob module's turn follows the rule
of the others and has not been checked on the device. The table rests on one unit and on other projects' reports, and no
other Base has been measured; a Base wired differently would need a table of its own, and the Bench draws any MasterHub
the table does not fit kind by kind.

## Which way up: the Base's tilt sensor

The Base has an accelerometer. It tells the computer one bit, "horizontal" or "vertical", in a short input report about
twice a second, and the same bit can be asked for (**seen**: the report arrives every 0.52 s). It is how the vendor's
app turns its layout when the Base is stood on its other edge.

It is not dependable. Other projects **report** that on some units it stays at one value, and that on a Base lying flat
it flips with small tilts. The Service drops the report and never asks. The sensor can be recalibrated by a command that
writes the Base's flash and has no known way back; that command is on the [never-send list](protocol.md#safety-rules) and
nothing here sends it.

## The ports on the Base's edge

Four USB-C sockets, two on each of two edges, so the cable can leave from whichever edge suits the way the Base is
standing (**spec sheet** for the count, reviews for the rest). On each edge one is a plain USB-C port for the computer and one is marked DisplayPort.
OpenMasterHUB **reports** that the marked ports carry no USB data and no video, and that the second plain port is
another way to the computer, not a port for more devices. Do not join two computers, or two Bases, through them.

## More than one of a kind, more than one MasterHub

**Two Modules of one kind** on one Base is something the hardware allows (reviewers say so), and HubDeck **reports**
driving two Key modules, telling them apart by serial number. **Two MasterHubs on one computer** are, to USB, only more
devices.

**What the Service does** (**simulation**: one real MasterHub, with one Module of each of the five kinds the Service drove before the Roller module, is all it has been run on):

- **It drives every Module it finds**, whichever Base each is on. None is left out for being a second one.
- **Each has a Module name.** The first Module of a kind the Service ever sees is named by its kind (`key`, `fader`,
  `base`); the next of that kind is `key2`, then `key3`. So with one MasterHub of one Module of each kind, the names are
  the six kinds (`base`, `key`, `fader`, `knob`, `dial`, `roller`), and a second MasterHub brings `base2`, `key2` and so on.
- **A name is bound to a serial number.** Each Module reports one over USB (on Linux, `HID_UNIQ` in the Module's
  `uevent` file in sysfs), and the Service binds a name to a serial the first time it sees it: the lowest free name of
  that kind. The bindings are kept on disk (`modules.json`, in [the state directory](service-messages.md#what-the-service-holds-and-when)),
  so a Module keeps its name, and with it its hand-set look and its Placements, across a replug, a restart, and a move
  to another pad or another Base. A Module that reports no serial is bound by the port it is on instead. Seen on
  another port, it keeps its name while it is the only Module of its kind bound that way and not attached; with two
  such Modules of a kind the Service cannot tell them apart, and the one on a new port is named afresh.
- **A name is never taken by another Module**, attached or not, until a person says so: two names of one kind can be
  swapped, and a Module that is unplugged can be forgotten ([how](../service/README.md#more-than-one-masterhub-or-two-modules-of-a-kind)).
- **Two attached Modules that report the same serial** cannot be told apart: the second is ignored, with the log line
  `ignored <kind> serial=<serial>: <name> is attached and reports the same serial`, and is never sent anything. Whether
  two real Modules of one kind always report different serials has not been seen here.
- **Any other Cooler Master product the Service has no kind for** is not driven: it is logged once as
  `ignored unknown product <id> serial=<serial>` and never opened. The Roller module is not one of those: it has a kind,
  and the Service hears it and never writes to it.
- A Place is named by its Module (`key2:3`, `fader2:0`, `dial2`), and one Applet may hold Places on several Modules, but
  its Keys are all on one Key module: a picture does not span two Key Screens. Effects on two Modules are not in step.

On the simulation, twelve MasterHubs (sixty Modules) start as quickly as one: the last Module had joined after 0.65 s
against 0.64 s, the `hello` a Client is sent grew from 9 kB to 28 kB, and the Service's memory from 116 MB to 120 MB.
That measures the Service with simulated Modules behind it; it says nothing of sixty real USB devices.

**What USB itself allows.** None of this has been tried here with more than one MasterHub:

- *Depth.* A device may sit behind at most five hubs. A Module on a Base is already behind three, so a Base can go
  behind at most two more hubs, and a dock or a monitor may already hold more than one inside.
- *Count.* One USB controller addresses at most 127 devices, and many stop sooner. A Base uses nine addresses for its
  hubs and one for itself before any Module, so a full MasterHub is about fifteen. Three is no trouble. Twelve would be
  around 180 devices: more than one controller can hold, so they would have to be spread over several.
- *Power.* The spec sheet's ratings add up to about 1.45 A for a Base with a Key, Fader, Knob and Dial module (400,
  300, 300, 200 and 250 mA). That is more than a plain USB 2.0 port gives, so each MasterHub wants a port that can
  supply it (a USB-C port, or a powered hub, which costs one level of depth).

## Where these facts came from

- Read from one MasterHub on Linux: the hub tree, the port of each Module and of the Base's controller, the product
  names, the tilt report's timing. Photographs of that Base with rulers: the pads, the pegs and the size of its face.
- The simulated MasterHub and the tests: everything said of a second Module of a kind, of a second MasterHub, of how
  the Service reads a port path, and of how the Bench draws a MasterHub as it lies.
- Cooler Master's spec sheet and setup guide: sockets and current ratings. Published reviews: that a kind of Module can be
  duplicated, and how the sockets are laid out.
- Other open projects, with thanks: [HubDeck](https://github.com/Przemotar/hubdeck) (pad table, rotation, two Key
  modules), [OpenMasterHub](https://github.com/OpenMasterHub/openmasterhub) (ports captured on hardware), OpenMasterHUB
  (`hoxton314/openmasterhub`: the nine hubs, the DisplayPort-marked ports) and
  OpenStreamHub (`goniszewski/OpenStreamHub`: the tilt sensor's behaviour).

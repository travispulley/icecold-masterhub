# MasterHub protocol: the Base and the five attached Modules

Status: **proven on one MasterHub** 2026-12-08 and 09, firmware Base 02.00.04.00, Key module 02.00.01.00, Fader and Knob modules 01.00.05.00, Dial module 01.00.04.00; Roller module listened to 2026-12-10 and 11, firmware 01.00.03.01, read from the device by one GET `2e` on 2026-12-11.

What the Service sends to and reads from the MasterHub, byte for byte. Every row rests on a probe script in `probes/` run against Travis's unit (the Roller module's rest on listening and on a reading of its firmware, as its section says); the [proof index](#proof-index) says which, and how the result was judged. Sources behind the probes: the Vendor app research and the public protocol notes. Words follow `GLOSSARY.md`.

Bytes are hex. **input** is input report 1 (device to host), **output** is output report 2 (host to device, a plain `write`), **SET** and **GET** are feature reports (an `ioctl`).

## Safety rules

The Service's transport enforces these, so nothing above it can break them. The probe scripts follow the same rules (`probes/mh.py`).

1. **Allow list, per Module family.** Every report is built for one named Module family and checked against that family's short allow list ([below](#what-the-service-sends)). The same byte means different things in different families and report types: `03 34` sets the Key Screen's brightness, `02 34` starts a Key module firmware update; `02 49` reads Dial config but puts a Base, Fader or Knob module into its firmware loader.
2. **Never send** anything on the never-send list, whatever its arguments. The allow list already excludes all of it; the list is kept so a reviewer can check.
3. **Lockup rule.** Never issue a GET to the Key or Dial module unless the last mode SET this process sent it was software mode. A GET in hardware mode wedges the Module until replug. So never read anything before entering software mode or after handing back, and never assume a mode left by another program.
4. **No 0 brightness.** Screen brightness and Lighting brightness are 1 to 100. Brightness 0 is reported to wedge the Key and Dial modules. A dark Screen is a black image; a dark Light is the `off` effect.
5. **Save byte always 0.** Lighting commands carry a save byte that writes flash. The Service sends 0, so nothing persists across a replug.
6. **Only JPEGs the Service made.** No Client's bytes reach a Module: a bad JPEG is reported to stall the Key module.
7. **Lighting rate.** At most 10 Lighting reports a second per Module, newest wins. The Fader module is reported to drop off USB near 50 a second; 10 a second is the rate seen to be fine.
8. **One owner.** Nothing else may drive the MasterHub while the Service runs: not a probe, not OpenMasterHUB's `masterhubd`, not HubDeck (it detaches the kernel driver and takes the Modules away from hidraw).

### Never-send list

| Family | Report | Why |
| --- | --- | --- |
| M0 (Base, Fader, Knob) | output `02 2a` | firmware transfer |
| | output `02 2b` | serial number write |
| | output `02 2f` | orientation calibration, writes flash, no known way back |
| | output `02 31`, `02 32`, `02 33` | save or reload config |
| | output `02 49`, `02 4a` | reboot into the firmware loader |
| | any SET | the M0 firmware has no SET handler |
| | any Lighting command with save byte not 0 | writes flash |
| Key (M4315) | output `02 34` | firmware update |
| | output `02 38`; avoid `02 39`, `02 3a` | saves a picture to flash (the boot animation) |
| | SET `03 35`, `03 39`, `03 3c`, `03 3d`, `03 3e` | serial, firmware recovery, save factory data, factory reset, animation recovery |
| Dial (M131E) | output `02 44` | firmware update |
| | output `02 47`; avoid `02 48`, `02 49` | saves a picture to flash |
| | SET `03 45`, `03 48`, `03 4b`, `03 4c`, `03 4d` | serial, firmware recovery, save factory data, factory reset, animation recovery |
| Key, Dial | any GET in hardware mode | lockup rule |
| Key, Dial | SET brightness 0 | wedges the Module |
| Roller (M0) | anything but GET `2e` | it has no Lighting, and nothing else sent to it has been proven on the device; GET `2e`, its firmware version, was read from it ([below](#roller-module-0204-m0)) |

## Finding the Modules

Each Module is its own USB HID device with one vendor interface, all under vendor id `2516`:

| Module | Product id | Family | USB product string |
| --- | --- | --- | --- |
| Base | `01f6` | M0 | COOLER MASTER Base, 4x6 |
| Key module | `01fe` | M4315 | COOLER MASTER 15xKey w/ IPS, 4x3 |
| Fader module | `0200` | M0 | COOLER MASTER 5xFader, 4x2 |
| Knob module | `0202` | M0 | COOLER MASTER 3xKnob, 2x2 |
| Roller module | `0204` | M0 | COOLER MASTER 2xRoller, 4x1 |
| Dial module | `0206` | M131E | COOLER MASTER 1xDial w/ IPS, 2x2 |

- Find each Module's hidraw node through `/sys/class/hidraw/*/device/uevent` (`HID_ID=<bus>:<vendor>:<product>`). Never by node number: the numbers change across replugs and after another program lets go.
- The same file gives the Module's serial number (`HID_UNIQ=<serial>`), which is what tells two Modules of one product apart. The Service drives every Module it finds, however many there are of a product, and binds a Module name to each serial ([hardware.md](hardware.md#more-than-one-of-a-kind-more-than-one-masterhub)). That is proven on the simulated MasterHub only: one Module of each kind was at hand.
- The udev rule `udev/70-masterhub.rules` (installed at `/etc/udev/rules.d/`) tags every hidraw node and USB device of vendor `2516` with `uaccess`, so the logged-in user reads and writes all six without root.
- The Roller module is product `0204` (M0 family) in the Vendor app's tables. One has since been attached, listened to, and asked its firmware version ([below](#roller-module-0204-m0)). The Service opens it, reads its firmware version (GET `2e`) at each join, listens, and sends it nothing else. A product id it has no kind for is logged once and never opened.
- No handshake: a Module can be written as soon as its node opens. Where it sits on the Base is not reported (the Vendor app works it out from the USB hub path). The Service reads that path too, for which Base a Module is on and which pad, and no further ([hardware.md](hardware.md#where-a-module-sits)).

## Framing common to all six

| Report | Size | Layout |
| --- | --- | --- |
| input 1 | 64 bytes | `01 <tag> <len LE16> <payload: len bytes>`; payload is `<event> <count> <values...>` for Controls. Trim to the declared length. |
| output 2 | 64 bytes on the Base, Fader and Knob modules; 320 on the Key and Dial modules | `02 <cmd> <args...>`, zero padded. A plain `write` of the whole report. |
| SET 3 | 32-byte buffer | `03 <cmd> <args...>`, zero padded, through `ioctl(fd, HIDIOCSFEATURE(32))` = `0xC0204806`. Key and Dial modules only. |
| GET | 32-byte buffer | report id in byte 0 on the way in, through `ioctl(fd, HIDIOCGFEATURE(32))` = `0xC0204807`; reply `<id> <len> <payload...>`. |

A SET takes effect on its own: no GET `0x03` read-back is needed on Linux hidraw. Both ioctls return 32 on success.

## Base (`01f6`, M0)

| Item | Bytes | Notes |
| --- | --- | --- |
| Init | none | Readable and writable at any time. |
| input | `01 2b 01 00 <state>` | The tilt sensor, not a Control. On 2026-12-09 it came every 0.52 s with state `00`; on 2026-12-08 the Base was silent for seven minutes. The Service reads it and drops it. |
| Lighting | target `00`, index `00` | One Light (the edge strip, many LEDs, one address). Commands under [Lighting](#lighting). |
| GET `2e` | `2e 0f <4 bytes> <11-char version>` | Firmware version. |
| GET `32` | `32 01 <level>` | Lighting brightness. |
| GET `34` | `34 01 <effect>` | The *saved* effect (`09` rainbow), not the one showing. |

## Key module (`01fe`, M4315)

| Item | Bytes | Notes |
| --- | --- | --- |
| Software mode | SET `03 3a 01` | The Key Screen goes black and waits for images; Key reports start. Wait 600 ms before the first image or GET. |
| Hand back | SET `03 3a 00` | Hardware mode: the built-in animation returns, Key reports stop. Read nothing afterwards. |
| input | `01 34 11 00 02 0f s0 .. s14` | A full snapshot on every press and every release; `sN` is `01` while Key N is down. Only in software mode. |
| Key image | output `02 36`, Key 0-14 | 72x72 JPEG, upright, not mirrored. Covers only its Key slot. |
| Whole-panel image | output `02 35`, index 0 | 480x272 JPEG across the whole Key Screen. Wipes every Key image. |
| Screen brightness | SET `03 34 <1-100>` | Read back with GET `3c` → `3c 01 <level>`. |
| Fill one Key | SET `03 37 <key> R G B` | Solid colour, no JPEG. Whether it covers the slot or the whole Key window was not checked. |
| Fill the Key Screen | SET `03 36 R G B` | Solid colour over all 15 Keys, filled Keys included. |
| GET `3b` | `3b 0b 14 03 05 0f e0 01 10 01 01 48 48` | Geometry: 3 rows, 5 columns, 15 Keys, 480x272 Screen, 72x72 Key image. Software mode only. |

**Key numbering.** Key 0 is top-left; numbers run left to right, then down the rows: 0-4, 5-9, 10-14. Images, fills and input reports all use it.

**Key windows and Key slots** in the 480x272 picture:

| | Columns (x) | Rows (y) | Size |
| --- | --- | --- | --- |
| Key window (what is properly visible through a Key) | 1 to 80, 101 to 180, 200 to 279, 300 to 379, 399 to 479 | 0 to 74, 97 to 174, 196 to 271 | 80 or 81 wide; 75, 78, 76 high |
| Outer bound (what can be glimpsed through a Key at all) | 0 to 81, 99 to 182, 199 to 280, 299 to 380, 398 to 479 | 0 to 76, 96 to 175, 196 to 271 | 82 or 84 wide; 77, 80, 76 high |
| Key slot (where a Key image lands) | 5, 104, 203, 303, 402 | 1, 101, 199 | 72x72 |

The keycaps are thick lenses: what shows through a Key moves with the viewing angle and the side edges fringe red and blue, so the windows cannot be pinned to the pixel. The slot table is the Module's own: the vendor firmware holds exactly these numbers and copies a Key image there (the open-firmware session's reading, 2026-12-11), so it is a fact, not a camera estimate. It agrees with HubDeck's camera measurement, and on this unit a black Key image over a green whole-panel image left a thin green border on all four sides, as the table predicts. The slot is not centred in the window: it sits 3 to 4 px from the window's left edge and 1 to 4 px from its top, with 4 to 6 px to spare on its right and 1 to 2 below.

Both rows of window numbers are the owner's own readings of 2026-12-11 on this unit, made by stepping a white line one pixel wide across the Key Screen (the Bench's Probe), first to last, both ends in; the columns are the same for all three rows of Keys and the rows the same for all five columns. The **Key windows** are his second run, with the Bench's Map the windows: for each column and each row of Keys, the first and the last line he counts as properly visible through the Keys without an extreme angle, fringes included. In his words it is not what shows looking straight on, but "what I consider properly visible space without having to be extreme", and "even the very fringes of what I defined as visible space here aren't exactly visible, but are important". The **outer bound** is his first run, marking every line he could see at all, barely and from extreme angles included: what can be glimpsed, a pixel or two beyond a window's edge. Lit pixels were seen under the frame's edge from extreme angles, so the Screen is taken to be one continuous panel, covered between the Keys. Before either run the rough reading was about 79x75 from x = 0, 100, 200, 300, 400 and y = 0, 99, 198, with edges soft by a few pixels. Another unit may differ by a pixel or two.

The Service takes each Key window as one plain rectangle of the picture, from its first to its last properly visible column and row, kept in one table (the default, `KEY_WINDOWS` in `service/src/places.ts`; a Key module can be given a table of its own with a `windows` message, see [service-messages.md](service-messages.md)); every pixel in none of the 15 is a void pixel: columns 0, 81 to 100, 181 to 199, 280 to 299 and 380 to 398, rows 75 to 96 and 175 to 195, 38,731 of the 130,560. The void pixels between a window and the outer bound can still be glimpsed from an extreme angle. The Service no longer extends a Key image beyond its slot: a Key picture lies on its slot, pixel for pixel, with black round it in its window. It sends every void pixel black, since a lit one bleeds into the edge of the window beside it, unless a person has set that Key module's void to be shown ([Service messages](service-messages.md), `screen`).

**Layers do not exist on the device.** A Key image changes only its own Key slot and leaves the rest of the picture; a whole-panel image written later wipes every Key image. The Service therefore composes the whole Key Screen itself and sends one whole-panel image (see [Service messages](service-messages.md)).

## Fader module (`0200`, M0)

| Item | Bytes | Notes |
| --- | --- | --- |
| Init | none | Reports straight away. |
| input | `01 2a 07 00 02 05 v0 .. v4` | All five positions in every report, sent while any Fader moves (up to about 120 a second). 0 is the bottom, 100 the top; all five reach both ends. A resting Fader can wobble by 1. |
| Fader numbering | | Fader 0 is the leftmost, 4 the rightmost. |
| Lighting | target `01`, index 0-4 or `ff` (all) | One Light per Fader track, 0-4 left to right. |
| GET `33` | `33 05 v0 .. v4` | The five positions on demand. Read `00 00 00 00 00` on 2026-12-09, which matches the last captured positions (all at the bottom); a reading off zero is not yet confirmed. The Service uses it for the starting positions. |
| GET `2e`, `32`, `34` | | Firmware, Lighting brightness (one byte per Light), saved effect (one per Light). |

A Fader is not motorised: the Service can only read it.

## Knob module (`0202`, M0)

| Item | Bytes | Notes |
| --- | --- | --- |
| Init | none | Reports straight away. Comes up in the power-on rainbow at full brightness; the Service sends its own Lighting at once (`off` 0.3 s after the node appeared darkened it immediately). |
| Turn | `01 2a 05 00 00 03 d0 d1 d2` | One report per Click: `01` clockwise, `00` counter-clockwise, `ff` not turned. |
| Press | `01 2a 05 00 03 03 p0 p1 p2` | Snapshot: `01` down, `00` up; one report on press, one on release. |
| Knob numbering | | Knob 0 bottom-left, 1 bottom-right, 2 top-centre, in the turn and press reports and in Lighting alike. |
| Lighting | target `02`, index 0-2 or `ff` (all) | One Light per Knob ring (about 6 LEDs, set as one). |

## Roller module (`0204`, M0)

The Module's vendor firmware was read on 2026-12-11 (a static reading: nothing sent). It is the Knob module's firmware with
Lighting and presses taken out. The Module was also listened to, on 2026-12-10 and 11: the node was opened for reading and
nothing was written to it. One GET `2e` was then sent to it by a probe, on 2026-12-11, with the Service stopped, and
nothing else has ever been sent. The Service sends that same GET at each join of a Roller module, and nothing else
(decided 2026-12-11, once the probe had answered). The Service's handling of a Roller module was built and tested on
the simulated MasterHub. On the device the Service has joined one Roller module (2026-12-11, on pad `1.4.3`, where
`hello` places it as the rule gives), and a Client has heard a stroke of a roller through it (2026-12-11: twelve
`roller` messages in half a second, all index 1 and `-1`). Both rollers were heard both ways on the device by listening
to the Module itself (2026-12-10: 43 reports, each roller with `00` and with `01`).

| Item | Bytes | Notes |
| --- | --- | --- |
| Reports | | The HID report descriptor (160 bytes, read from the kernel's copy, nothing sent) is the Knob module's without feature reports `32` and `34`: it keeps output report 2 and input report 1 of 64 bytes with the id. |
| Init | none | By the firmware reading, it sends nothing until the host's HID Set Idle request. Linux sends it, which by that reading is why reports were heard with nothing written. |
| Turn | `01 2a 04 00 01 02 d0 d1` | One byte per roller: `00` or `01` for a step one way or the other, `ff` not moved. Each roller is a two-pin encoder, and the firmware reports once per half cycle of it, so one report is one step of a roller; it can carry a step of both rollers (the firmware reading; in the reports heard, one roller moved per report). 143 reports were heard in about six seconds of short strokes on 2026-12-11, 11 to 24 a stroke, 12 to 80 ms apart: the steps are fine, not one per detent. Laid beside the Knob module's turn report (`01 2a 05 00 00 03 d0 d1 d2`), the third byte is the count of bytes after the fourth, and the sixth is the count of controls. |
| Fast spin | | The vendor firmware ignores an edge that comes less than 3 ms after the last, restarts the 3 ms on each, and loses a step while the last report is uncollected: a fast spin reports few steps or none. |
| Press | none | The rollers do not press (the owner's finding, on the device). |
| Lighting | none | The firmware has no LED driver and no Lighting target code: it drops `2c`, `2d`, `2e`, `2f` and `30` unread, like any command it does not know. Whether its board carries LEDs is not known. |
| GETs | not sent | `2e` was read from the device once, by a probe, on 2026-12-11: `2e 0f 28 35 3e 25` and then `01.00.03.01`, the Knob module's shape (`2e 0f <4 bytes> <11-char version>`). `2d`, `2f`, `30`, `31` and `36` answer as the Knob module's do, by the firmware reading; none of those has been sent to the device, so none is proven. The Service sends none, `2e` included. |
| Never send | | Output `2a`, `2b`, `31`, `49` and `4a` write flash (`2a`, `49` and `4a` also restart into the loader), as on the other M0 Modules. `32` and `33` only read, and are not needed. |
| Numbering and direction, seen | | Seen on Travis's unit on 2026-12-11, by listening while he pushed one roller one way: with the Module right way up (lying across, its contact end on the right), index 1 is the left roller, the one at the end away from the contacts, and its top pushed up (away from a person sitting at the Module's bottom edge) is `00`, so `clicks` `-1`. |
| Numbering and direction, follows | | It follows, from the firmware reading and from there being two rollers, that index 0 is the right roller, at the contact end, and that `+1` is down (the top pushed toward that person) on both; the Vendor app reads the bytes the same way: the first byte as the right wheel, the second as the left, and `01` as down. Both rollers were heard both ways on the device on 2026-12-10 (43 reports: `ff 00` 10 times, `ff 01` 10, `00 ff` 13, `01 ff` 10), with no note of which roller or which way each was. |
| Not yet known | | How far a roller moves for one report, and whether its board has LEDs. |

## Dial module (`0206`, M131E)

| Item | Bytes | Notes |
| --- | --- | --- |
| Software mode | SET `03 49 01` | The Dial Screen goes black and waits for images; Dial reports start. Wait 600 ms before the first image or GET. |
| Hand back | SET `03 49 00` | Hardware mode, built-in animation. Read nothing afterwards. |
| Turn | `01 44 03 00 03 01 d` | One report per Click: `00` clockwise, `01` counter-clockwise (the opposite of the Knob module's bytes). About 36 Clicks a turn (OpenMasterHUB's count; not counted here). |
| Press | `01 44 03 00 04 01 p` | `01` down, `00` up. No repeat and no hold event. The Dial Screen is not touch-sensitive. |
| Dial image | output `02 45`, index 0 | 240x240 JPEG, upright, not mirrored, shown inside the round Screen. |
| Screen brightness | SET `03 44 <1-100>` | Read back with GET `4c` → `4c 01 <level>`. |
| Fill | SET `03 46 R G B` | Solid colour, no JPEG. |
| GET `4b` | `4b 0b 14 00 00 00 f0 00 f0 00 01 f0 f0` | Geometry: 240x240. Software mode only. |
| GET `48` | `48 0f <4 bytes> <11-char version>` | Firmware version. Software mode only. Version 01.00.03.00 shows images as a garbled band; 01.00.04.00 (Travis's) is fine. |

## Images

Both Screens take a JPEG sent in chunks:

```
02 <cmd> <chunk LE16> <len LE16> <index> <last> <data: len bytes, at most 312>   zero padded to 320 bytes
```

`chunk` counts from 0 for each image; `last` is 1 on the final chunk and 0 before it; `index` is the Key (0-14) for `02 36` and 0 otherwise. A 480x272 picture takes about 87 reports.

**The JPEG shape the Modules were proven on** (Pillow, quality 85, `optimize` and `progressive` off): exactly the Screen's size (72x72, 480x272, 240x240); baseline; markers `SOI APP0(JFIF 1.01) DQT DQT SOF0 DHT DHT DHT DHT SOS`, the four Huffman tables the standard ones; no EXIF or other APP segment. Optimised Huffman tables are reported to black out the Key Screen, and a wrong size or undecodable JPEG to stall the Key module. In Bun, `sharp` (libvips) with `optimiseCoding` and `progressive` off makes this shape once the 18-byte JFIF APP0 segment Pillow writes is spliced in after SOI (`probes/bun-jpeg.ts`; libvips leaves APP0 out). The Vendor app's DLL also accepts 24-bit BMP; nobody has tried it on hardware and the Service does not use it.

**How fast** (`probes/framerate.py`, frames as fast as writes go, 5 s each):

| Screen | Light frames | Heavy frames |
| --- | --- | --- |
| Key Screen, whole-panel image | 113 fps (6.5 KB, 8.9 ms a write) | 41 fps (46.5 KB, 24.6 ms) |
| Dial Screen | 73 fps (4.6 KB, 13.7 ms) | 60 fps (21.7 KB, 16.7 ms) |
| Both at once | 74 + 72 fps (light) | |

At 30 fps on both Screens together every write takes 3-5 ms and neither Screen pushes back. A write returns long before the device has drawn, so write time does not measure frames shown. Every Screen tears: the device draws a new frame into the picture it is showing, so a moving edge tears at any rate. How many distinct frames a Screen shows each second is not measured (it needs a camera; HubDeck filmed about 24 a second on the Key Screen with 39 KB frames) and the Service does not depend on it.

## Lighting

Output reports to the Base, Fader and Knob modules, 64 bytes, zero padded:

| Command | Bytes |
| --- | --- |
| Effect | `02 2c <target> <index> <effect 0-9> <save 00>` |
| Colour | `02 2d <target> <index> R G B <save 00>` |
| Brightness | `02 2e <target> <index> <1-100>` |

Target `00` Base (index `00`), `01` Fader module (index 0-4, `ff` all five), `02` Knob module (index 0-2, `ff` all three). Colour is known to show in static, breathing, strobe and spring; cycling, random and rainbow run their own colours.

| # | Effect | Looks |
| --- | --- | --- |
| 0 | off | dark |
| 1 | static | steady colour |
| 2 | breathing | the colour fades smoothly in and out |
| 3 | strobe | the colour hard on and off |
| 4 | spring | very fast blinking, faster than strobe |
| 5 | cycling | colours jump from one to the next |
| 6 | random | colours jump at random |
| 7 | wave | the colour changes smoothly |
| 8 | water | a pattern runs along the LEDs, every second or third lit in turn |
| 9 | rainbow | smooth colour change; the power-on effect |

- **Each Module runs its effects on its own clock.** The same effect on two Modules stays in step only as well as the commands went out together.
- **Effect speed** `02 30 <0-100>` (one per Module, no target) is harmless but changed nothing visible on this firmware. The Service does not send it.
- **No per-LED control on the vendor firmware.** A Light has several LEDs (a Knob's ring 3, a Fader's track 8, a Base's edge 22, by the open-firmware project's reading of the firmware and, for the Base, an opened one; an earlier count by eye here said about 6 and about 5) and no report of the vendor firmware sets one of them. The open firmware's reports do: see "What the Service sends".
- Nothing is saved: after a replug every M0 Module is back in the rainbow at full brightness.

## What the Service sends

The Service's allow list, a subset of what is proven. Anything else is refused at the transport.

| Family | Output | SET | GET |
| --- | --- | --- | --- |
| M0 (Base, Fader, Knob) | `2c`, `2d`, `2e` (save byte 0) | none | `2e` firmware, `33` Fader positions |
| Roller module (M0) | none | none | `2e` firmware |
| Key (M4315) | `35`, `36` | `3a` mode, `34` brightness 1-100 | `3b` geometry (software mode only) |
| Dial (M131E) | `45` | `49` mode, `44` brightness 1-100 | `4b` geometry, `48` firmware (software mode only) |

On a Module joining: M0 Modules, but not the Roller module (it is sent only its firmware GET), get their held Lighting at once; the Key and Dial modules get software mode, a 600 ms wait, a geometry GET (a Module whose geometry differs is left alone with a log line), their held brightness and their held picture. The Service never sends the fills or effect speed, though both are proven.

### To a Module on the open firmware only: every LED its own

None of what follows is the vendor firmware's, none of it is proven on a device, and no device runs it yet: it is the open firmware's contract, built and refereed on the simulated MasterHub.

| Family | Output | Sent |
| --- | --- | --- |
| M0 with Lighting (Base, Fader, Knob) on the open firmware | `82` bus time (ask, set) | at each join, before anything else of these; an ask after each batch; an ask of one Module of each MasterHub every 10 s |
| | `83` a Timeline into one of 16 slots (staged) | when what an LED plays changes |
| | `84` a source for a run of LEDs: a slot, a start and a phase each, or back to their Light (staged) | likewise |
| | `85` commit: at a bus time, now, or forget what is staged | once for each batch of `83` and `84`; `now` at the stop |
| | `80` streamed colours | **not sent yet**, to any Module |

- **Never to a Module that has not said it is open firmware.** The open firmware is told apart by its version: a Base, Fader module or Knob module whose answer to GET `2e` begins with `9`. The Service's guard (`service/src/transport/guard.ts`) holds this for each attachment by itself: it reads the version in the GET's reply as the Transport returns it, takes nobody's word for it, forgets it when the node is opened again, and refuses `82` to `85` until it has seen such a reply. The vendor firmware ignores these command bytes, by the firmware project's reading; that is not relied on. `80` is refused to every Module at this stage. A Roller, Key or Dial module is sent none of them.
- **The bytes are the firmware repository's**, in its `docs/per-led.md` ("Every LED its own: the contract"), with the arithmetic by which an LED's colour is worked out at a bus time and the test vectors for it. They are not copied here: the Service's builders (`service/src/protocol/reports.ts`), its guard and the simulated Module (`service/src/simulated/open-unit.ts`, which parses the bytes itself) each follow that page, and the Service's evaluator reproduces every one of its vectors (`service/test/vectors/timelines.json`, a copy).
- **Pacing.** The vendor firmware's limit (one Lighting report per 110 ms, ten a second to a Module) binds `2c`, `2d` and `2e`, on either firmware, as before. The reports `82` to `85` are not Lighting reports in that sense and are not counted in it: the contract says a unit takes one output report every 3 ms, so the Service sends them to one Module at least 3 ms apart (`ledReportMs`), beside the Lighting lane and not through it. That 3 ms holds for every output report to a unit on the open firmware, so to such a Module the Service keeps it between any two reports, a Lighting report and one of these as well: the two lanes write one report at a time between them. To a Module on the vendor firmware Lighting goes exactly as it did. The simulated Module on the open firmware referees it: two output reports closer than that are a violation. A batch is committed at one bus time, at least 50 ms ahead (`ledLeadMs`), and further when a Module needs many reports: for each, what a report has cost that Module lately (the 3 ms and the time its write took, which the Service measures as it writes: a write is not free on a device), and 30 ms more (`ledMarginMs`). While a Module of a MasterHub has a batch on its way or a commit waiting, no batch is built for any Module of that MasterHub: what is due when it is through goes to all of them together, with one commit, so a change over several Modules lands at one instant whenever it comes. The next batch for a Module is not built until the Module has itself said that the commit was carried out: the Service waits until, by its own reckoning, that bus time has passed by one drawn frame (20 ms), then asks (`82` ask), and reads the answer's commit-waiting flag and count of commits; while the commit still waits it asks again a little later. So no LED ever shows half of two batches, however the Module's clock and the computer's differ.
- **Bus time** is the clock the Modules of one MasterHub share: milliseconds whose low 11 bits are the USB frame number. At each join the first Module of a MasterHub is asked its bus time; it, and every later one, is set to the Service's estimate, and its answer is the check. A later one is checked against a bus time asked afresh of a Module of that MasterHub that is running, never against one reckoned from the computer's clock: the two clocks do not run at one rate (tens of parts in a million apart is usual), and one more than 50 ms off after it was set is taken to be on another USB clock and kept by itself. To keep its reckoning right the Service asks one Module of each MasterHub its bus time every 10 s (`ledAskMs`), each Module in turn, and takes the answer for the MasterHub's bus time now, less half the answer's round trip; an answer heard more than 20 ms after its question went out is not used. The bus time taken to be the shared clock's 0 is fixed when the MasterHub's first Module joins and never moved, so a start is the same number on every Module, every time it is sent. An answer that says bus time is not set (the contract: after a bus reset, or a second without a start-of-frame) has that Module set again and sent everything. A Module that joins before the Service knows which Base it is on is kept by itself, on its own bus time, until the Base is known; then it is set again with that Base's Modules, compared with a bus time asked afresh of one of them, and sent everything again. A Module that does not answer within 500 ms is sent no more of these reports until it joins again. A Module's answer arrives as an input report (`01 82 …`), which the Service takes for itself: it is no Control's.
- **A Module on the vendor firmware is sent nothing new.** Where an LED of one of its Lights is set alone, that Light is sent `2c` static and `2d` one colour, as any Light is, at the Lighting pace.

## Proof index

Which probe proves each part, and how it was judged. "By eye" means Travis watched the device and confirmed it; "read-back" and "bytes" need no eyes. Run any probe from the repo root with the Service stopped (`uv run probes/<name>.py ...`; `bun probes/<name>.ts`; `bun install --cwd probes` once for `bun-jpeg.ts`). The 2026-12-09 column is a re-run without eyes on the device: exit status, read-backs and write timings only.

| Part | Probe | Judged by | Ticket | Re-run 2026-12-09 |
| --- | --- | --- | --- | --- |
| Finding the Modules by product id | every probe (`mh.find_nodes`) | bytes | Give Travis's user access | all five found, renumbered since 12-08 |
| Software mode and hand-back, Key and Dial | `listen.py --software-mode`, `calibrate.py init` / `handback` | by eye (Screens black, animation back), bytes (input starts) | Map what each Control sends | ok |
| Every Control's input report | `listen.py --software-mode` (captures in `captures/`) | Travis operated every Control | Map what each Control sends | Base tilt report seen; no Control operated |
| Key images, numbering, orientation | `testpattern.py` | by eye | Prove Screens and Lighting | 15 images written in 31 ms |
| Whole-panel image | `panel.py` | by eye | Prove Screens and Lighting | 87 reports in 12 ms |
| Dial image, orientation | `testpattern.py` | by eye | Prove Screens and Lighting | written in 5 ms |
| Screen brightness | `panel.py --brightness 40` | read-back (GET `3c` / `4c`) and by eye | Prove Screens and Lighting | read back 40 on both |
| Geometry and Dial firmware GETs in software mode | `panel.py` | bytes | Prove Screens and Lighting | same bytes; Dial 01.00.04.00 |
| Lighting effect, colour, brightness per Light; Knob and Fader numbering | `lighting.py`, `testpattern.py` | by eye; brightness by read-back (GET `32`) | Prove Screens and Lighting | not re-run (colour cannot be read back) |
| All ten effects; effect speed does nothing; separate clocks | `effects.py`, `lighting.py speed` | by eye | Calibrate the Key windows | not re-run |
| Key windows, Key slots, Key image versus whole-panel image | `calibrate.py windows` / `key` | by eye | Calibrate the Key windows | not re-run |
| Solid fills, SET without read-back | `calibrate.py fill` | by eye | Calibrate the Key windows | not re-run |
| Frame rates, no push-back at 30 fps on both Screens | `framerate.py` | write timings; smoothness and tearing by eye | Calibrate the Key windows | 30 fps both, writes 3.5 ms mean, 7.6 ms max |
| Fader positions on demand | GET `33` (one-off read, recorded in the spec ticket) | bytes, against the last capture | Assemble the final spec | all zero, matching |
| Bun: feature SET and GET through `ioctl`; non-blocking `poll` and `read` on five nodes; input bytes arriving | `bun-hidraw.ts` | bytes, against Python | Prove hidraw feature reports from Bun | ok; Base reports read through ffi `read` |
| Bun: output report reaches the Module | `bun-output.ts` | read-back (GET `32` on the Base) | Assemble the final spec | set 11 and 10, read back 11 and 10 |
| Bun: JPEGs in the proven shape | `bun-jpeg.ts` (no device) | bytes, against Pillow's structure | Assemble the final spec | three sizes ok; 6 ms a whole-panel frame |
| Existing projects drive every Module at this firmware | OpenMasterHUB, HubDeck examples | by eye, Travis at the device | Do HubDeck or OpenMasterHUB run here | not re-run |
| A Fader position away from zero read by GET `33` | the Service (`service/`), joining after a restart | bytes: Fader 3 left at 52 by hand, read back 52 | Service acceptance (plan Task 11) | first run 2026-12-09 |
| The Service drives every Module: every Control in, Key and Dial images and both brightnesses, colour, brightness and all ten effects on a Light of each lit Module, Dial and Knob module replugged, hand-back on stop and after `kill -9` | the Service, through two WebSocket Clients | Travis operated every Control; echoes, fitted JPEG shape, raw Dial reports against Service events (read-only tap), journal (no `refused` line) | Service acceptance (plan Task 11) | first run 2026-12-09 |
| A JPEG from `sharp` shown on a Screen | the Service: its idle picture on both Screens (every picture the Service sends is made by `sharp`) | by eye: Travis saw the slowly shifting gradient on both Screens, Knob Lights dark | Service acceptance (plan Task 11) | confirmed 2026-12-09 |

`mh.py` is the shared library (node finding, report builders, allow lists); it proves nothing alone. `bun-hidraw.ts` and `bun-output.ts` carry the `bun:ffi` details the Service's transport needs: request numbers, the `u64` request argument, `errno` through `__errno_location`, `read` returning a BigInt.

## Not proven, and not relied on

- Distinct frames a Screen shows per second: that needs a camera, and Travis will not set one up (2026-12-09). The Service's design does not depend on it.
- The Key windows to the pixel on this unit. The Key slots are the firmware's own table (above); what shows through each keycap is one person's reading by eye on one unit, made with the Bench's Probe ([Key pixels](../service/README.md#key-pixels-the-canvas-the-void-and-the-nudge)), and it moves with the eye. A window a few pixels out moves where a Key picture is cropped and where black is filled round it, a Surface's rectangle and what the Bench draws as a Key; it does not move where any picture lies.
- Whether a Key fill covers its slot or the whole Key window. The Service sends no fills.
- Per-LED control inside a Light: no report of the vendor firmware is known. The open firmware's (`80`, `82` to `85`) are a contract no device runs yet: everything the Service does with them is proven on the simulated MasterHub only, and the order of the LEDs along each Module (which is first on the data line, which way a Base's run) is assumed (`service/src/leds/layout.ts`).
- 24-bit BMP images.
- The Base's tilt report's meaning; the Base's orientation GET `35`.
- The Base's two DisplayPort-marked ports and its second main port: OpenMasterHUB's authors found the former speak only USB PD and the latter is an alternative PC connection. They offer nothing to the Service and were not tested here. Never connect two PCs or two Bases through the main ports.
- The Roller module's GETs other than `2e`: none has been sent to it ([above](#roller-module-0204-m0)). Its index 0, and the down direction, were heard only in an earlier, unlabelled listen, not in a deliberate one.

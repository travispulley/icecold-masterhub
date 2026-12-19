// The Tour: a walk through the Applets in the Bench. At each Stop it arranges some Applets on the MasterHub and says what to
// try and what it shows. Pure, so it is tested without a browser: the Stops as plain data, what to remove and place to go from
// the Arrangement in force to a Stop's, the Arrangement it takes away at the start and puts back at the end, and the runner
// that does it all through the ordinary `place` and `placement` writes, awaiting each answer. It is only a Client: it never
// touches the hand-set look or a Preset slot. Every write it makes says `history: false`: what the Tour arranges is no undo
// step, so the History list holds only what the person did, during the Tour as before it.
import type { AppletInfo } from "../src/applets/definitions";
import type { SettingValue } from "../src/arrangement";
import type { Kind, PlacementEcho, PlacementInfo, PlacementWrite, PlaceWrite, ServerMessage } from "../src/messages";
import { byPlace, fits, isLed, parsePlace, type PlaceName } from "../src/places";
import { movedByPin } from "./arrange";
import { appletName, type Mirror } from "./mirror";
import { placesText } from "./words";

// ---------- the Stops ----------

/** One Placement a Stop makes. */
export interface TourPlacement { applet: string; places: PlaceName[]; settings?: Record<string, SettingValue>; pinned?: boolean }

/** Text that reads differently on a simulated MasterHub, worked with the pointer in Operate, and on a real one, worked by hand. */
export type Line = string | { device: string; simulated: string };

/** What one Applet of a Stop shows, and the file to read. */
export interface Shows { applet: string; file: string; line: string }

export interface Stop {
  title: string;
  text: Line;
  placements: TourPlacement[];
  /** Small files to write, each with what it is for, shown after the text. */
  code?: { caption: string; text: string }[];
  tryThis: Line[];
  shows: Shows[];
  /** The Stop is about Presets: it shows which slots are empty, and which were saved during the Tour. */
  presets?: true;
}

export const lineFor = (line: Line, simulated: boolean): string => (typeof line === "string" ? line : simulated ? line.simulated : line.device);

const keys = (...n: number[]): PlaceName[] => n.map((i) => `key:${i}` as PlaceName);
const span = (from: number, to: number): PlaceName[] => keys(...Array.from({ length: to - from + 1 }, (_, i) => from + i));
const BUILTIN = (id: string) => `service/applets/${id}.ts`;
const EXAMPLE = (id: string) => `service/examples/applets/${id}.ts`;
/** The LEDs `from` to `to` of one Light, in that order, up or down: `ledsOf("fader:1", 7, 0)` runs down Fader 1's track. */
const ledsOf = (light: PlaceName, from: number, to: number): PlaceName[] =>
  Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => `${light}.${from + Math.sign(to - from) * i}` as PlaceName);

/** Command and Signal, which "Programs of your own" places and the two Stops after it leave where they are. */
const PROGRAMS: TourPlacement[] = [
  { applet: "command", places: keys(7), settings: { command: "flag", label: "Flag" } },
  { applet: "signal", places: ["base"], settings: { check: "flag", every: 2 } },
];

export const STOPS: Stop[] = [
  {
    title: "What an Applet is",
    text: "An Applet is a small program the Service runs on the Places you give it: Keys, Faders, Knobs, the Dial or the Base's Light. One Applet on its Places, with its own settings, is a Placement, and where it shows nothing you see the hand-set look: the pictures, Lights and Screen brightness set by hand in the Bench. Here Drift holds Keys 0 to 4 and the Dial, and Ripple the other ten Keys.",
    placements: [
      { applet: "drift", places: [...span(0, 4), "dial"] },
      { applet: "ripple", places: span(5, 14) },
    ],
    tryThis: [
      "Watch Keys 0 to 4 and the Dial: Drift's colours move slowly across both, as one picture.",
      { device: "Press any of Keys 5 to 14: a ring spreads out from it. Until one passes, Ripple shows nothing there.", simulated: "Click any of Keys 5 to 14: a ring spreads out from it. Until one passes, Ripple shows nothing there." },
      "The label at the foot of each Key on this page names the Applet that holds it.",
    ],
    shows: [
      { applet: "drift", file: BUILTIN("drift"), line: "Works out each Screen pixel's colour from its position and the shared clock, so separate Drift Placements line up as one picture." },
      { applet: "ripple", file: BUILTIN("ripple"), line: "Draws only while a ring is passing, then clears its Keys and the hand-set look comes back. `service/applets/README.md` walks through it." },
    ],
  },
  {
    title: "Controls and Lights",
    text: "Each Control is heard by the Applet that holds it, and each Fader, each Knob and the Base has a Light an Applet can set. Level holds the five Faders, Mixer the three Knobs, the Base and Key 10, and Tally Key 14. A Light an Applet sets shows over the hand-set one, which comes back when the Applet lets it go.",
    placements: [
      { applet: "level", places: ["fader:0", "fader:1", "fader:2", "fader:3", "fader:4"] },
      { applet: "mixer", places: ["knob:0", "knob:1", "knob:2", "base", "key:10"] },
      { applet: "tally", places: keys(14) },
    ],
    tryThis: [
      { device: "Slide a Fader slowly towards 100 (its number on this page), then fast, then all the way back to 0: its Light runs from blue to red, and at 0 the hand-set Light comes back.", simulated: "Drag a Fader slowly towards 100, then fast, then all the way back to 0: its Light runs from blue to red, and at 0 the hand-set Light comes back." },
      { device: "Turn the Knobs, numbered on this page as they lie: Knob 0 sets the Base's hue, Knob 1 its saturation and Knob 2 its brightness. Press a Knob to put its part back.", simulated: "Turn the Knobs with the wheel: Knob 0 sets the Base's hue, Knob 1 its saturation and Knob 2 its brightness. Click a Knob to put its part back." },
      "Hold Key 10 down to read the colour as `#rrggbb`.",
      { device: "Press Key 14 a few times, then hold it for a second to set it back to 0.", simulated: "Click Key 14 a few times, then hold it down for a second to set it back to 0." },
    ],
    shows: [
      { applet: "level", file: EXAMPLE("level"), line: "Follows each Fader's moves, and sets a Light only when its colour really changes, so a fast slide never floods the Module." },
      { applet: "mixer", file: EXAMPLE("mixer"), line: "One Placement on Places of three Modules: a turn changes one of three numbers, and every Light and the Key are worked out again from them." },
      { applet: "tally", file: EXAMPLE("tally"), line: "Tells a press from a hold with a timer, and keeps its count in a file of its own, so a restart does not lose it." },
    ],
  },
  {
    title: "Telling the time",
    text: "Clock is placed twice here, once on the Dial and once on Keys 0 to 4. An Applet can have any number of Placements, each with settings of its own. A Clock draws only when the time it shows changes, so between times it costs nothing.",
    placements: [
      { applet: "clock", places: ["dial"] },
      { applet: "clock", places: span(0, 4) },
    ],
    tryThis: [
      "Watch the Dial's second hand move once a second. The Keys change once a minute.",
      { device: "Click the Dial on this page to open its Placement, and choose the digital face: that Placement starts again with its new settings, and the Clock on the Keys is left alone.", simulated: "Switch to Set up and click the Dial to open its Placement, then choose the digital face: that Placement starts again with its new settings, and the Clock on the Keys is left alone. Switch back to Operate after." },
    ],
    shows: [
      { applet: "clock", file: EXAMPLE("clock"), line: "Draws with `draw.svg` on a timer set for the next second or minute, never on every frame, and sends each Key a picture only when its own figure changes." },
    ],
  },
  {
    title: "A timer",
    text: "Timer now holds the Dial and the Base's Light, and the Clock on the Keys keeps going. Here each Click of the Dial adds five seconds: that is one of Timer's settings, and a minute unless you change it.",
    placements: [
      { applet: "clock", places: span(0, 4) },
      { applet: "timer", places: ["dial", "base"], settings: { minutes: 0, click: 5 } },
    ],
    tryThis: [
      { device: "Turn the Dial three Clicks clockwise, to 0:15, and press it to start. Press it again to pause, and again to go on.", simulated: "Turn the Dial three Clicks clockwise (the wheel turned down, or the arrow keys), to 0:15, and click it to start. Click it again to pause, and again to go on." },
      { device: "At 0:00 the Dial pulses and the Base's Light strobes until you press the Dial.", simulated: "At 0:00 the Dial pulses and the Base's Light strobes until you click the Dial." },
      "Turn the Dial while it is paused to set it again.",
    ],
    shows: [
      { applet: "clock", file: EXAMPLE("clock"), line: "Each Placement runs on its own: the Clock on the Keys takes no notice of the Dial changing hands." },
      { applet: "timer", file: EXAMPLE("timer"), line: "A small state machine (set, running, paused, ringing) that animates only while something moves, and gives the Base's Light an Effect once rather than changing it many times a second." },
    ],
  },
  {
    title: "Text and graphs",
    text: "Two Marquees share Keys 0 to 4, one on Keys 0 and 1 and one on Keys 2 to 4, with the same text. Meter draws a graph across Keys 10 to 14. An Applet can draw across all its Keys as one picture, its Surface, and the gaps between Keys are part of it.",
    placements: [
      { applet: "marquee", places: span(0, 1), settings: { text: "Two Marquees, one line" } },
      { applet: "marquee", places: span(2, 4), settings: { text: "Two Marquees, one line" } },
      { applet: "meter", places: span(10, 14), settings: { show: "processor use" } },
    ],
    tryThis: [
      "Read Keys 0 to 4: the text crosses from one Marquee to the other without a jump.",
      "Give this computer something to do and watch the graph climb. The figure in the corner is the newest sample.",
      { device: "Click Key 0 on this page and change the Marquee's Text: now the two halves show different lines.", simulated: "Switch to Set up, click Key 0 and change the Marquee's Text: now the two halves show different lines." },
    ],
    shows: [
      { applet: "marquee", file: EXAMPLE("marquee"), line: "Draws the text once, then each frame only moves pixels. Where the text stands depends only on the Screen pixel and the shared clock, so Marquees side by side read as one line." },
      { applet: "meter", file: EXAMPLE("meter"), line: "Samples on a timer and draws only when a sample arrives, reading this computer through Node's `os` module." },
    ],
  },
  {
    title: "A game",
    text: "Catch is a reaction game on all fifteen Keys, with the score on the Dial. A whole game fits in one Applet: a few timers, a random choice, and one Key changed at a time.",
    placements: [{ applet: "catch", places: [...span(0, 14), "dial"] }],
    tryThis: [
      { device: "Press any Key to start, then press each Key that lights before it goes out. Each one stays lit a little less long.", simulated: "Click any Key to start, then click each Key that lights before it goes out. Each one stays lit a little less long." },
      { device: "A miss, or a press on a Key that is not lit, ends the round: every Key shows the score, and the one that ended it is red. Press any Key to play again.", simulated: "A miss, or a click on a Key that is not lit, ends the round: every Key shows the score, and the one that ended it is red. Click any Key to play again." },
    ],
    shows: [
      { applet: "catch", file: EXAMPLE("catch"), line: "Keeps a round's whole state in one object and one timer, so however a round ends (a miss, a wrong Key, the Key module pulled out) it starts again cleanly." },
    ],
  },
  {
    title: "Placements working together",
    text: "Three Batons pass one dot between them where their Keys meet: Keys 0 and 1, Keys 2 and 3, and Keys 7 and 8 next to those. Ripple is placed twice on the Keys left over. Placements can work together like this although each holds only its own Keys.",
    placements: [
      { applet: "baton", places: span(0, 1) },
      { applet: "baton", places: span(2, 3) },
      { applet: "baton", places: span(7, 8) },
      { applet: "ripple", places: keys(5, 6, 10, 11) },
      { applet: "ripple", places: keys(4, 9, 12, 13, 14) },
    ],
    tryThis: [
      "Follow the dot. A faint bar marks each edge it can cross to another Baton, and from Keys 2 and 3 it can turn the corner to Keys 7 and 8.",
      { device: "Click a Key of one Baton on this page and Remove its Placement: the dot carries on in the other two, and if it was in the one you removed it starts again within a second or so.", simulated: "Switch to Set up, click a Key of one Baton and Remove its Placement: the dot carries on in the other two, and if it was in the one you removed it starts again within a second or so." },
      { device: "Press one of Keys 10 to 14: the ring crosses from one Ripple into the other.", simulated: "Click one of Keys 10 to 14: the ring crosses from one Ripple into the other." },
    ],
    shows: [
      { applet: "baton", file: EXAMPLE("baton"), line: "Asks `neighbours(key)` who holds the next Key and sends the dot on a channel to that one Placement. Exactly one dot is kept among Placements that come and go, with none of them in charge." },
      { applet: "ripple", file: BUILTIN("ripple"), line: "The Placement whose Key was pressed says where and when on a channel, and every Ripple draws the same ring from the shared clock." },
    ],
  },
  {
    title: "Presets",
    text: "A Preset is a saved copy of the hand-set look and the Arrangement, in one of the six slots at the top of this page. Preset keys (Keys 10 to 14, a Key for each slot) and Preset dial load them. Both are Pinned: a Pinned Placement stays through every Preset load, so a load never stops the Key or the Dial that asked for it. The Tour itself saves and clears no Preset.",
    placements: [
      { applet: "preset-keys", places: span(10, 14), pinned: true },
      { applet: "preset-dial", places: ["dial"], pinned: true },
      { applet: "marquee", places: span(0, 9), settings: { text: "Save me as a Preset" } },
    ],
    tryThis: [
      "Save what you see as a Preset: press Save on an empty slot at the top of the page, type a name and press Enter.",
      { device: "Change the Arrangement: click Key 0 on this page to open the Marquee, and change its Text.", simulated: "Change the Arrangement: switch to Set up, click Key 0 to open the Marquee, and change its Text." },
      "Save that in another empty slot.",
      { device: "Switch between the two with their Keys, among Keys 10 to 14, or turn the Dial to one and press it.", simulated: "Switch to Operate, and switch between the two by clicking their Keys, among Keys 10 to 14, or turn the Dial to one and click it." },
      "Load only the Presets you saved here: one saved before the Tour brings back its own Arrangement in the middle of it.",
    ],
    shows: [
      { applet: "preset-keys", file: EXAMPLE("preset-keys"), line: "Reads the Presets with `ctx.presets` and loads one on a press, catching a load the Service refuses (an empty slot) rather than crashing." },
      { applet: "preset-dial", file: BUILTIN("preset-dial"), line: "Turning only chooses and a press loads; a press with nothing chosen does nothing, so a Dial pressed by accident never drops what you changed." },
      { applet: "marquee", file: EXAMPLE("marquee"), line: "Its settings are saved in each Preset with the rest of the Arrangement, so each Preset brings back its own text." },
    ],
    presets: true,
  },
  {
    title: "Programs of your own",
    text: {
      device: "Command runs a program of yours when its Key is pressed; Signal runs one every few seconds and lights the Base while it succeeds. Each is given the name of a file in `commands/` or `signals/` in your configuration folder, `~/.config/masterhub`. A setting names a file and never holds a command: any program on this computer can fill in a setting, so only a file you put in your own folder can be run.",
      simulated: "Command runs a program of yours when its Key is pressed; Signal runs one every few seconds and lights the Base while it succeeds. Each is given the name of a file in `commands/` or `signals/` in the configuration folder: here, `config/` in the state folder `bun run sim` printed. A setting names a file and never holds a command: any program on this computer can fill in a setting, so only a file you put in your own folder can be run.",
    },
    placements: PROGRAMS,
    code: [
      { caption: "`commands/flag` puts a flag up, or takes it down:", text: "#!/bin/sh\nf=/tmp/masterhub-flag\nrm $f || touch $f" },
      { caption: "`signals/flag` is on while the flag is up:", text: "#!/bin/sh\nf=/tmp/masterhub-flag\ntest -e $f" },
    ],
    tryThis: [
      { device: "Press Key 7 before the files are there: it shows a red cross, and the Messages log below says why.", simulated: "Click Key 7 before the files are there: it shows a red cross, and the Messages log below says why." },
      "Make the two files in the configuration folder (`mkdir -p commands signals` first), then `chmod +x commands/flag signals/flag`.",
      { device: "Press Key 7: it shows the program running, then a green ring, and within two seconds the Base's Light breathes amber. Press it again to take the flag down.", simulated: "Click Key 7: it shows the program running, then a green ring, and within two seconds the Base's Light breathes amber. Click it again to take the flag down." },
    ],
    shows: [
      { applet: "command", file: EXAMPLE("command"), line: "Runs the program under a time limit, in a process group of its own that it kills when it stops, and shows running, done or failed on one Key." },
      { applet: "signal", file: BUILTIN("signal"), line: "Runs its check at the start and then every so often (every 2 seconds here). While the last run exited 0, its Lights take its colour." },
    ],
  },
  {
    title: "Every LED its own",
    text: "A Light is made of LEDs, and each LED is a Place of its own: three round a Knob, eight along a Fader, twenty-two round the Base. Chase holds the three LEDs of Knob 0, and sixteen along Faders 0 and 1; Beacon holds one LED of the Base, on the Base's Light that Signal holds. An Applet gives an LED a Timeline, a short loop of colours, once: the Module plays it by itself, in step with every other Module, and the computer sends nothing while it runs. A MasterHub as it is sold lights whole Lights: there, a Light with an LED set alone shows one steady colour instead.",
    placements: [
      ...PROGRAMS,
      { applet: "chase", places: ledsOf("knob:0", 0, 2), settings: { lap: 1.5 } },
      { applet: "chase", places: [...ledsOf("fader:0", 0, 7), ...ledsOf("fader:1", 7, 0)], settings: { lap: 3, colour: "#00ff80" } }, // up Fader 0's track and down Fader 1's
      { applet: "beacon", places: ["base.0"], settings: { check: "flag", every: 2, colour: "#ff0000", look: "blink" } },
    ],
    tryThis: [
      "Watch the dot go round Knob 0 and up and down the two Faders on this page. Chase sent each LED one Timeline and its own place in the loop, and has done nothing since.",
      {
        device: "Press Key 7 to put the flag up (the files are from the last Stop): the Base breathes amber for Signal, except one LED, which blinks red for Beacon. The smaller claim wins, and Signal keeps the rest.",
        simulated: "Click Key 7 to put the flag up (the files are from the last Stop): the Base breathes amber for Signal, except one LED, which blinks red for Beacon. The smaller claim wins, and Signal keeps the rest.",
      },
      {
        device: "Click an LED on this page: the inspector says what it plays and who set it. Choose Chase in the Applets list and click LEDs to place another.",
        simulated: "Switch to Set up and click an LED on this page: the inspector says what it plays and who set it. Choose Chase in the Applets list and click LEDs to place another.",
      },
      "Where this page says a Module lights whole Lights, the Knob's ring and the Faders show one steady colour, and the Base goes red while the flag is up.",
    ],
    shows: [
      { applet: "chase", file: EXAMPLE("chase"), line: "One Timeline for all its LEDs and a phase for each, so nothing runs in the Applet after it starts." },
      { applet: "beacon", file: EXAMPLE("beacon"), line: "Runs a check as Signal does, and plays a look on its LEDs while the check passes; `service/applets/README.md`, \"LEDs\", has the rest." },
    ],
  },
  {
    title: "Where next",
    text: "That is the Tour. Every Applet you have seen is one file you can read, copy and change, and Command and Signal stay on Key 7 and the Base until you end it. Ending the Tour puts back what you had before it.",
    placements: PROGRAMS,
    tryThis: [
      { device: "Copy an example into your own Applets folder, `~/.config/masterhub/applets/`, and change it. Your copy replaces the example, and each save restarts its Placements.", simulated: "Copy an example into a folder of your own and start `bun run sim --own <that folder>`. Your copy replaces the example, and each save restarts its Placements." },
      "Read `service/applets/README.md`: how an Applet is written, and everything `ctx` gives it.",
      "Look in `service/examples/clients/` for programs that drive the MasterHub from outside, as this page does.",
    ],
    shows: [],
  },
];

// ---------- what a Stop needs ----------

/** A Placement the Tour can compare and put back: what a person chose, without its id or state. */
export interface Saved { applet: string; places: PlaceName[]; settings: Record<string, SettingValue>; pinned: boolean }

const sortedPlaces = (places: PlaceName[]) => JSON.stringify([...places].sort(byPlace));
const sortedSettings = (s: Record<string, SettingValue>) => JSON.stringify(Object.keys(s).sort().map((k) => [k, s[k]]));

/** Whether a Placement in force is `want`: the same Applet on the same Places, with the same settings, Pinned or not alike. */
export function same(p: Saved | PlacementInfo, want: TourPlacement | Saved): boolean {
  return p.applet === want.applet && sortedPlaces(p.places) === sortedPlaces(want.places) && sortedSettings(p.settings) === sortedSettings(want.settings ?? {})
    && p.pinned === (want.pinned ?? false);
}

/** The Placements in force as the Tour puts them back: the Pinned first, each part in the Mirror's order. */
export function remember(placements: PlacementInfo[]): Saved[] {
  const saved = placements.map(({ applet, places, settings, pinned }) => ({ applet, places: [...places], settings: structuredClone(settings), pinned }));
  return [...saved.filter((p) => p.pinned), ...saved.filter((p) => !p.pinned)];
}

/** Ids to remove, the unpinned first, so a Pin removed never lets a blocked Placement run for a moment. */
function unpinnedFirst(ps: PlacementInfo[]): string[] {
  return [...ps.filter((p) => !p.pinned), ...ps.filter((p) => p.pinned)].map((p) => p.placement);
}

/** Why the Applet listed now cannot take `tp`, as a line for the panel; undefined when it can. An empty list is not known yet: the Service then waits for its own. */
export function unfit(applets: AppletInfo[], tp: TourPlacement): string | undefined {
  if (applets.length === 0) return undefined;
  const info = applets.find((a) => a.applet === tp.applet);
  if (!info) return `The Applet ${tp.applet} is not listed, so this Stop goes on without it.`;
  const why = fits(info.places, tp.places);
  return why === undefined ? undefined : `${info.name} does not fit this Stop's Places (${why}), so this Stop goes on without it.`;
}

/** What going to `stop` takes from the Arrangement in force: the Tour's own Placements to remove, those to keep as they are, what to place, and what cannot be placed. */
export interface Plan { remove: string[]; keep: string[]; place: TourPlacement[]; missing: string[] }

/**
 * The way from the Arrangement in force to `stop`'s. `made` is every Placement the Tour placed in this Tour: any of them still
 * in force goes (an undo or a Preset load may have brought back one from an earlier Stop), unless it is one of the Stop's
 * Placements just as the Stop makes it and running, which stays. A Placement of the person's is never touched. An id that has
 * gone is simply not in force.
 */
export function plan(stop: Stop, m: Pick<Mirror, "placements" | "applets">, made: string[]): Plan {
  const ours = m.placements.filter((p) => made.includes(p.placement));
  const keep: PlacementInfo[] = [];
  const place: TourPlacement[] = [];
  const missing: string[] = [];
  for (const tp of stop.placements) {
    const kept = ours.find((p) => !keep.includes(p) && p.state === "running" && same(p, tp));
    if (kept) { keep.push(kept); continue; }
    const why = unfit(m.applets, tp);
    if (why) missing.push(why);
    else place.push(tp);
  }
  return { remove: unpinnedFirst(ours.filter((p) => !keep.includes(p))), keep: keep.map((p) => p.placement), place, missing };
}

const MODULE_NAMES: Record<Kind, string> = { base: "Base", key: "Key module", fader: "Fader module", knob: "Knob module", dial: "Dial module", roller: "Roller module" };

/** The Modules `stop` uses that are not attached, in Place order. */
export function absent(stop: Stop, m: Pick<Mirror, "modules">): Kind[] {
  if (!m.modules) return [];
  const kinds = new Set(stop.placements.flatMap((tp) => tp.places.map((p) => parsePlace(p)!).map((p) => (isLed(p) ? p.of : p.kind)))); // an LED counts as its Module's kind
  return (["key", "fader", "knob", "dial", "base"] as Kind[]).filter((k) => kinds.has(k) && !m.modules![k].present);
}

/** The panel's one line for Modules a Stop uses that are not attached; undefined when all are. */
export function absentLine(kinds: Kind[], simulated: boolean): string | undefined {
  if (kinds.length === 0) return undefined;
  const names = kinds.map((k) => (k === "base" ? "the Base" : `the ${MODULE_NAMES[k]}`));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  const one = kinds.length === 1;
  return `${list[0].toUpperCase()}${list.slice(1)} ${one ? "is" : "are"} not attached: this Stop's Placements are made all the same, and show there once ${one ? "it is" : "they are"} plugged in${simulated ? ` (Operate, then Plug in on ${one ? "its tile" : "their tiles"})` : ""}.`;
}

/** Slots as a person counts them, 1 to 6, in a list: "3", "3 and 4", "2, 3 and 5". */
export function slotList(slots: number[]): string {
  const n = [...slots].sort((a, b) => a - b).map((s) => String(s + 1));
  return n.length <= 1 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`;
}

// ---------- waiting for answers ----------

/** What the Service answered one write: its echo, or why it was not done, in the Service's own words. */
export type Answer = { ok: true; echo: PlacementEcho } | { ok: false; message: string };

/** The writes the Tour sends. Whoever sends one gives it its `id`. */
export type TourWrite = Omit<PlaceWrite, "id"> | Omit<PlacementWrite, "id">;

/** How long the Tour waits for an answer before it goes on without one. */
export const ANSWER_MS = 15_000;

/**
 * The answers the Tour waits for, by `id`. Give `heard` every message from the Service: a `placement` echo or an `error` that
 * carries an awaited `id` settles it. `drop` settles every one still waiting, when the link drops or a new connection begins:
 * nothing sent over the old one will be answered.
 */
export class Answers {
  private waiting = new Map<string, (a: Answer) => void>();

  wait(id: string, ms = ANSWER_MS): Promise<Answer> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.settle(id, { ok: false, message: "the Service did not answer" }), ms);
      this.waiting.set(id, (a) => { clearTimeout(timer); resolve(a); });
    });
  }

  heard(msg: ServerMessage): void {
    if (msg.type === "placement" && msg.id !== undefined) this.settle(msg.id, { ok: true, echo: msg });
    else if (msg.type === "error" && msg.id !== undefined) this.settle(msg.id, { ok: false, message: msg.message });
  }

  drop(message: string): void {
    for (const id of [...this.waiting.keys()]) this.settle(id, { ok: false, message });
  }

  private settle(id: string, a: Answer): void {
    const done = this.waiting.get(id);
    if (!done) return;
    this.waiting.delete(id);
    done(a);
  }
}

// ---------- the runner ----------

/** What the Tour keeps while it runs: enough to carry on after the page is reloaded. */
export interface TourState {
  /** The Stop shown, from 0. */
  stop: number;
  /** Every Placement the Tour placed in this Tour, by id, whichever Stop placed it. */
  made: string[];
  /** The Arrangement in force when the Tour started, to put back when it ends. */
  saved: Saved[];
  /** The Preset slots saved while the Tour ran (by anyone): the person's to keep or clear. */
  presets: number[];
}

/** What the end of a Tour did, for the panel to say: how many of the Placements from before it are back, why the rest are not, and those still to put back. */
export interface Ended { back: number; of: number; problems: string[]; presets: number[]; left: Saved[]; lost?: true }

export interface TourDeps {
  /** The Mirror as it is now. */
  mirror(): Mirror;
  /** Sends one write and resolves to its answer; one that cannot be sent resolves refused, saying why. */
  write(msg: TourWrite): Promise<Answer>;
  /** Called whenever anything the panel shows changes. */
  changed?(): void;
}

/**
 * The Tour as it runs: idle, asking before it starts, at a Stop, or ended. One move at a time: a request while one is under way
 * is ignored. Every write is awaited before the next is sent, and a refusal is kept as a line for the panel, in the Service's
 * own words, and the Tour goes on.
 */
export class Tour {
  state: TourState | undefined;
  /** Start was asked for while Placements are in force: the panel says what will happen before anything is done. */
  asking: Saved[] | undefined;
  ended: Ended | undefined;
  /** A move is under way. */
  busy = false;
  /** What went wrong at this Stop: Applets that cannot be placed, and writes the Service refused. */
  problems: string[] = [];
  /** One of the Tour's Placements just removed, kept until its batch of `placement` echoes ends, in case it was pinned or unpinned (see movedByPin). */
  private vanished: PlacementInfo | undefined;

  constructor(private deps: TourDeps) {}

  get running(): boolean { return this.state !== undefined; }
  get stop(): Stop | undefined { return this.state && STOPS[this.state.stop]; }

  private changed(): void { this.deps.changed?.(); }

  /** Start pressed: with Placements in force the panel asks first; with none the Tour starts at once. */
  async begin(): Promise<void> {
    if (this.running || this.busy || this.asking) return;
    this.ended = undefined;
    const now = this.deps.mirror().placements;
    if (now.length > 0) { this.asking = remember(now); this.changed(); return; }
    await this.start();
  }

  /** Not now: nothing is done. */
  cancel(): void {
    this.asking = undefined;
    this.changed();
  }

  /** Starts: what is in force now is remembered and removed, and the first Stop is placed. */
  async start(): Promise<void> {
    if (this.running || this.busy) return;
    this.asking = undefined;
    this.ended = undefined;
    this.busy = true;
    this.problems = [];
    const now = this.deps.mirror().placements;
    this.state = { stop: 0, made: [], saved: remember(now), presets: [] };
    this.changed();
    try {
      for (const id of unpinnedFirst(now)) await this.remove(id, this.problems);
      await this.arrive(0);
    } finally {
      this.busy = false;
      this.changed();
    }
  }

  /** Carries on with a Tour this page was running before it was reloaded. */
  resume(state: TourState): void {
    if (this.running || this.busy) return;
    this.state = { ...state, stop: Math.min(Math.max(0, state.stop), STOPS.length - 1) };
    this.changed();
  }

  /**
   * After a reload, once the Mirror is up to date: a Tour none of whose Placements is in force any more (the Service started
   * afresh, or everything it placed was removed) has ended. Nothing is put back by itself; the end offers to.
   */
  verify(): void {
    const state = this.state;
    if (!state || this.busy || state.made.length === 0) return;
    if (this.deps.mirror().placements.some((p) => state.made.includes(p.placement))) return;
    this.state = undefined;
    this.ended = { back: 0, of: state.saved.length, problems: [], presets: state.presets, left: state.saved, lost: true };
    this.changed();
  }

  /** Moves to Stop `n`; to the Stop shown, it places again what is missing from it. */
  async go(n: number): Promise<void> {
    if (!this.state || this.busy || n < 0 || n >= STOPS.length) return;
    this.busy = true;
    this.state.stop = n;
    this.problems = [];
    this.changed();
    try {
      await this.arrive(n);
    } finally {
      this.busy = false;
      this.changed();
    }
  }

  /** Ends the Tour: its Placements are removed and the Arrangement from before it is put back. */
  async end(): Promise<void> {
    if (!this.state || this.busy) return;
    this.busy = true;
    this.problems = [];
    this.changed();
    const state = this.state;
    const problems: string[] = [];
    let put = { back: 0, left: state.saved };
    try {
      const m = this.deps.mirror();
      for (const id of unpinnedFirst(m.placements.filter((p) => state.made.includes(p.placement)))) await this.remove(id, problems);
      put = await this.putBack(state.saved, state.made, problems);
    } finally {
      this.state = undefined;
      this.vanished = undefined;
      this.ended = { back: put.back, of: state.saved.length, problems, presets: state.presets, left: put.left };
      this.busy = false;
      this.changed();
    }
  }

  /** After an end that could not put everything back: tries the rest again (a person may have freed their Places meanwhile). */
  async again(): Promise<void> {
    const e = this.ended;
    if (!e || this.busy || e.left.length === 0) return;
    this.busy = true;
    const problems: string[] = [];
    try {
      const put = await this.putBack(e.left, [], problems);
      this.ended = { ...e, back: e.back + put.back, problems, left: put.left };
    } finally {
      this.busy = false;
      this.changed();
    }
  }

  /** The end's summary is read. */
  close(): void {
    this.ended = undefined;
    this.changed();
  }

  /**
   * Places each of `saved`, the Pinned first, as it was. One already in force just so (an undo or a Preset load brought it back,
   * and it is not one of the Tour's own, `made`) counts as back. Returns how many are back and those that are not.
   */
  private async putBack(saved: Saved[], made: string[], problems: string[]): Promise<{ back: number; left: Saved[] }> {
    let back = 0;
    const left: Saved[] = [];
    for (const want of [...saved.filter((s) => s.pinned), ...saved.filter((s) => !s.pinned)]) {
      if (this.deps.mirror().placements.some((p) => !made.includes(p.placement) && same(p, want))) { back++; continue; }
      const a = await this.deps.write({ type: "place", applet: want.applet, places: want.places, settings: want.settings, ...(want.pinned ? { pinned: true } : {}), history: false });
      if (a.ok) back++;
      else {
        left.push(want);
        problems.push(`${appletName(this.deps.mirror(), want.applet)} on ${placesText(want.places)} could not be put back: ${a.message}`);
      }
    }
    return { back, left };
  }

  /**
   * Every message from the Service, with the Placement a removal took away (read before the Mirror lost it). The Tour notes the
   * Preset slots saved while it runs, and follows one of its own Placements to its new id when a person pins or unpins it, so
   * it is still the Tour's to remove.
   */
  heard(msg: ServerMessage, gone?: PlacementInfo): void {
    if (!this.state) return;
    if (msg.type === "preset" && msg.name !== null && !this.state.presets.includes(msg.slot)) {
      this.state.presets.push(msg.slot);
      this.changed();
    }
    if (msg.type !== "placement") { this.vanished = undefined; return; }
    if ("removed" in msg) {
      if (gone && this.state.made.includes(gone.placement)) this.vanished = gone;
      return;
    }
    if (this.vanished && movedByPin(this.vanished, msg)) {
      if (!this.state.made.includes(msg.placement)) this.state.made.push(msg.placement);
      this.vanished = undefined;
    }
  }

  /** Arranges Stop `n`: removes the Tour's Placements that do not belong, places the rest. */
  private async arrive(n: number): Promise<void> {
    const state = this.state!;
    const stop = STOPS[n];
    const first = plan(stop, this.deps.mirror(), state.made);
    for (const id of first.remove) await this.remove(id, this.problems);
    this.problems.push(...first.missing);
    this.changed();
    for (const tp of first.place) {
      const a = await this.deps.write({ type: "place", applet: tp.applet, places: tp.places, ...(tp.settings ? { settings: tp.settings } : {}), ...(tp.pinned ? { pinned: true } : {}), history: false });
      if (a.ok && !("removed" in a.echo)) state.made.push(a.echo.placement);
      else if (!a.ok) this.problems.push(`${appletName(this.deps.mirror(), tp.applet)} on ${placesText(tp.places)}: ${a.message}`);
      this.changed();
    }
  }

  /** Removes one Placement. One that has gone meanwhile is what was wanted; any other refusal is kept in `problems`, if given. */
  private async remove(id: string, problems?: string[]): Promise<void> {
    if (!this.deps.mirror().placements.some((p) => p.placement === id)) return;
    const a = await this.deps.write({ type: "placement", placement: id, remove: true, history: false });
    if (!a.ok && this.deps.mirror().placements.some((p) => p.placement === id)) problems?.push(`${id} could not be removed: ${a.message}`);
  }
}

// ---------- keeping it across a reload ----------

/** The key under which a page keeps its Tour in sessionStorage. */
export const STORE_KEY = "masterhub-tour";

const isPlaces = (v: unknown): v is PlaceName[] => Array.isArray(v) && v.every((p) => parsePlace(p) !== undefined);
const isSaved = (v: any): v is Saved =>
  typeof v === "object" && v !== null && typeof v.applet === "string" && isPlaces(v.places) && typeof v.settings === "object" && v.settings !== null && typeof v.pinned === "boolean";

/** A Tour kept by `JSON.stringify(state)`, read back; undefined for anything that is not one. */
export function parseState(text: string | null | undefined): TourState | undefined {
  if (!text) return undefined;
  try {
    const v = JSON.parse(text);
    if (typeof v !== "object" || v === null || !Number.isInteger(v.stop) || v.stop < 0 || v.stop >= STOPS.length) return undefined;
    if (!Array.isArray(v.made) || !v.made.every((x: unknown) => typeof x === "string")) return undefined;
    if (!Array.isArray(v.saved) || !v.saved.every(isSaved)) return undefined;
    if (!Array.isArray(v.presets) || !v.presets.every((x: unknown) => Number.isInteger(x))) return undefined;
    return { stop: v.stop, made: v.made, saved: v.saved, presets: v.presets };
  } catch {
    return undefined;
  }
}

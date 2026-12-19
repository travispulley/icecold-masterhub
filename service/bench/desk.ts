// The Bench's desk for any number of Modules, pure so it is tested without a browser: which Modules are drawn together as
// one MasterHub and in what order, when Module names are shown, what a part of the desk a person selected names, and what the
// inspector says of a Module: where it is and how it lies there, which Modules its name can swap with, and why it cannot be
// forgotten. Where each Module's tile goes on a MasterHub drawn as it lies is board.ts's.
import type { Kind, ModuleEntry } from "../src/messages";
import { byName, kindOf, numberOf, spoken, type ModuleName } from "../src/modules";
import { isLed, parsePlace } from "../src/places";
import { turnWords } from "./board";
import { rollerClicksOf, type Mirror } from "./mirror";

type Modules = Record<ModuleName, ModuleEntry>;

/** One group of tiles on the desk: the Modules on one MasterHub (`hub`: its Base's Module name), or those on no Base the Service knows (`hub` null), in the order they are drawn. */
export interface Section { hub: ModuleName | null; modules: ModuleName[] }

/**
 * The order of a MasterHub's tiles: Key modules, Dial modules, Knob modules, Fader modules, Roller modules, then the Base, which is how the
 * page has always drawn one MasterHub. It is not how the Modules lie on the Base. The Service says that too, the cells each
 * Module covers and its turn, and a MasterHub the table of pads fits is drawn as it lies (board.ts), its pieces and the row
 * under its board in this order; one it does not fit is drawn kind by kind, in this order, as it always was.
 */
export const DESK_KINDS: readonly Kind[] = ["key", "dial", "knob", "fader", "roller", "base"];

/** Orders pads (`1.1.3`: a USB port below the Base's top hub) number by number; a Module with none comes last. */
function byPad(a: string | null, b: string | null): number {
  if (a === null || b === null) return (a === null ? 1 : 0) - (b === null ? 1 : 0);
  const p = a.split(".").map(Number), q = b.split(".").map(Number);
  for (let i = 0; i < Math.max(p.length, q.length); i++) {
    const d = (p[i] ?? -1) - (q[i] ?? -1);
    if (d !== 0 && !Number.isNaN(d)) return d;
  }
  return 0;
}

/** The Module names the Mirror holds, leaving out anything that is no Module name. */
const namesOf = (modules: Modules): ModuleName[] => Object.keys(modules).filter((n) => kindOf(n) !== undefined);

/** A Module entry nothing is bound to: not plugged in, with no serial number and on no MasterHub. A Module bound by its port has no serial number but has a MasterHub and a pad, so it is not this. */
const unbound = (e: ModuleEntry): boolean => !e.present && e.hub === null && e.serial === null;

/**
 * A Roller module nothing is bound to: the Service lists the name `roller` in every hello, as it lists every kind name,
 * absent, with no serial number and on no MasterHub, whether or not a Roller module was ever plugged in. The desk draws none for it, so a
 * MasterHub that never had a Roller module looks as it did before there was one; one that was seen and is now unplugged has its
 * serial number under its name, or, bound by its port, its MasterHub and pad, and is drawn absent, as any other Module is.
 */
export const neverSeen = (modules: Modules, n: ModuleName): boolean => modules[n].kind === "roller" && unbound(modules[n]);

/**
 * Whether Module names and the MasterHubs' headings are shown: only once some kind has two Modules (two MasterHubs have two
 * Bases). With one Module of each kind every name is its kind, and the page says "Key module", as it always has.
 */
export function named(modules: Modules): boolean {
  const seen = new Set<Kind>();
  for (const n of namesOf(modules)) {
    if (seen.has(modules[n].kind)) return true;
    seen.add(modules[n].kind);
  }
  return false;
}

/** A kind name nothing is bound to yet: listed by the Service all the same, absent, and on no Base. */
const waiting = (modules: Modules, n: ModuleName) => n === modules[n].kind && unbound(modules[n]);

/**
 * The desk in its sections, each Module in exactly one. A section is a MasterHub: the Modules whose `hub` is one Base, the
 * sections in the Bases' order (`base`, `base2`). Within one, the tiles go by kind as DESK_KINDS says, and Modules of one kind
 * by pad, then by name. Modules on no Base the Service knows come last, in a section of their own; but a kind name nothing is
 * bound to yet is drawn on the first MasterHub, which is where the simulation plugs it in.
 *
 * With one Module of each kind there is one section whatever the Service says of Bases and pads: a Base wired otherwise than
 * the one seen costs a person with one MasterHub nothing. A Roller module never seen (see neverSeen) is in no section.
 */
export function sections(modules: Modules): Section[] {
  const names = namesOf(modules).filter((n) => !neverSeen(modules, n));
  const inOrder = (list: ModuleName[]) => list.sort((a, b) =>
    DESK_KINDS.indexOf(modules[a].kind) - DESK_KINDS.indexOf(modules[b].kind) || byPad(modules[a].pad, modules[b].pad) || byName(a, b));
  if (!named(modules)) return [{ hub: names.find((n) => modules[n].kind === "base") ?? null, modules: inOrder(names) }];
  const hubs = [...new Set(names.map((n) => modules[n].hub).filter((h): h is ModuleName => h !== null && kindOf(h) !== undefined))].sort(byName);
  const out: Section[] = hubs.map((hub, i) => ({ hub, modules: inOrder(names.filter((n) => modules[n].hub === hub || (i === 0 && waiting(modules, n)))) }));
  const loose = names.filter((n) => !out.some((s) => s.modules.includes(n)));
  if (loose.length > 0) out.push({ hub: null, modules: inOrder(loose) });
  return out;
}

/** A section's heading: `MasterHub 2` for the one whose Base is `base2`. */
export function sectionTitle(hub: ModuleName | null): string {
  return hub === null ? "On no Base" : `MasterHub ${numberOf(hub)}`;
}

const KIND_WORDS: Record<Kind, string> = { base: "Base", key: "Key module", fader: "Fader module", knob: "Knob module", dial: "Dial module", roller: "Roller module" };

/** What a tile calls a Module of a kind: `Key module`, `Base`. Its name stands beside that once names are shown. */
export const moduleTitle = (kind: Kind): string => KIND_WORDS[kind];

/**
 * A part of the desk a person selected: its Module, and its index there for one Key, Fader, Knob or roller (`index` undefined:
 * the Module itself, a Dial or a Base). For one LED it is its Light's part (the Knob, the Fader, the Base), with `led`, the
 * LED's number in that Light: the inspector builds what it builds for the Light, and knows the LED.
 */
export interface Selection { module: ModuleName; kind: Kind; index: number | undefined; led?: number }

/** The `data-sel` of a Module's title: `keymod`, `fader2mod`. A Dial's and a Base's titles select their one Place instead. */
export const moduleSel = (name: ModuleName): string => `${name}mod`;

/** What a `data-sel` names: a Place (`key2:3`, `dial`, `base2`, an LED's `knob:0.2`), or a Module by its title (`keymod`, `fader2mod`); undefined for anything else. */
export function selection(sel: string | undefined): Selection | undefined {
  const p = parsePlace(sel);
  if (p && isLed(p)) return { module: p.module, kind: p.of, index: p.of === "base" ? undefined : p.light, led: p.led };
  if (p) return { module: p.module, kind: p.kind as Kind, index: p.kind === "dial" || p.kind === "base" ? undefined : p.index };
  const module = sel?.endsWith("mod") ? sel.slice(0, -3) : undefined, kind = kindOf(module);
  return module !== undefined && kind ? { module, kind, index: undefined } : undefined;
}

/** The Modules `name` can swap names with: every other Module of its kind, in name order. */
export function swaps(modules: Modules, name: ModuleName): ModuleName[] {
  const kind = kindOf(name);
  return namesOf(modules).filter((n) => n !== name && modules[n].kind === kind).sort(byName);
}

/**
 * The inspector's line for one roller of a Roller module: the Module's name, the roller's index and the Clicks heard from it since
 * the page last connected to the Service (every `hello` starts the counts again), down (`+1`) and up (`-1`) apart.
 */
export function rollerLine(m: Pick<Mirror, "clicks">, module: ModuleName, index: number): string {
  const { down, up } = rollerClicksOf(m, module, index);
  return `${module}, roller ${index}: ${down} Clicks down, ${up} up`;
}

/**
 * Why the Service would refuse to forget `name` now, in its own words, so the page offers a forget only when it can be done:
 * the Module is plugged in, or a Placement in force lists one of its Places. Undefined when nothing is in the way.
 */
export function whyNotForgotten(m: Pick<Mirror, "modules" | "placements">, name: ModuleName): string | undefined {
  if (m.modules?.[name]?.present) return `${spoken(name)} is plugged in: a Module is forgotten only while it is out`;
  for (const p of m.placements) {
    const place = p.places.find((x) => parsePlace(x)?.module === name);
    if (place !== undefined) return `${place} is held by ${p.applet} (${p.placement}): remove it before ${name} is forgotten`;
  }
  return undefined;
}

/**
 * Where a Module is, in a line for the inspector: its serial number, its MasterHub and pad, then where it lies there (the
 * columns and rows it covers, in the Base's frame, and its turn when it is turned), and whether it is plugged in. A Module on
 * a pad the table does not hold or on a Base the table does not fit, or told of by a Service too old to say, has no cells, and
 * its line stops at its pad; a Base covers its whole face, so its line names only its MasterHub.
 */
export function seatLine(modules: Modules, name: ModuleName): string {
  const e = modules[name];
  if (!e) return "";
  const c = e.cells ?? null, turn = e.turn ?? null;
  const lies = c === null ? [] : [`columns ${c.column} to ${c.column + c.columns - 1}`, `rows ${c.row} to ${c.row + c.rows - 1}`, ...(turn ? [turnWords(turn)] : [])];
  return [
    e.serial === null ? "no serial number" : `serial ${e.serial}`,
    e.hub === null ? "on no Base" : [sectionTitle(e.hub), ...(e.pad === null || e.kind === "base" ? [] : [`pad ${e.pad}`, ...lies])].join(", "),
    ...(e.present ? [] : ["not plugged in"]),
  ].join(" · ");
}

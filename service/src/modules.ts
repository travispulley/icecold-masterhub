// Module names: what the Service calls each Module it drives. A name is the Module's kind, or the kind followed by a number
// from 2 up: `key`, `key2`, `fader3`, `dial2`, `base2`. The first Module of a kind the Service ever sees is named by its kind,
// so with one MasterHub every name is a kind, as it was before the Service drove more than one of each.
import type { Kind, LightKind, ScreenKind } from "./messages";

/** A Module name: `key`, `key2`, `fader3`. Its kind is its letters (see kindOf). */
export type ModuleName = string;

/** The six kinds, in the order Modules are listed everywhere: the Base last in Place order, but first here, as in `hello`. */
export const KINDS: readonly Kind[] = ["base", "key", "fader", "knob", "dial", "roller"];

const NAME = /^(base|key|fader|knob|dial|roller)([2-9]|[1-9]\d{1,3})?$/;

/** The kind of the Module a name names, or undefined when `name` is not a Module name. */
export function kindOf(name: unknown): Kind | undefined {
  return typeof name === "string" ? (NAME.exec(name)?.[1] as Kind | undefined) : undefined;
}

/** The kind of a name known to be a Module name. */
export function kindOfName(name: ModuleName): Kind {
  const kind = kindOf(name);
  if (!kind) throw new RangeError(`${name} is not a Module name`);
  return kind;
}

/** Which of its kind a name is: 1 for `key`, 2 for `key2`. */
export function numberOf(name: ModuleName): number {
  const n = NAME.exec(name)?.[2];
  return n === undefined ? 1 : Number(n);
}

/** The name of the `n`th Module of a kind: `key` for 1, `key2` for 2. */
export function nameOf(kind: Kind, n: number): ModuleName {
  return n === 1 ? kind : `${kind}${n}`;
}

/** Orders Module names: by kind (Base, Key, Fader, Knob, Dial, Roller), then by number. */
export function byName(a: ModuleName, b: ModuleName): number {
  return KINDS.indexOf(kindOfName(a)) - KINDS.indexOf(kindOfName(b)) || numberOf(a) - numberOf(b);
}

export const isLightKind = (k: Kind): k is LightKind => k === "base" || k === "fader" || k === "knob";
export const isScreenKind = (k: Kind): k is ScreenKind => k === "key" || k === "dial";
/** Whether a name names a Module with Lighting (a Base, a Fader module or a Knob module). */
export const hasLights = (name: unknown): name is ModuleName => { const k = kindOf(name); return k !== undefined && isLightKind(k); };
/** Whether a name names a Module with a Screen (a Key module or a Dial module). */
export const hasScreen = (name: unknown): name is ModuleName => { const k = kindOf(name); return k !== undefined && isScreenKind(k); };

/** What a person calls a Module: `the Dial module` for `dial`, `the Dial module dial2` for any later one. */
export function spoken(name: ModuleName): string {
  const kind = kindOfName(name);
  const word = kind === "base" ? "the Base" : `the ${kind[0].toUpperCase()}${kind.slice(1)} module`;
  return name === kind ? word : `${word} ${name}`;
}

// --- Which Module has which name ---

/**
 * What a name is bound to: the Module's serial number, and the USB port it was last seen on (its sysfs device name, such as
 * `3-4.1.1.3`). A Module that reports no serial is bound by its port instead, and `serial` is null (see claim for one seen on
 * another port).
 */
export interface Binding { serial: string | null; port: string | null }

/** Where a Module sits: the Module name of the Base it is on and its pad (its port below that Base's top hub); null when unknown. */
export interface Seat { hub: ModuleName | null; pad: string | null }

/**
 * A Base's own controller sits three ports below the hub at the top of the Base (`<top>.1.4.4`, seen on one unit): the top
 * hub's port is the Base's with its last three numbers taken off. Undefined for a port too short to be one.
 */
function topHub(basePort: string): string | undefined {
  const parts = basePort.split(".");
  return parts.length > 3 ? parts.slice(0, -3).join(".") : undefined;
}

/** What tells one Module from another: its serial; with none, its port; with neither, nothing (one such Module of a kind can be told). */
const identity = (serial: string | null, port: string | null) => (serial ? `serial ${serial}` : port ? `port ${port}` : "nothing");

/**
 * The Module names and what each is bound to. The six kind names always exist, bound or not; a later name exists from the
 * moment a Module claims it (or saved state names it) until it is forgotten. A bound name is never taken by another Module,
 * attached or not: undo, redo and Presets never change which Module has which name.
 */
export class Modules {
  private bound = new Map<ModuleName, Binding | null>(); // null: the name exists, and no Module has it
  // The names in order, and those of each kind, kept until a name comes or goes: every hello, join and seat asks for them, and
  // with sixty Modules sorting them afresh each time is what a start would spend its time on.
  private ordered?: ModuleName[];
  private ofKind = new Map<Kind, ModuleName[]>();

  /** `saved`: the bindings kept from an earlier run (modules.json), taken as they are. */
  constructor(saved: Record<ModuleName, Binding> = {}) {
    for (const kind of KINDS) this.bound.set(kind, null);
    for (const [name, b] of Object.entries(saved)) if (kindOf(name)) this.bound.set(name, { serial: b.serial, port: b.port });
  }

  /** Every name there is, in order (see byName). */
  names(): ModuleName[] { return [...(this.ordered ??= [...this.bound.keys()].sort(byName))]; }
  /** The names of one kind, in order. */
  namesOf(kind: Kind): ModuleName[] {
    let names = this.ofKind.get(kind);
    if (!names) this.ofKind.set(kind, (names = this.names().filter((n) => kindOf(n) === kind)));
    return [...names];
  }
  /** A name came or went: the lists are made again when next asked for. */
  private listsChanged(): void { this.ordered = undefined; this.ofKind.clear(); }
  known(name: unknown): name is ModuleName { return typeof name === "string" && this.bound.has(name); }
  /** What the name is bound to; null while no Module has it; undefined for a name there is not. */
  binding(name: ModuleName): Binding | null | undefined { const b = this.bound.get(name); return b ? { ...b } : b; }
  /** The bindings to keep (modules.json): every bound name. */
  bindings(): Record<ModuleName, Binding> {
    return Object.fromEntries(this.names().flatMap((n) => { const b = this.bound.get(n); return b ? [[n, { ...b }]] : []; }));
  }

  /** Makes a name exist, unbound, when it does not: saved state names a Module no binding is kept for. */
  add(name: ModuleName): void {
    if (kindOf(name) && !this.bound.has(name)) { this.bound.set(name, null); this.listsChanged(); }
  }

  /** The name the Module of that kind with that serial (with no serial: on that port) has; undefined when it has none yet. Changes nothing. */
  nameFor(kind: Kind, serial: string, port: string | null): ModuleName | undefined {
    const id = identity(serial || null, port);
    return this.namesOf(kind).find((n) => { const b = this.bound.get(n); return b && identity(b.serial, b.port) === id; });
  }

  /**
   * The name of the Module of that kind with that serial (with no serial: on that port), which is bound now, to the lowest
   * free name of its kind, when it has none. Its port is noted, and taken from any other serial-bound Module last seen there,
   * which is evidently there no longer. `changed`: something to keep changed (a new binding, or a port).
   *
   * A Module with no serial, seen where no name is bound, has moved, or its bus was numbered afresh at a boot (the bus number
   * is part of the port). While only one name of its kind is bound by a port and not attached (`attached` says which names
   * are; left out, every name counts as attached, and none is taken this way), it is that Module: it keeps the name, and the name's port moves with it, so one such Module of a kind never loses
   * its look to a change of port. With none, or with more than one, nothing says which it is, and it is named afresh.
   */
  claim(kind: Kind, serial: string, port: string | null, attached: (name: ModuleName) => boolean = () => true): { name: ModuleName; changed: boolean } {
    let changed = false;
    let name = this.nameFor(kind, serial, port);
    if (name === undefined && !serial) {
      const out = this.namesOf(kind).filter((n) => { const b = this.bound.get(n); return b && b.serial === null && !attached(n); });
      if (out.length === 1) name = out[0];
    }
    if (name === undefined) {
      for (let n = 1; name === undefined; n++) if (!this.bound.get(nameOf(kind, n))) name = nameOf(kind, n);
      this.bound.set(name, { serial: serial || null, port });
      this.listsChanged();
      changed = true;
    }
    const b = this.bound.get(name)!;
    if (b.port !== port && port !== null) { b.port = port; changed = true; }
    if (port !== null) {
      for (const [other, o] of this.bound) {
        if (other !== name && o && o.serial !== null && o.port === port) { o.port = null; changed = true; }
      }
    }
    return { name, changed };
  }

  /** The two names change hands: each is bound to what the other was. Both must be names of one kind. */
  swap(a: ModuleName, b: ModuleName): void {
    const [x, y] = [this.bound.get(a), this.bound.get(b)];
    if (x === undefined || y === undefined || kindOf(a) !== kindOf(b)) throw new RangeError(`${a} and ${b} are not two Modules of one kind`);
    this.bound.set(a, y);
    this.bound.set(b, x);
  }

  /** Unbinds a name. A kind name stays, unbound; a later name is gone. */
  forget(name: ModuleName): void {
    if (!this.bound.has(name)) return;
    if (kindOf(name) === name) this.bound.set(name, null); else this.bound.delete(name);
    this.listsChanged();
  }

  /**
   * Where the Module of that name sits, from the ports last seen: the Base whose top hub its port lies under (the nearest,
   * when one Base hangs off another), and its port below that hub. A Base is on itself. Nothing but grouping and order in a
   * Client, and where the Module is said to lie on its Base (lie.ts), depends on this, so a Base wired differently costs only
   * that.
   */
  seat(name: ModuleName): Seat {
    const port = this.bound.get(name)?.port;
    if (!port) return { hub: null, pad: null };
    let best: { hub: ModuleName; top: string } | undefined;
    for (const base of this.namesOf("base")) {
      const at = this.bound.get(base)?.port, top = at ? topHub(at) : undefined;
      if (top === undefined || !port.startsWith(`${top}.`)) continue;
      if (!best || top.length > best.top.length) best = { hub: base, top };
    }
    return best ? { hub: best.hub, pad: port.slice(best.top.length + 1) } : { hub: null, pad: null };
  }
}

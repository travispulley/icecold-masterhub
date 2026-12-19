// A hand on the simulated MasterHub: it operates the Controls and plugs Modules in and out, in the glossary's words, and turns
// each operation into the input report the Module would send, so the Service hears it exactly as it hears the device. It keeps
// each Module's Controls where the hand left them, so every report is a true one: a Key module reports all 15 Keys, a Knob
// module's press report all three Knobs, a Fader module all five positions. The reports are written here from protocol.md, as
// the referee's tables are; nothing here imports src/protocol/, so a bug in the Service's reading of them cannot hide itself.
import type { Kind, Operation } from "../messages";
import { kindOf, numberOf, spoken, type Binding, type ModuleName } from "../modules";
import { NoFreePad, type FakeMasterHub } from "./fake-masterhub";

const COUNT = { key: 15, fader: 5, knob: 3, roller: 2 } as const;

const hex = (bytes: number[]) => bytes.map((b) => b.toString(16).padStart(2, "0")).join(" ");

function checkIndex(control: keyof typeof COUNT, index: number): void {
  if (!Number.isInteger(index) || index < 0 || index >= COUNT[control]) throw new RangeError(`${control} index ${index} is not 0 to ${COUNT[control] - 1}`);
}

/** Where the hand left one Module's Controls: which Keys or Knobs it holds down, whether it holds the Dial down. */
interface Held { keys: boolean[]; knobs: boolean[]; dial: boolean }

export class Hand {
  private held = new Map<string, Held>(); // by the Module's serial
  /** Which Module has a name, as the Service has it; none until a Service follows this hand. */
  private binding?: (module: ModuleName) => Binding | null | undefined;
  /** By name, the serials of the Modules forgotten under it, the last one last: each is still in the simulation, with no name. */
  private forgot = new Map<ModuleName, string[]>();

  constructor(readonly fake: FakeMasterHub) {}

  /**
   * The Service that drives this simulation says which Module has which name, so the hand works the Module the Service means
   * by `key2`. Without one (a test that never tells the Service of the hand) the names are taken as the Service first gives
   * them: the first Key module the simulation made is `key`, the next `key2`.
   */
  follow(binding: (module: ModuleName) => Binding | null | undefined): void { this.binding = binding; }

  /**
   * The Service has forgotten the Module of that serial, which had that name. The simulated Module is still there, pulled out,
   * and a name is all a hand can ask for a Module by: so it can be plugged in again under the name it had, while no Module has
   * that name (see plug), and it then joins as a Module never seen.
   */
  forgotten(module: ModuleName, serial: string): void {
    const serials = this.forgot.get(module) ?? [];
    this.forgot.set(module, [...serials.filter((s) => s !== serial), serial]);
  }

  /** The serial of the Module of that name, or undefined when no Module has the name. */
  private serialOf(module: ModuleName): string | undefined {
    if (this.binding) return this.binding(module)?.serial ?? undefined;
    const kind = kindOf(module);
    return kind && this.fake.units(kind)[numberOf(module) - 1]?.serial;
  }

  private of(serial: string): Held {
    let h = this.held.get(serial);
    if (!h) this.held.set(serial, (h = { keys: Array(COUNT.key).fill(false), knobs: Array(COUNT.knob).fill(false), dial: false }));
    return h;
  }

  /**
   * Carries out one checked operation (parseWrite checks a Client's). Resolves nothing: what the Service makes of it reaches
   * Clients as Control events and `module` messages, as from the device. Returns the sentence refusing it, or undefined.
   */
  operate(op: Operation): string | undefined {
    try {
      if ("add" in op) return this.add(op.add, "hub" in op ? op.hub : undefined);
      if ("present" in op) return op.present ? this.plug(op.module) : this.unplug(op.module);
    } catch (e) {
      if (e instanceof NoFreePad) return e.message; // a Base with a Module on each of its pads takes no more
      throw e;
    }
    switch (op.control) {
      case "key": return this.key(op.index, op.down, op.module);
      case "fader": return this.fader(op.index, op.at, op.module);
      case "knob": return "clicks" in op ? this.turnKnob(op.index, op.clicks, op.module) : this.pressKnob(op.index, op.down, op.module);
      case "roller": return this.turnRoller(op.index, op.clicks, op.module);
      case "dial": return "clicks" in op ? this.turnDial(op.clicks, op.module) : this.pressDial(op.down, op.module);
    }
  }

  /** Presses a Key, or lets it go, on that Key module (default the first). A Key module reports all 15 Keys in each report. */
  key(index: number, down: boolean, module: ModuleName = "key"): string | undefined {
    checkIndex("key", index);
    const on = this.attached(module);
    if (typeof on !== "object") return on;
    const keys = this.of(on.serial).keys;
    if (keys[index] === down) return undefined; // nothing moved: the Module sends nothing
    keys[index] = down;
    this.send(on.serial, [0x01, 0x34, 0x11, 0x00, 0x02, 0x0f, ...keys.map(Number)]);
  }

  /**
   * Moves a Fader of that Fader module (default the first) to `at` (0 bottom to 100 top). It can be moved on a Fader module
   * that is not plugged in: it stays where it was put, and the GET `33` of the next join reads it there.
   */
  fader(index: number, at: number, module: ModuleName = "fader"): string | undefined {
    checkIndex("fader", index);
    if (!Number.isInteger(at) || at < 0 || at > 100) throw new RangeError(`a Fader's position ${at} is not 0 to 100`);
    // The first Fader module's Faders can be put where they will sit before one has ever been plugged in.
    const serial = this.serialOf(module) ?? (module === "fader" ? "fader" : undefined);
    if (serial === undefined) return this.none(module);
    const positions = this.fake.faderPositions(serial);
    if (positions[index] === at) return undefined;
    positions[index] = at;
    this.fake.setFaderPositions(positions, serial);
    if (this.fake.plugged(serial)) this.send(serial, [0x01, 0x2a, 0x07, 0x00, 0x02, 0x05, ...positions]);
  }

  /** Turns a Knob by `clicks` Clicks, clockwise when positive: one report per Click (`01` clockwise, `00` counter-clockwise, `ff` the Knobs not turned). */
  turnKnob(index: number, clicks: number, module: ModuleName = "knob"): string | undefined {
    checkIndex("knob", index);
    const on = this.attached(module);
    if (typeof on !== "object") return on;
    const turn = [0xff, 0xff, 0xff];
    turn[index] = clicks > 0 ? 0x01 : 0x00;
    for (let i = 0; i < Math.abs(clicks); i++) this.send(on.serial, [0x01, 0x2a, 0x05, 0x00, 0x00, 0x03, ...turn]);
  }

  /**
   * Steps a roller of a Roller module by `clicks` Clicks, `+1` down (`01`) when positive and up (`00`) when negative: one
   * report per Click, `01 2a 04 00 01 02 <a> <b>` with the stepped roller's byte `01` or `00` and the other `ff`. A Roller module
   * holds no Controls' state, so the hand keeps none for it.
   */
  turnRoller(index: number, clicks: number, module: ModuleName = "roller"): string | undefined {
    checkIndex("roller", index);
    const on = this.attached(module);
    if (typeof on !== "object") return on;
    const step = [0xff, 0xff];
    step[index] = clicks > 0 ? 0x01 : 0x00;
    for (let i = 0; i < Math.abs(clicks); i++) this.send(on.serial, [0x01, 0x2a, 0x04, 0x00, 0x01, 0x02, ...step]);
  }

  /** Presses a Knob, or lets it go: a snapshot of all three. */
  pressKnob(index: number, down: boolean, module: ModuleName = "knob"): string | undefined {
    checkIndex("knob", index);
    const on = this.attached(module);
    if (typeof on !== "object") return on;
    const knobs = this.of(on.serial).knobs;
    if (knobs[index] === down) return undefined;
    knobs[index] = down;
    this.send(on.serial, [0x01, 0x2a, 0x05, 0x00, 0x03, 0x03, ...knobs.map(Number)]);
  }

  /** Turns a Dial by `clicks` Clicks, clockwise when positive: one report per Click (`00` clockwise, `01` counter-clockwise, the opposite of the Knob module's bytes). */
  turnDial(clicks: number, module: ModuleName = "dial"): string | undefined {
    const on = this.attached(module);
    if (typeof on !== "object") return on;
    for (let i = 0; i < Math.abs(clicks); i++) this.send(on.serial, [0x01, 0x44, 0x03, 0x00, 0x03, 0x01, clicks > 0 ? 0x00 : 0x01]);
  }

  /** Presses a Dial, or lets it go. */
  pressDial(down: boolean, module: ModuleName = "dial"): string | undefined {
    const on = this.attached(module);
    if (typeof on !== "object") return on;
    const held = this.of(on.serial);
    if (held.dial === down) return undefined;
    held.dial = down;
    this.send(on.serial, [0x01, 0x44, 0x03, 0x00, 0x04, 0x01, down ? 0x01 : 0x00]);
  }

  /**
   * Plugs the Module of that name in, as a person does: it comes up in hardware mode, where it was, and the Service joins it. A
   * name no Module has, under which one was forgotten, plugs that Module in again (the one forgotten last, when there were
   * several): the Service has never seen it, and gives it the lowest free name of its kind, which may be another. A kind name
   * no Module has yet (`dial` on a simulation started without one) plugs a new Module of that kind into the first MasterHub.
   */
  plug(module: ModuleName): string | undefined {
    const kind = kindOf(module), serial = this.serialOf(module);
    if (!kind) return this.none(module);
    if (serial === undefined) {
      const serials = this.forgot.get(module) ?? [];
      this.forgot.delete(module);
      // One plugged in since by other means (a test's own hand on the fake) is no longer waiting here.
      const was = serials.filter((s) => !this.fake.plugged(s));
      const again = was.pop();
      if (was.length > 0) this.forgot.set(module, was);
      if (again !== undefined) { this.fake.plug(kind, again); return undefined; }
      if (module !== kind) return this.none(module);
      if (this.fake.plugged(`FAKE-${kind}`)) return `${spoken(module)} is already plugged in`;
      this.fake.plug(kind);
      return undefined;
    }
    if (this.fake.plugged(serial)) return `${spoken(module)} is already plugged in`;
    this.fake.plug(kind, serial);
  }

  /** Pulls the Module of that name out. The hand lets go of its Controls; a Fader stays where it was. */
  unplug(module: ModuleName): string | undefined {
    const on = this.attached(module);
    if (typeof on !== "object") return on ?? `${spoken(module)} is not plugged in`;
    this.held.delete(on.serial);
    this.fake.unplug(on.serial);
  }

  /**
   * Plugs in something that has never been there: a whole MasterHub (`masterhub`: a Base and a Module of each kind but the Roller module), a Base
   * alone (a MasterHub with nothing on it yet), or one Module of a kind on the MasterHub of that Base (default the first
   * MasterHub).
   */
  add(what: "masterhub" | Kind, hub?: ModuleName): string | undefined {
    if (what === "masterhub") { this.fake.addHub(); return undefined; }
    if (what === "base") { this.fake.addHub(["base"]); return undefined; }
    let on = 0;
    if (hub !== undefined) {
      const serial = kindOf(hub) === "base" ? this.serialOf(hub) : undefined;
      const unit = this.fake.units("base").find((u) => u.serial === serial);
      if (!unit) return `there is no Base ${hub}`;
      on = unit.hub;
    }
    this.fake.add(what, on);
  }

  private none(module: ModuleName): string { return `there is no Module ${module}`; }

  /** The Module of that name when it is plugged in: its serial. Else the sentence refusing an operation on it. */
  private attached(module: ModuleName): { serial: string } | string {
    const serial = this.serialOf(module);
    if (serial === undefined) return kindOf(module) === module ? `${spoken(module)} is not plugged in` : this.none(module);
    return this.fake.plugged(serial) ? { serial } : `${spoken(module)} is not plugged in`;
  }

  /**
   * Sends the report, when the Module sends any now. A Key or Dial module still in hardware mode (joining) plays its animation
   * and reports nothing: the hand's Controls are kept all the same, and its next report says where they are.
   */
  private send(serial: string, report: number[]): void {
    if (this.fake.reporting(serial)) this.fake.input(serial, hex(report));
  }
}

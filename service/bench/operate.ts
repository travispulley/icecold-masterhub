// Operating a simulated MasterHub from the Bench, pure so it is tested without a browser: which part of the desk is a
// Control, what a press, a drag along a Fader's track, the wheel and the keys do to it, and the presses held by each pointer
// (or key) so each is let go exactly once. Everything here is a `simulate` operation for the page to send; the page draws
// what the Service sends back, never what it sent.
import type { Operation } from "../src/messages";
import type { ModuleName } from "../src/modules";
import { parsePlace } from "../src/places";

/**
 * A Control on the desk, by the Place its element names: a Key, a Fader, a Knob, a Dial or a roller. `module` is its Module's name, left
 * out on the first Module of a kind, as a `simulate` message may leave it out.
 */
export type Part = ({ control: "key" | "fader" | "knob" | "roller"; index: number } | { control: "dial" }) & { module?: ModuleName };

/** The Control a desk element names (its `data-sel`: `key:7`, `fader2:0`, `dial`, `roller:1`); undefined for anything else: a Module's title, a Base. */
export function partOf(sel: string | undefined): Part | undefined {
  const p = parsePlace(sel);
  if (!p || p.kind === "base" || p.kind === "led") return undefined;
  const on = p.module === p.kind ? {} : { module: p.module };
  return p.kind === "dial" ? { control: "dial", ...on } : { control: p.kind, index: p.index, ...on };
}

/** The name of the Module a Control is on. */
export const moduleOf = (part: Part): ModuleName => part.module ?? part.control;
/** The Module of an operation, as the operation carries it: nothing for the first of a kind. */
const on = (part: Part) => (part.module === undefined ? {} : { module: part.module });

const same = (a: Part, b: Part) => a.control === b.control && moduleOf(a) === moduleOf(b) && ("index" in a ? a.index : -1) === ("index" in b ? b.index : -1);

/** Pressing a Key, a Knob or the Dial (`down`), or letting it go; undefined for a Fader, which is moved, and a roller, which is turned: neither is pressed. */
export function press(part: Part, down: boolean): Operation | undefined {
  if (part.control === "fader" || part.control === "roller") return undefined;
  if (part.control === "dial") return { control: "dial", down, ...on(part) };
  return part.control === "key" ? { control: "key", index: part.index, down, ...on(part) } : { control: "knob", index: part.index, down, ...on(part) };
}

/**
 * A turn of a Knob or the Dial by `clicks` Clicks, clockwise when positive, or of a roller by `clicks` Clicks, down when positive
 * (what turns a Knob clockwise turns a roller down); undefined for a Key or a Fader.
 */
export function turn(part: Part, clicks: number): Operation | undefined {
  if (clicks === 0) return undefined;
  if (part.control === "dial") return { control: "dial", clicks, ...on(part) };
  if (part.control === "roller") return { control: "roller", index: part.index, clicks, ...on(part) };
  return part.control === "knob" ? { control: "knob", index: part.index, clicks, ...on(part) } : undefined;
}

/** WheelEvent.deltaMode: pixels, lines, pages. */
export const DELTA_PIXEL = 0, DELTA_LINE = 1, DELTA_PAGE = 2;
/**
 * A mouse wheel's notch, in pixels, is about 100 in Chromium and about 50 in Firefox; a touchpad sends many events of a few
 * pixels. So an event of this many pixels or more is one notch, and smaller ones add up to it.
 */
export const NOTCH_PX = 40;

/**
 * The Clicks a wheel event turns a Knob, the Dial or a roller by, one per notch, clockwise (down, for a roller) for the wheel turned down (towards you);
 * `carry` is the part of a notch smaller events have added up so far, handed back for the next event. An event in lines or
 * pages, or of a notch's pixels or more, is one Click whatever its size: browsers differ in how far one notch scrolls.
 */
export function wheelClicks(deltaY: number, deltaMode: number, carry: number): { clicks: number; carry: number } {
  if (deltaY === 0) return { clicks: 0, carry };
  if (deltaMode !== DELTA_PIXEL || Math.abs(deltaY) >= NOTCH_PX) return { clicks: Math.sign(deltaY), carry: 0 };
  const sum = (Math.sign(carry) === Math.sign(deltaY) ? carry : 0) + deltaY; // a change of direction starts again
  const clicks = Math.trunc(sum / NOTCH_PX) || 0; // never -0
  return { clicks, carry: sum - clicks * NOTCH_PX };
}

/**
 * What a key does to a focused Control, other than Space (a press: see Holds): the arrow keys turn a Knob or the Dial one Click
 * (up or right clockwise) and move a Fader by 1; they roll a roller one Click, Up up (`-1`) and Down down (`+1`), and Left and
 * Right do nothing on it; Page Up and Page Down move a Fader by 10, Home to the bottom and End to the
 * top. `at`: the Fader's position now. Undefined when the key does nothing there, or would leave the Fader where it is.
 */
export function keyOperation(part: Part, key: string, at = 0): Operation | undefined {
  if (part.control === "roller") return turn(part, key === "ArrowUp" ? -1 : key === "ArrowDown" ? 1 : 0);
  const step =key === "ArrowUp" || key === "ArrowRight" ? 1 : key === "ArrowDown" || key === "ArrowLeft" ? -1 : 0;
  if (part.control !== "fader") return part.control === "key" ? undefined : turn(part, step);
  const to = key === "PageUp" ? at + 10 : key === "PageDown" ? at - 10 : key === "Home" ? 0 : key === "End" ? 100 : at + step;
  const next = Math.min(100, Math.max(0, to));
  return next === at ? undefined : moveTo(part, next);
}

/** A Fader moved to `at`, 0 to 100. */
export function moveTo(part: { index: number; module?: ModuleName }, at: number): Operation {
  return { control: "fader", index: part.index, at, ...(part.module === undefined ? {} : { module: part.module }) };
}

/**
 * The presses under way, each held by something: a pointer (its pointerId) or a key on a focused Control. A Control is pressed
 * when its first holder takes it and let go when its last lets go, so two fingers on one Key are one press. Each call returns
 * the operations to send, in order.
 */
export class Holds {
  private held = new Map<number | string, Part>();

  /** `by` takes `part` (a Key, a Knob or the Dial). Something `by` held before is let go first. */
  hold(by: number | string, part: Part): Operation[] {
    if (part.control === "fader" || part.control === "roller") return [];
    const before = this.held.get(by);
    if (before && same(before, part)) return [];
    const ops = this.release(by);
    const first = !this.holding(part);
    this.held.set(by, part);
    return first ? [...ops, press(part, true)!] : ops;
  }

  /** `by` lets go of what it holds, if anything. */
  release(by: number | string): Operation[] {
    const part = this.held.get(by);
    if (!part) return [];
    this.held.delete(by);
    return this.holding(part) ? [] : [press(part, false)!];
  }

  /** Everything lets go: the mode changed, the page lost the focus, or the link came back. */
  releaseAll(): Operation[] {
    return [...this.held.keys()].flatMap((by) => this.release(by));
  }

  /** Whether anything holds `part`. */
  holding(part: Part): boolean {
    for (const p of this.held.values()) if (same(p, part)) return true;
    return false;
  }
}

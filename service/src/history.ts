// Undo and redo: two stacks of states, each step the state as it was before a change, with the words that say what the change
// was. The words go with the step from one stack to the other and back. The oldest step goes first once a stack is full.
// In memory only: nothing here is ever written anywhere.
import { UNDO_STEPS } from "./constants";
import type { HistoryState, HistoryStep } from "./messages";

/** What a step says of itself, but for when it was made: its words, and the colour before and after when it changed one. */
export type StepWords = Omit<HistoryStep, "when">;

/**
 * One step on a stack: the state to go to, and the step as Clients are told it. `arrangement`: the step is one that can change
 * the Arrangement (a Placement placed, changed or removed, a Preset load), an Arrangement step; the others are look steps,
 * which never change a Placement. A step keeps its kind from one stack to the other.
 */
interface Entry<T> { state: T; step: HistoryStep; arrangement: boolean }

const stepOf = (words: StepWords, when: number): HistoryStep =>
  ({ text: words.text, ...(words.from === undefined ? {} : { from: words.from }), ...(words.to === undefined ? {} : { to: words.to }), when });

export class History<T> {
  private undos: Entry<T>[] = [];
  private redos: Entry<T>[] = [];

  constructor(private readonly limit = UNDO_STEPS) {}

  /**
   * Remembers `before` as an undo step with those words, made at `now`, and empties redo. With `merge`, and a step already on
   * top: the state, the kind and `when` on top stay, and its words and colours become `words`. `arrangement`: it is an
   * Arrangement step (see Entry).
   */
  record(before: T, words: StepWords, merge = false, now = Date.now(), arrangement = false): void {
    const top = this.undos.at(-1);
    if (merge && top) {
      top.step = stepOf(words, top.step.when);
      return;
    }
    this.push(this.undos, { state: before, step: stepOf(words, now), arrangement });
    this.redos = [];
  }

  /**
   * The state `steps` back, in one move (`current` and the states between become redo steps, each with its step's words);
   * undefined, with nothing moved, when there are fewer than `steps` to undo.
   */
  undo(current: T, steps = 1): T | undefined { return this.move(this.undos, this.redos, current, steps); }

  /** The state `steps` forward, in one move; undefined, with nothing moved, when there are fewer than `steps` to redo. */
  redo(current: T, steps = 1): T | undefined { return this.move(this.redos, this.undos, current, steps); }

  /** The state `steps` undos (or redos) would go to, moving nothing; undefined when there are fewer. */
  peek(which: "undo" | "redo", steps = 1): T | undefined {
    const stack = which === "undo" ? this.undos : this.redos;
    return steps >= 1 && steps <= stack.length ? stack[stack.length - steps].state : undefined;
  }

  /**
   * Every remembered state becomes `map` of itself, and then each step that no longer changes anything goes: one whose state
   * before and state after are `same`. `current`: the state in force, as `map` leaves it. The steps that stay keep their
   * words, their time and their order, and go where they went, but for what `map` took out of the states.
   */
  rewrite(map: (state: T) => T, same: (a: T, b: T) => boolean, current: T): void {
    for (const e of [...this.undos, ...this.redos]) e.state = map(e.state);
    // an undo step leads from its own state to the next one up (the state in force, for the top); a redo step leads to its own
    // state from the one above it on its stack (the state in force, for the top)
    const other = (all: Entry<T>[], i: number) => (i + 1 < all.length ? all[i + 1].state : current);
    this.undos = this.undos.filter((e, i, all) => !same(e.state, other(all, i)));
    this.redos = this.redos.filter((e, i, all) => !same(other(all, i), e.state));
  }

  /**
   * Of the steps that `steps` undos (or redos) would cross, the state of the Arrangement step furthest along the way: for an
   * undo the state before the oldest one crossed, for a redo the state after the last one crossed. Undefined when every step
   * crossed is a look step, or there are fewer than `steps`. Moves nothing.
   */
  arranged(which: "undo" | "redo", steps = 1): T | undefined {
    const stack = which === "undo" ? this.undos : this.redos;
    if (steps < 1 || steps > stack.length) return undefined;
    return stack.slice(stack.length - steps).find((e) => e.arrangement)?.state;
  }

  counts(): { undo: number; redo: number } { return { undo: this.undos.length, redo: this.redos.length }; }

  /** What `history` says: copies, oldest first. The undone steps follow those in force, the next to be redone first. */
  told(): HistoryState {
    const steps = [...this.undos, ...this.redos.toReversed()].map((e) => ({ ...e.step }));
    return { ...this.counts(), at: this.undos.length, steps };
  }

  private move(from: Entry<T>[], to: Entry<T>[], current: T, steps: number): T | undefined {
    if (!Number.isInteger(steps) || steps < 1 || steps > from.length) return undefined;
    for (let i = 0; i < steps; i++) {
      const e = from.pop()!;
      this.push(to, { state: current, step: e.step, arrangement: e.arrangement });
      current = e.state;
    }
    return current;
  }

  private push(stack: Entry<T>[], e: Entry<T>): void {
    stack.push(e);
    if (stack.length > this.limit) stack.shift();
  }
}

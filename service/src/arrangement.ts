import { byPlace, lightPlaceOf, parsePlace, type PlaceName } from "./places";

export type SettingValue = string | number | boolean | { file: string };

/** One Applet running on a set of Places, with its own settings. */
export interface Placement { id: string; applet: string; places: PlaceName[]; settings: Record<string, SettingValue>; pinned: boolean }

/** A sentence for the `bad-value` error. */
export type Refusal = { refused: string };

const copy = (p: Placement): Placement => structuredClone(p);

/** A random id of 8 hex characters. */
function randomId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Keys in index order (by Key module first, should they be on several); the other Places stay where they were given. */
function ordered(places: PlaceName[]): PlaceName[] {
  const keys = places.filter((p) => parsePlace(p)?.kind === "key").sort(byPlace);
  return places.map((p) => (parsePlace(p)?.kind === "key" ? keys.shift()! : p));
}

/** Why `places` cannot be a Placement's Places (none, a name that is no Place, a Place twice), else undefined. */
function malformed(places: PlaceName[]): string | undefined {
  if (!Array.isArray(places) || places.length === 0) return "a Placement needs at least one Place";
  const seen = new Set<string>();
  for (const p of places) {
    if (!parsePlace(p)) return `${String(p)} is not a Place`;
    if (seen.has(p)) return `${p} is listed twice`;
    seen.add(p);
  }
  return undefined;
}

/**
 * Every Placement in force. One Place has one holder: Pinned Placements never overlap each other, and an unpinned one
 * never overlaps another unpinned one. `place` and `change` never make an unpinned Placement overlap a Pinned one; only a
 * restore can, and that Placement is then blocked: kept, but not running, until the pin goes or it moves.
 *
 * An LED is a Place of its own, so a Placement on `knob:0` and another on `knob:0.1` both run: the smaller claim wins that
 * LED. One rule is added to the exact names, and it is the Pin's: a Pinned Placement that lists a Light's Place covers every
 * LED Place of that Light against unpinned Placements. So an unpinned Placement is never placed or moved onto a covered LED,
 * no Placement is pinned (or, pinned, moved) onto a Light while an unpinned one lists an LED of it, and an unpinned Placement
 * a restore puts on a covered LED is blocked. A Pinned Placement on an LED and any Placement on its Light do not conflict.
 */
export class Arrangement {
  private unpinnedList: Placement[] = [];
  private pinnedList: Placement[] = [];
  private seen = new Set<string>(); // every id ever in this Arrangement, so none is given twice

  constructor(private newId: () => string = randomId) {}

  unpinned(): Placement[] { return this.unpinnedList.map(copy); }
  pinned(): Placement[] { return this.pinnedList.map(copy); }
  /** The pinned first. */
  all(): Placement[] { return [...this.pinnedList, ...this.unpinnedList].map(copy); }
  get(id: string): Placement | undefined { const p = this.find(id); return p && copy(p); }

  place(p: Omit<Placement, "id">): Placement | Refusal {
    const bad = malformed(p.places);
    if (bad) return { refused: bad };
    const places = ordered(p.places);
    const held = this.heldBy(places) ?? this.covered(places, p.pinned);
    if (held) return held;
    const placement: Placement = { id: this.fresh(), applet: p.applet, places, settings: structuredClone(p.settings), pinned: p.pinned };
    (p.pinned ? this.pinnedList : this.unpinnedList).push(placement);
    return copy(placement);
  }

  change(id: string, patch: { places?: PlaceName[]; settings?: Record<string, SettingValue> }): Placement | Refusal {
    const p = this.find(id);
    if (!p) return unknown(id);
    let places = p.places;
    if (patch.places) {
      const bad = malformed(patch.places);
      if (bad) return { refused: bad };
      places = ordered(patch.places);
      const added = places.filter((x) => !p.places.includes(x)); // a Place it already lists stays, even where it is blocked
      const held = this.heldBy(added, id) ?? this.covered(added, p.pinned, id);
      if (held) return held;
    }
    p.places = places;
    if (patch.settings) p.settings = structuredClone(patch.settings);
    return copy(p);
  }

  /**
   * Moves a Placement to the Pinned, under a new id. Refused unless every Place is free of other Placements in force, and
   * while an unpinned Placement lists an LED of a Light it lists.
   */
  pin(id: string): Placement | Refusal {
    const p = this.find(id);
    if (!p) return unknown(id);
    if (p.pinned) return { refused: `${p.applet} (${id}) is already pinned` };
    const held = this.heldBy(p.places, id) ?? this.covered(p.places, true, id);
    if (held) return held;
    return this.move(p, true);
  }

  /**
   * Moves a Placement out of the Pinned, under a new id. Refused while an unpinned Placement, blocked or not, wants one of its
   * Places, and while it lists an LED of a Light another Pinned Placement lists.
   */
  unpin(id: string): Placement | Refusal {
    const p = this.find(id);
    if (!p) return unknown(id);
    if (!p.pinned) return { refused: `${p.applet} (${id}) is not pinned` };
    const held = this.heldBy(p.places, id) ?? this.underPin(p.places, id);
    if (held) return held;
    return this.move(p, false);
  }

  remove(id: string): Placement | Refusal {
    const p = this.find(id);
    if (!p) return unknown(id);
    const list = p.pinned ? this.pinnedList : this.unpinnedList;
    list.splice(list.indexOf(p), 1);
    return copy(p);
  }

  /** An unpinned Placement that overlaps a Pinned one, or lists an LED of a Light a Pinned one lists. */
  blocked(id: string): boolean {
    const p = this.find(id);
    return !!p && !p.pinned && p.places.some((x) => {
      const light = lightPlaceOf(x);
      return this.pinnedList.some((q) => q.places.includes(x) || (light !== undefined && q.places.includes(light)));
    });
  }

  /** all() without the blocked. */
  running(): Placement[] { return this.all().filter((p) => !this.blocked(p.id)); }

  /** The Placement in running() that holds this Place. */
  holder(place: PlaceName): Placement | undefined {
    return this.running().find((p) => p.places.includes(place));
  }

  /**
   * Replaces the unpinned set as given. Overlap with the Pinned is allowed (those are blocked); overlap among the unpinned is
   * not. Throws RangeError, changing nothing, for a list `unrestorable` refuses.
   */
  restoreUnpinned(list: Placement[]): void {
    this.restore(list, false);
  }

  /** Replaces the Pinned set. Throws RangeError, changing nothing, when two overlap (or as restoreUnpinned does). */
  restorePinned(list: Placement[]): void {
    this.restore(list, true);
  }

  /**
   * Why restoreUnpinned would refuse this list, as its RangeError says it: a Placement marked pinned, an id twice or one a
   * Pinned Placement has, a Place that is no Place or is listed twice, or two Placements on one Place. Undefined when it would
   * take it. Changes nothing.
   */
  unrestorable(list: Placement[]): string | undefined {
    return this.problem(list, false);
  }

  /** Marks these ids as given, so no new Placement gets one: those a stored Preset holds, say, which a restore may bring back. */
  reserve(ids: Iterable<string>): void {
    for (const id of ids) this.seen.add(id);
  }

  private restore(list: Placement[], pinned: boolean): void {
    const why = this.problem(list, pinned);
    if (why !== undefined) throw new RangeError(why);
    const kept = list.map(copy);
    for (const p of kept) this.seen.add(p.id);
    if (pinned) this.pinnedList = kept; else this.unpinnedList = kept;
  }

  /** Why `list` cannot be the pinned (or unpinned) set beside the other one as it is, or undefined. */
  private problem(list: Placement[], pinned: boolean): string | undefined {
    const others = new Set((pinned ? this.unpinnedList : this.pinnedList).map((p) => p.id));
    const ids = new Set<string>(), held = new Set<string>();
    for (const p of list) {
      const what = `${pinned ? "pinned" : "unpinned"} Placement ${p.applet} (${p.id})`;
      if (p.pinned !== pinned) return `${what} is ${p.pinned ? "" : "not "}marked pinned`;
      if (others.has(p.id)) return `${what} has the id of ${pinned ? "an unpinned" : "a pinned"} Placement`;
      if (ids.has(p.id)) return `${what} repeats an id`;
      ids.add(p.id);
      const bad = malformed(p.places);
      if (bad) return `${what}: ${bad}`;
      for (const x of p.places) {
        if (held.has(x)) return `${what}: ${x} is held by another ${pinned ? "pinned" : "unpinned"} Placement`;
        held.add(x);
      }
    }
    return undefined;
  }

  private find(id: string): Placement | undefined {
    return this.pinnedList.find((p) => p.id === id) ?? this.unpinnedList.find((p) => p.id === id);
  }

  /** The refusal naming the first Placement (other than `except`) that lists one of these Places, if any does. */
  private heldBy(places: PlaceName[], except?: string): Refusal | undefined {
    for (const place of places) {
      const h = [...this.pinnedList, ...this.unpinnedList].find((p) => p.id !== except && p.places.includes(place));
      if (h) return { refused: `${place} is held by ${h.applet} (${h.id})` };
    }
    return undefined;
  }

  /**
   * The Pin's rule for LEDs, for a Placement that is (or is to be) `pinned` or not, on these Places. Unpinned: the refusal
   * naming the first LED Place of these whose Light a Pinned Placement lists, and that Placement. Pinned: the refusal naming
   * the first LED Place an unpinned Placement lists of a Light among these, and that Placement. Undefined when there is none.
   */
  private covered(places: PlaceName[], pinned: boolean, except?: string): Refusal | undefined {
    if (pinned) {
      for (const u of this.unpinnedList) {
        if (u.id === except) continue;
        const led = u.places.find((x) => { const light = lightPlaceOf(x); return light !== undefined && places.includes(light); });
        if (led !== undefined) return { refused: `${led} is held by ${u.applet} (${u.id})` };
      }
      return undefined;
    }
    for (const place of places) {
      const light = lightPlaceOf(place);
      const h = light === undefined ? undefined : this.pinnedList.find((q) => q.id !== except && q.places.includes(light));
      if (h) return { refused: `${place} is held by ${h.applet} (${h.id})` };
    }
    return undefined;
  }

  /**
   * Why a Pinned Placement on these Places cannot be unpinned for the Pin's rule: the refusal naming the first Light among
   * whose LEDs one of these is and that another Pinned Placement lists, and that Placement. The LED is the Placement's own;
   * what stands in the way is the Pin on its Light, so that is what is named, and what to do about it.
   */
  private underPin(places: PlaceName[], except: string): Refusal | undefined {
    for (const place of places) {
      const light = lightPlaceOf(place);
      const h = light === undefined ? undefined : this.pinnedList.find((q) => q.id !== except && q.places.includes(light));
      if (h) return { refused: `${light} is held by ${h.applet} (${h.id}), which is Pinned: unpin it first` };
    }
    return undefined;
  }

  private move(p: Placement, pinned: boolean): Placement {
    this.remove(p.id);
    const moved: Placement = { ...p, id: this.fresh(), pinned };
    (pinned ? this.pinnedList : this.unpinnedList).push(moved);
    return copy(moved);
  }

  private fresh(): string {
    for (let tries = 0; tries < 1000; tries++) {
      const id = this.newId();
      if (!this.seen.has(id)) { this.seen.add(id); return id; }
    }
    throw new Error("no new Placement id to be had");
  }
}

const unknown = (id: string): Refusal => ({ refused: `there is no Placement ${id}` });

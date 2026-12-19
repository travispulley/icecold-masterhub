import { expect, test } from "bun:test";
import { Arrangement, type Placement, type Refusal } from "../src/arrangement";
import type { PlaceName } from "../src/places";

const mk = (applet: string, places: PlaceName[], extra: Partial<Placement> = {}) => ({ applet, places, settings: {}, pinned: false, ...extra });
const ok = (r: Placement | Refusal): Placement => { if ("refused" in r) throw new Error(r.refused); return r; };
const refused = (r: Placement | Refusal): string => { if (!("refused" in r)) throw new Error("not refused"); return r.refused; };
const counter = () => { let n = 0; return () => `id${++n}`; };

test("place gives the Placement an id and keeps it", () => {
  const a = new Arrangement(counter());
  const p = ok(a.place(mk("picture", ["key:0", "key:1"], { settings: { fit: "cover", f: "cover" } })));
  expect(p.id).toBe("id1");
  expect(a.get("id1")).toEqual(p);
  expect(a.unpinned()).toEqual([p]);
  expect(a.pinned()).toEqual([]);
  expect(a.holder("key:1")).toEqual(p);
  expect(a.holder("key:2")).toBeUndefined();
});

test("what the Arrangement gives out is a copy", () => {
  const a = new Arrangement(counter());
  const p = ok(a.place(mk("x", ["key:0"], { settings: { n: 1 } })));
  p.places.push("key:9");
  p.settings.n = 2;
  a.unpinned()[0].places.length = 0;
  a.get(p.id)!.settings.n = 3;
  expect(a.get(p.id)).toEqual({ id: "id1", applet: "x", places: ["key:0"], settings: { n: 1 }, pinned: false });
});

test("a Place has one holder: placing on a held Key is refused and names the holder", () => {
  const a = new Arrangement(counter());
  const first = ok(a.place(mk("picture", ["key:3", "key:4"])));
  const r = refused(a.place(mk("drift", ["key:4", "key:5"])));
  expect(r).toBe(`key:4 is held by picture (${first.id})`);
  expect(a.all()).toHaveLength(1);
});

test("keys are sorted by index, the rest kept as given", () => {
  const a = new Arrangement(counter());
  expect(ok(a.place(mk("x", ["key:5", "knob:2", "key:1", "knob:0", "key:3"]))).places).toEqual(["key:1", "knob:2", "key:3", "knob:0", "key:5"]);
  expect(ok(a.place(mk("y", ["fader:3", "fader:1", "dial"]))).places).toEqual(["fader:3", "fader:1", "dial"]);
});

test("a Placement with no Place, a repeated Place or a name that is no Place is refused", () => {
  const a = new Arrangement(counter());
  expect(refused(a.place(mk("x", [])))).toMatch(/Place/);
  expect(refused(a.place(mk("x", ["key:1", "key:1"])))).toMatch(/key:1/);
  expect(refused(a.place(mk("x", ["key:15" as PlaceName])))).toMatch(/key:15/);
  expect(a.all()).toEqual([]);
});

test("pin gives a new id and the old one is gone", () => {
  const a = new Arrangement(counter());
  const p = ok(a.place(mk("picture", ["key:0"])));
  const q = ok(a.pin(p.id));
  expect(q.id).not.toBe(p.id);
  expect(q.pinned).toBe(true);
  expect(a.get(p.id)).toBeUndefined();
  expect(a.get(q.id)).toEqual(q);
  expect(a.unpinned()).toEqual([]);
  expect(a.pinned()).toEqual([q]);
  expect(refused(a.pin(q.id))).toMatch(/pinned/);
  expect(refused(a.pin("nope"))).toMatch(/nope/);
});

test("all() has the pinned first", () => {
  const a = new Arrangement(counter());
  const u = ok(a.place(mk("u", ["key:0"])));
  const p = ok(a.pin(ok(a.place(mk("p", ["key:1"]))).id));
  expect(a.all().map((x) => x.id)).toEqual([p.id, u.id]);
});

test("a Placement placed pinned is refused a Place any Placement holds, and is not a blocked one", () => {
  const a = new Arrangement(counter());
  const u = ok(a.place(mk("u", ["key:0"])));
  expect(refused(a.place(mk("p", ["key:0", "key:1"], { pinned: true })))).toBe(`key:0 is held by u (${u.id})`);
  const p = ok(a.place(mk("p", ["key:1"], { pinned: true })));
  expect(a.pinned()).toEqual([p]);
  expect(refused(a.place(mk("q", ["key:1"], { pinned: true })))).toBe(`key:1 is held by p (${p.id})`);
  expect(refused(a.place(mk("q", ["key:1"])))).toBe(`key:1 is held by p (${p.id})`);
});

test("pin is refused while another Placement in force lists one of its Places", () => {
  const a = new Arrangement(counter());
  const p = ok(a.pin(ok(a.place(mk("p", ["key:1"]))).id));
  a.restoreUnpinned([{ id: "r1", applet: "r", places: ["key:1", "key:2"], settings: {}, pinned: false }]);
  expect(a.blocked("r1")).toBe(true);
  expect(refused(a.pin("r1"))).toBe(`key:1 is held by p (${p.id})`);
});

test("a restored unpinned list that overlaps a pin is blocked and not in running()", () => {
  const a = new Arrangement(counter());
  a.restorePinned([{ id: "p1", applet: "p", places: ["key:1"], settings: {}, pinned: true }]);
  a.restoreUnpinned([
    { id: "u1", applet: "u", places: ["key:1", "key:2"], settings: {}, pinned: false },
    { id: "u2", applet: "u", places: ["key:5"], settings: {}, pinned: false },
  ]);
  expect(a.blocked("u1")).toBe(true);
  expect(a.blocked("u2")).toBe(false);
  expect(a.blocked("p1")).toBe(false);
  expect(a.blocked("nope")).toBe(false);
  expect(a.running().map((x) => x.id)).toEqual(["p1", "u2"]);
  expect(a.all().map((x) => x.id)).toEqual(["p1", "u1", "u2"]);
  expect(a.holder("key:1")!.id).toBe("p1");
  expect(a.holder("key:2")).toBeUndefined();
  expect(a.holder("key:5")!.id).toBe("u2");
});

test("restoring the pinned set later can block an unpinned Placement, and removing the pin frees it", () => {
  const a = new Arrangement(counter());
  a.restoreUnpinned([{ id: "u1", applet: "u", places: ["key:1"], settings: {}, pinned: false }]);
  expect(a.blocked("u1")).toBe(false);
  a.restorePinned([{ id: "p1", applet: "p", places: ["key:1"], settings: {}, pinned: true }]);
  expect(a.blocked("u1")).toBe(true);
  ok(a.remove("p1"));
  expect(a.blocked("u1")).toBe(false);
  expect(a.holder("key:1")!.id).toBe("u1");
});

test("unpin is refused while an unpinned Placement, blocked or not, lists one of its Places; removing it lets unpin succeed", () => {
  const a = new Arrangement(counter());
  a.restorePinned([{ id: "p1", applet: "p", places: ["key:1", "key:2"], settings: {}, pinned: true }]);
  a.restoreUnpinned([{ id: "u1", applet: "u", places: ["key:2", "key:3"], settings: {}, pinned: false }]);
  expect(refused(a.unpin("p1"))).toBe("key:2 is held by u (u1)");
  expect(a.pinned().map((x) => x.id)).toEqual(["p1"]);
  const gone = ok(a.remove("u1"));
  expect(gone.id).toBe("u1");
  const back = ok(a.unpin("p1"));
  expect(back.id).not.toBe("p1");
  expect(back.pinned).toBe(false);
  expect(a.pinned()).toEqual([]);
  expect(a.unpinned()).toEqual([back]);
  expect(a.get("p1")).toBeUndefined();
  expect(refused(a.unpin(back.id))).toMatch(/not pinned/);
});

test("change moves a Placement onto free Places and refuses held ones", () => {
  const a = new Arrangement(counter());
  const x = ok(a.place(mk("x", ["key:0", "key:1"], { settings: { a: 1 } })));
  const y = ok(a.place(mk("y", ["key:5"])));
  expect(refused(a.change(x.id, { places: ["key:1", "key:5"] }))).toBe(`key:5 is held by y (${y.id})`);
  expect(a.get(x.id)!.places).toEqual(["key:0", "key:1"]);
  const moved = ok(a.change(x.id, { places: ["key:3", "key:2", "key:1"] }));
  expect(moved.id).toBe(x.id);
  expect(moved.places).toEqual(["key:1", "key:2", "key:3"]);
  expect(moved.settings).toEqual({ a: 1 });
  const set = ok(a.change(x.id, { settings: { b: "two" } }));
  expect(set.settings).toEqual({ b: "two" });
  expect(set.places).toEqual(["key:1", "key:2", "key:3"]);
  expect(refused(a.change("nope", {}))).toMatch(/nope/);
  expect(refused(a.change(x.id, { places: [] }))).toMatch(/Place/);
});

test("change cannot take a Place a Pinned Placement holds, but a blocked one can keep what it has, edit its settings and move away", () => {
  const a = new Arrangement(counter());
  a.restorePinned([{ id: "p1", applet: "p", places: ["key:1"], settings: {}, pinned: true }]);
  a.restoreUnpinned([
    { id: "u1", applet: "u", places: ["key:1", "key:2"], settings: {}, pinned: false },
    { id: "u2", applet: "v", places: ["key:7"], settings: {}, pinned: false },
  ]);
  expect(refused(a.change("u2", { places: ["key:7", "key:1"] }))).toBe("key:1 is held by p (p1)");
  expect(ok(a.change("u1", { settings: { s: true } })).settings).toEqual({ s: true });
  expect(a.blocked("u1")).toBe(true);
  expect(ok(a.change("u1", { places: ["key:1", "key:2", "key:3"] })).places).toEqual(["key:1", "key:2", "key:3"]); // keeps key:1, so still blocked
  expect(a.blocked("u1")).toBe(true);
  expect(ok(a.change("u1", { places: ["key:2", "key:3"] })).places).toEqual(["key:2", "key:3"]);
  expect(a.blocked("u1")).toBe(false);
});

test("change on a pinned Placement refuses a Place any other Placement lists", () => {
  const a = new Arrangement(counter());
  const u = ok(a.place(mk("u", ["key:4"])));
  const p = ok(a.place(mk("p", ["key:1"], { pinned: true })));
  expect(refused(a.change(p.id, { places: ["key:1", "key:4"] }))).toBe(`key:4 is held by u (${u.id})`);
  expect(ok(a.change(p.id, { places: ["key:1", "key:2"] })).pinned).toBe(true);
});

test("remove returns the Placement and frees its Places", () => {
  const a = new Arrangement(counter());
  const x = ok(a.place(mk("x", ["key:0"])));
  expect(ok(a.remove(x.id))).toEqual(x);
  expect(a.get(x.id)).toBeUndefined();
  expect(a.holder("key:0")).toBeUndefined();
  expect(refused(a.remove(x.id))).toMatch(new RegExp(x.id));
  ok(a.place(mk("y", ["key:0"])));
});

test("ids never repeat across 1000 places and removes, nor one that was restored", () => {
  const a = new Arrangement();
  a.restoreUnpinned([{ id: "deadbeef", applet: "r", places: ["dial"], settings: {}, pinned: false }]);
  const seen = new Set<string>(["deadbeef"]);
  for (let i = 0; i < 1000; i++) {
    const p = ok(a.place(mk("x", ["key:0"])));
    expect(p.id).toMatch(/^[0-9a-f]{8}$/);
    expect(seen.has(p.id)).toBe(false);
    seen.add(p.id);
    if (i % 3 === 0) { const q = ok(a.pin(p.id)); expect(seen.has(q.id)).toBe(false); seen.add(q.id); ok(a.unpin(q.id)); const r = a.all().find((x) => x.places[0] === "key:0")!; seen.add(r.id); ok(a.remove(r.id)); } else ok(a.remove(p.id));
  }
});

test("an id the generator repeats is skipped", () => {
  const ids = ["a", "a", "b"];
  const a = new Arrangement(() => ids.shift()!);
  expect(ok(a.place(mk("x", ["key:0"]))).id).toBe("a");
  expect(ok(a.place(mk("x", ["key:1"]))).id).toBe("b");
});

test("restorePinned throws RangeError when two overlap, and leaves the Arrangement as it was", () => {
  const a = new Arrangement(counter());
  const p = ok(a.place(mk("p", ["key:9"], { pinned: true })));
  const one = { id: "p1", applet: "p", places: ["key:1", "key:2"] as PlaceName[], settings: {}, pinned: true };
  const two = { id: "p2", applet: "q", places: ["key:2"] as PlaceName[], settings: {}, pinned: true };
  expect(() => a.restorePinned([one, two])).toThrow(RangeError);
  expect(a.pinned()).toEqual([p]);
  expect(() => a.restorePinned([one, { ...two, id: "p1", places: ["key:3"] }])).toThrow(RangeError); // the same id twice
  a.restorePinned([one, { ...two, places: ["key:3"] }]);
  expect(a.pinned().map((x) => x.id)).toEqual(["p1", "p2"]);
});

test("restoreUnpinned refuses a list that is not one: overlap among its own, repeated ids, a pinned flag, or an id a pin has", () => {
  const a = new Arrangement(counter());
  a.restorePinned([{ id: "p1", applet: "p", places: ["key:1"], settings: {}, pinned: true }]);
  const u = (id: string, places: PlaceName[], pinned = false) => ({ id, applet: "u", places, settings: {}, pinned });
  expect(() => a.restoreUnpinned([u("a", ["key:2"]), u("b", ["key:2"])])).toThrow(RangeError);
  expect(() => a.restoreUnpinned([u("a", ["key:2"]), u("a", ["key:3"])])).toThrow(RangeError);
  expect(() => a.restoreUnpinned([u("a", ["key:2"], true)])).toThrow(RangeError);
  expect(() => a.restoreUnpinned([u("p1", ["key:2"])])).toThrow(RangeError);
  expect(a.unpinned()).toEqual([]);
});

test("a reserved id is never given, as a restored one is not, and reserving places nothing", () => {
  const ids = ["a", "b", "c"];
  const a = new Arrangement(() => ids.shift()!);
  a.reserve(["a", "b"]);
  expect(a.all()).toEqual([]);
  expect(ok(a.place(mk("x", ["key:0"]))).id).toBe("c");
});

test("unrestorable says why restoreUnpinned would refuse a list, and changes nothing", () => {
  const a = new Arrangement(counter());
  a.restorePinned([{ id: "p1", applet: "p", places: ["key:1"], settings: {}, pinned: true }]);
  const u = ok(a.place(mk("u", ["key:5"])));
  const one = (id: string, places: PlaceName[]): Placement => ({ id, applet: "u", places, settings: {}, pinned: false });
  expect(a.unrestorable([one("p1", ["key:2"])])).toBe("unpinned Placement u (p1) has the id of a pinned Placement");
  expect(a.unrestorable([one("a", ["key:2"]), one("b", ["key:2"])])).toBe("unpinned Placement u (b): key:2 is held by another unpinned Placement");
  expect(a.unrestorable([one("a", ["key:2"]), one("a", ["key:3"])])).toBe("unpinned Placement u (a) repeats an id");
  expect(a.unrestorable([one("a", ["key:1"])])).toBeUndefined(); // overlapping a pin is no reason: that one is blocked
  expect(a.unpinned()).toEqual([u]);
  expect(() => a.restoreUnpinned([one("p1", ["key:2"])])).toThrow(new RangeError("unpinned Placement u (p1) has the id of a pinned Placement"));
});

test("restore copies what it is given", () => {
  const a = new Arrangement(counter());
  const list: Placement[] = [{ id: "u1", applet: "u", places: ["key:2"], settings: { n: 1 }, pinned: false }];
  a.restoreUnpinned(list);
  list[0].places.push("key:3");
  list[0].settings.n = 2;
  expect(a.get("u1")!.places).toEqual(["key:2"]);
  expect(a.get("u1")!.settings).toEqual({ n: 1 });
});

test("restoreUnpinned replaces the whole unpinned set and keeps the pinned", () => {
  const a = new Arrangement(counter());
  const p = ok(a.place(mk("p", ["key:0"], { pinned: true })));
  ok(a.place(mk("old", ["key:5"])));
  a.restoreUnpinned([{ id: "n1", applet: "new", places: ["key:6"], settings: {}, pinned: false }]);
  expect(a.unpinned().map((x) => x.id)).toEqual(["n1"]);
  expect(a.pinned()).toEqual([p]);
});

// --- LED Places: the smaller claim wins, and a Pin holds ---

const un = (applet: string, places: PlaceName[]) => mk(applet, places);
const pin = (applet: string, places: PlaceName[]) => mk(applet, places, { pinned: true });

test("the smaller claim wins among the unpinned", () => {
  const a = new Arrangement(); const ring = ok(a.place(un("ring", ["knob:0"]))); const one = ok(a.place(un("one", ["knob:0.1"])));
  expect(a.running().map((x) => x.id)).toEqual([ring.id, one.id]);
  expect(a.holder("knob:0")?.id).toBe(ring.id);
  expect(a.holder("knob:0.1")?.id).toBe(one.id);
  expect(a.holder("knob:0.2")).toBeUndefined();
  expect(a.place(un("two", ["knob:0.1"]))).toEqual({ refused: `knob:0.1 is held by one (${one.id})` });
});

test("a Pin holds", () => {
  const a = new Arrangement(); const ring = ok(a.place(pin("ring", ["knob:0"])));
  expect(a.place(un("one", ["knob:0.1"]))).toEqual({ refused: `knob:0.1 is held by ring (${ring.id})` });
  expect("refused" in a.place(un("other", ["knob:1.1"]))).toBe(false);           // another Light
  expect("refused" in a.place(pin("pinned-one", ["knob:0.1"]))).toBe(false);      // a Pinned LED on a Pinned Light: the person's own choice
  const free = ok(a.place(un("free", ["key:0"])));
  expect(a.change(free.id, { places: ["key:0", "knob:0.2"] })).toEqual({ refused: `knob:0.2 is held by ring (${ring.id})` });
  expect(a.get(free.id)!.places).toEqual(["key:0"]);
});

test("pinning a Light's holder is refused while an unpinned Placement has one of its LEDs", () => {
  const a = new Arrangement(); const ring = ok(a.place(un("ring", ["knob:0"]))); const one = ok(a.place(un("one", ["knob:0.1"])));
  expect(a.pin(ring.id)).toEqual({ refused: `knob:0.1 is held by one (${one.id})` });
  expect(a.get(ring.id)?.pinned).toBe(false);
  // and a Pinned Placement is not put on, or moved onto, a Light while an unpinned one has one of its LEDs
  ok(a.remove(ring.id));
  expect(a.place(pin("late", ["knob:0", "key:0"]))).toEqual({ refused: `knob:0.1 is held by one (${one.id})` });
  const late = ok(a.place(pin("late", ["key:0"])));
  expect(a.change(late.id, { places: ["key:0", "knob:0"] })).toEqual({ refused: `knob:0.1 is held by one (${one.id})` });
  ok(a.remove(one.id));
  expect("refused" in a.change(late.id, { places: ["key:0", "knob:0"] })).toBe(false);
});

test("a restore that puts an LED under a Pinned Light is blocked, and runs once the Pin goes", () => {
  const a = new Arrangement(); const ring = ok(a.place(pin("ring", ["knob:0"])));
  a.restoreUnpinned([{ id: "aaaaaaaa", applet: "one", places: ["knob:0.1"], settings: {}, pinned: false }]);
  expect(a.blocked("aaaaaaaa")).toBe(true);
  expect(a.holder("knob:0.1")).toBeUndefined();
  expect(a.holder("knob:0")?.id).toBe(ring.id);
  expect(a.running().map((x) => x.id)).toEqual([ring.id]);
  const moved = ok(a.unpin(ring.id)); // not refused: among the unpinned, a Light and its LED do not conflict
  expect(a.blocked("aaaaaaaa")).toBe(false);
  expect(a.running().map((x) => x.id).sort()).toEqual(["aaaaaaaa", moved.id].sort());
});

test("a blocked Placement that lists a covered LED keeps it through a change of its other Places", () => {
  const a = new Arrangement(); ok(a.place(pin("ring", ["knob:0"])));
  a.restoreUnpinned([{ id: "aaaaaaaa", applet: "one", places: ["knob:0.1"], settings: {}, pinned: false }]);
  expect("refused" in a.change("aaaaaaaa", { places: ["knob:0.1", "key:3"] })).toBe(false); // a Place it already lists stays, even where it is blocked
  expect(a.blocked("aaaaaaaa")).toBe(true);
  expect("refused" in a.change("aaaaaaaa", { places: ["key:3"] })).toBe(false);
  expect(a.blocked("aaaaaaaa")).toBe(false);
});

test("a Pinned LED and an unpinned Light both run", () => {
  const a = new Arrangement(); const one = ok(a.place(pin("one", ["knob:0.1"]))); const ring = ok(a.place(un("ring", ["knob:0"])));
  expect(a.blocked(ring.id)).toBe(false);
  expect(a.running().map((x) => x.id)).toEqual([one.id, ring.id]);
  expect(a.place(un("two", ["knob:0.1"]))).toEqual({ refused: `knob:0.1 is held by one (${one.id})` }); // exact names, as on any Place
});

test("unpinning an LED's holder is refused while a Pinned Placement holds its Light", () => {
  const a = new Arrangement(); const ring = ok(a.place(pin("ring", ["knob:0"]))); const one = ok(a.place(pin("one", ["knob:0.1"])));
  expect(a.unpin(one.id)).toEqual({ refused: `knob:0 is held by ring (${ring.id}), which is Pinned: unpin it first` }); // it names the Light and its Pinned holder, not the Placement's own LED
  expect("refused" in a.unpin(ring.id)).toBe(false);
  expect("refused" in a.unpin(one.id)).toBe(false);
});

// Module names, and which Module has which: the first Module of a kind is named by its kind, the next `key2`; a bound name is
// never taken by another Module; and a Module's Base and pad are read from the USB ports last seen.
import { expect, test } from "bun:test";
import { byName, kindOf, Modules, nameOf, numberOf, spoken } from "../src/modules";

test("a Module name is a kind, or a kind and a number from 2 up", () => {
  expect(["base", "key", "key2", "fader10", "dial9999", "roller", "roller2"].map(kindOf)).toEqual(["base", "key", "key", "fader", "dial", "roller", "roller"]);
  for (const no of ["", "key1", "key0", "key02", "Key", "keys", "wheel", "key:2", "key 2", "key99999", 3, null]) expect(kindOf(no)).toBeUndefined();
  expect([numberOf("knob"), numberOf("knob7")]).toEqual([1, 7]);
  expect([nameOf("dial", 1), nameOf("dial", 3)]).toEqual(["dial", "dial3"]);
  expect(["roller2", "dial", "key10", "base2", "key2", "roller", "fader", "base", "key"].sort(byName)).toEqual(["base", "base2", "key", "key2", "key10", "fader", "dial", "roller", "roller2"]);
  expect([spoken("base"), spoken("dial"), spoken("fader2"), spoken("roller"), spoken("roller2")]).toEqual(["the Base", "the Dial module", "the Fader module fader2", "the Roller module", "the Roller module roller2"]);
});

test("the six kind names always exist; a serial is bound to the lowest free name of its kind, and keeps it", () => {
  const m = new Modules();
  expect(m.names()).toEqual(["base", "key", "fader", "knob", "dial", "roller"]);
  expect(m.binding("key")).toBeNull();
  expect(m.binding("key2")).toBeUndefined();
  expect(m.claim("key", "A", "1-1.1.1.1")).toEqual({ name: "key", changed: true });
  expect(m.claim("key", "B", "1-1.1.1.2")).toEqual({ name: "key2", changed: true });
  expect(m.claim("key", "A", "1-1.1.1.1")).toEqual({ name: "key", changed: false }); // seen again where it was: nothing to keep
  expect(m.claim("key", "B", "1-1.1.1.3")).toEqual({ name: "key2", changed: true }); // moved: its port is kept
  expect(m.claim("fader", "A", null)).toEqual({ name: "fader", changed: true }); // a serial is its kind's own
  expect(m.names()).toEqual(["base", "key", "key2", "fader", "knob", "dial", "roller"]);
  expect(m.bindings()).toEqual({ key: { serial: "A", port: "1-1.1.1.1" }, key2: { serial: "B", port: "1-1.1.1.3" }, fader: { serial: "A", port: null } });
  // What is kept comes back as it was, and a new Module takes no name that is bound, whether or not its Module is there.
  const again = new Modules(m.bindings());
  expect(again.claim("key", "C", null).name).toBe("key3");
  expect(again.claim("key", "B", null)).toEqual({ name: "key2", changed: false }); // a Transport that cannot tell the port keeps the one last seen
  expect(again.binding("key2")).toEqual({ serial: "B", port: "1-1.1.1.3" });
});

test("forgetting frees a name: a kind name stays, unbound, and a later one goes; the next new Module takes the lowest free name", () => {
  const m = new Modules();
  for (const serial of ["A", "B", "C"]) m.claim("dial", serial, null);
  m.forget("dial2");
  expect(m.names()).toEqual(["base", "key", "fader", "knob", "dial", "dial3", "roller"]);
  expect(m.known("dial2")).toBe(false);
  expect(m.claim("dial", "D", null).name).toBe("dial2");
  m.forget("dial");
  expect(m.binding("dial")).toBeNull();
  expect(m.claim("dial", "A", null).name).toBe("dial"); // forgotten, it is a Module never seen
});

test("two names of one kind change hands, and nothing else does", () => {
  const m = new Modules();
  m.claim("knob", "A", "1-1.1.1.1");
  m.claim("knob", "B", "1-2.1.1.1");
  m.swap("knob", "knob2");
  expect(m.bindings()).toEqual({ knob: { serial: "B", port: "1-2.1.1.1" }, knob2: { serial: "A", port: "1-1.1.1.1" } });
  expect(m.claim("knob", "A", "1-1.1.1.1")).toEqual({ name: "knob2", changed: false });
  expect(() => m.swap("knob", "dial")).toThrow();
  expect(() => m.swap("knob", "knob9")).toThrow();
});

test("a Module with no serial is bound by its port; on a port no name is bound to, it takes the one port-bound name of its kind that is not attached", () => {
  const m = new Modules();
  const attached = new Set<string>();
  /** A Module of that kind with no serial is seen on that port, and is attached from then on. */
  const seen = (kind: "key" | "fader" | "knob", port: string | null) => {
    const r = m.claim(kind, "", port, (name) => attached.has(name));
    attached.add(r.name);
    return r;
  };
  expect(seen("fader", "3-4.1.1.2")).toEqual({ name: "fader", changed: true });
  // Another on another port while the first is attached is another Module.
  expect(seen("fader", "3-4.1.2.1")).toEqual({ name: "fader2", changed: true });
  // Replugged where it was, it is the same one, with nothing to keep.
  attached.delete("fader");
  expect(seen("fader", "3-4.1.1.2")).toEqual({ name: "fader", changed: false });
  // Moved to a port no name is bound to (another pad, or the bus was numbered afresh at boot): it is the only port-bound
  // Fader module that is out, so it keeps its name, and the name's port moves with it.
  attached.delete("fader");
  expect(seen("fader", "5-1.1.1.2")).toEqual({ name: "fader", changed: true });
  expect(m.binding("fader")).toEqual({ serial: null, port: "5-1.1.1.2" });
  expect(m.nameFor("fader", "", "3-4.1.1.2")).toBeUndefined();
  // With two out, nothing says which of them it is: it is named afresh, and both keep what they had.
  attached.clear();
  expect(seen("fader", "6-1.1.1.1")).toEqual({ name: "fader3", changed: true });
  expect(m.bindings()).toEqual({ fader: { serial: null, port: "5-1.1.1.2" }, fader2: { serial: null, port: "3-4.1.2.1" }, fader3: { serial: null, port: "6-1.1.1.1" } });
  // With none out it is named afresh too, and a name bound to a serial is never taken this way, out or not.
  expect(m.claim("key", "K", "3-4.1.1.3")).toEqual({ name: "key", changed: true });
  expect(seen("key", "3-4.1.1.4")).toEqual({ name: "key2", changed: true });
  expect(seen("key", "3-4.1.3.1")).toEqual({ name: "key3", changed: true });
  expect(m.binding("key")).toEqual({ serial: "K", port: "3-4.1.1.3" });
  // A Module with a serial never takes a port-bound name either, though that name's Module is out.
  attached.clear();
  expect(m.claim("key", "L", "3-4.1.1.4", () => false).name).toBe("key4");
  // With neither serial nor port there is nothing to tell two apart by: one such Module of a kind has a name.
  expect(seen("knob", null).name).toBe("knob");
  expect(m.nameFor("knob", "", null)).toBe("knob");
  attached.clear();
  expect(seen("knob", null)).toEqual({ name: "knob", changed: false });
  // Once its port can be told it is still that one, the only port-bound Knob module out, and the port is kept.
  attached.clear();
  expect(seen("knob", "3-4.1.2.2")).toEqual({ name: "knob", changed: true });
  expect(m.binding("knob")).toEqual({ serial: null, port: "3-4.1.2.2" });
});

test("a Module is on the Base whose top hub its port lies under, three ports above that Base's own; its pad is the rest of its port", () => {
  const m = new Modules();
  m.claim("key", "K", "3-4.1.1.3");
  expect(m.seat("key")).toEqual({ hub: null, pad: null }); // no Base seen yet
  m.claim("base", "B1", "3-4.1.4.4");
  m.claim("base", "B2", "3-5.1.4.4");
  m.claim("dial", "D", "3-5.1.2.1");
  expect(m.seat("key")).toEqual({ hub: "base", pad: "1.1.3" });
  expect(m.seat("dial")).toEqual({ hub: "base2", pad: "1.2.1" });
  expect(m.seat("base2")).toEqual({ hub: "base2", pad: "1.4.4" }); // a Base is on itself
  expect(m.seat("fader")).toEqual({ hub: null, pad: null }); // unbound
  // `3-41…` is not under `3-4`, and a Base on a port too short to have a top hub groups nothing.
  m.claim("knob", "N", "3-41.1.1.1");
  expect(m.seat("knob")).toEqual({ hub: null, pad: null });
  m.claim("base", "B3", "2-1.4");
  expect(m.seat("base3")).toEqual({ hub: null, pad: null });
  // A MasterHub plugged into another's port: its Modules are on the nearer Base.
  m.claim("base", "B4", "3-4.2.1.1.4.4");
  m.claim("fader", "F", "3-4.2.1.1.1.2");
  expect(m.seat("fader")).toEqual({ hub: "base4", pad: "1.1.2" });
  // A Module seen where another was last seen has taken its place there.
  m.claim("key", "K2", "3-4.1.1.3");
  expect(m.seat("key")).toEqual({ hub: null, pad: null });
  expect(m.seat("key2")).toEqual({ hub: "base", pad: "1.1.3" });
});

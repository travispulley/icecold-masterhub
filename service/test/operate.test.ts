// Operating a simulated MasterHub from the Bench, pure: which parts are Controls, what a press, a Fader drag, the wheel and the
// keys send, and presses let go exactly once.
import { expect, test } from "bun:test";
import { DELTA_LINE, DELTA_PAGE, DELTA_PIXEL, Holds, keyOperation, moduleOf, moveTo, NOTCH_PX, partOf, press, turn, wheelClicks } from "../bench/operate";

test("a Key, a Fader, a Knob and the Dial are Controls; a Module's title and the Base are not", () => {
  expect(partOf("key:7")).toEqual({ control: "key", index: 7 });
  expect(partOf("fader:4")).toEqual({ control: "fader", index: 4 });
  expect(partOf("knob:2")).toEqual({ control: "knob", index: 2 });
  expect(partOf("dial")).toEqual({ control: "dial" });
  for (const sel of ["base", "keymod", "knobmod", "fadermod", "key:15", "", undefined]) expect(partOf(sel)).toBeUndefined();
});

test("a press and its release, and a turn, as simulate operations", () => {
  expect(press({ control: "key", index: 3 }, true)).toEqual({ control: "key", index: 3, down: true });
  expect(press({ control: "knob", index: 1 }, false)).toEqual({ control: "knob", index: 1, down: false });
  expect(press({ control: "dial" }, true)).toEqual({ control: "dial", down: true });
  expect(press({ control: "fader", index: 0 }, true)).toBeUndefined();
  expect(turn({ control: "knob", index: 2 }, -3)).toEqual({ control: "knob", index: 2, clicks: -3 });
  expect(turn({ control: "dial" }, 1)).toEqual({ control: "dial", clicks: 1 });
  expect(turn({ control: "dial" }, 0)).toBeUndefined();
  expect(turn({ control: "key", index: 0 }, 1)).toBeUndefined();
});

test("the wheel turns one Click per notch, clockwise for the wheel turned down; a touchpad's small steps add up", () => {
  expect(wheelClicks(100, DELTA_PIXEL, 0)).toEqual({ clicks: 1, carry: 0 }); // a notch in Chromium
  expect(wheelClicks(-53, DELTA_PIXEL, 0)).toEqual({ clicks: -1, carry: 0 }); // one in Firefox, up: counter-clockwise
  expect(wheelClicks(3, DELTA_LINE, 0)).toEqual({ clicks: 1, carry: 0 });
  expect(wheelClicks(-1, DELTA_PAGE, 0)).toEqual({ clicks: -1, carry: 0 });
  let carry = 0, clicks = 0;
  for (let i = 0; i < 10; i++) {
    const r = wheelClicks(12, DELTA_PIXEL, carry);
    clicks += r.clicks;
    carry = r.carry;
  }
  expect(clicks).toBe(Math.floor((10 * 12) / NOTCH_PX)); // 120 px of small steps: three Clicks
  expect(carry).toBe(120 - 3 * NOTCH_PX);
  expect(wheelClicks(-12, DELTA_PIXEL, 30)).toEqual({ clicks: 0, carry: -12 }); // turned back: the carry starts again
  expect(wheelClicks(0, DELTA_PIXEL, 30)).toEqual({ clicks: 0, carry: 30 });
});

test("the keys: arrows turn a Knob or the Dial and move a Fader, Page Up and Down by 10, Home and End to the ends", () => {
  expect(keyOperation({ control: "knob", index: 0 }, "ArrowUp")).toEqual({ control: "knob", index: 0, clicks: 1 });
  expect(keyOperation({ control: "knob", index: 0 }, "ArrowRight")).toEqual({ control: "knob", index: 0, clicks: 1 });
  expect(keyOperation({ control: "dial" }, "ArrowDown")).toEqual({ control: "dial", clicks: -1 });
  expect(keyOperation({ control: "dial" }, "ArrowLeft")).toEqual({ control: "dial", clicks: -1 });
  expect(keyOperation({ control: "dial" }, "PageUp")).toBeUndefined();
  expect(keyOperation({ control: "key", index: 3 }, "ArrowUp")).toBeUndefined();
  const f = { control: "fader", index: 2 } as const;
  expect(keyOperation(f, "ArrowUp", 50)).toEqual({ control: "fader", index: 2, at: 51 });
  expect(keyOperation(f, "ArrowLeft", 50)).toEqual({ control: "fader", index: 2, at: 49 });
  expect(keyOperation(f, "PageUp", 95)).toEqual({ control: "fader", index: 2, at: 100 });
  expect(keyOperation(f, "PageDown", 50)).toEqual({ control: "fader", index: 2, at: 40 });
  expect(keyOperation(f, "Home", 50)).toEqual({ control: "fader", index: 2, at: 0 });
  expect(keyOperation(f, "End", 50)).toEqual({ control: "fader", index: 2, at: 100 });
  expect(keyOperation(f, "ArrowUp", 100)).toBeUndefined(); // at the top already
  expect(keyOperation(f, "a", 50)).toBeUndefined();
});

test("the arrows on a Fader are a slider's, however the Bench draws it (on its side, upside down): up and right raise it, down and left lower it", () => {
  // The page hands keyOperation the key as it is, whatever the Fader's drawn turn, as ARIA's slider pattern has it.
  const f = { control: "fader", index: 0 } as const;
  expect(["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft"].map((k) => keyOperation(f, k, 50))).toEqual([51, 51, 49, 49].map((at) => ({ control: "fader", index: 0, at })));
});

test("a press is held by its pointer and let go once, on up, leave or cancel; a second release does nothing", () => {
  const h = new Holds();
  expect(h.hold(1, { control: "key", index: 3 })).toEqual([{ control: "key", index: 3, down: true }]);
  expect(h.hold(1, { control: "key", index: 3 })).toEqual([]); // the same pointer again
  expect(h.release(1)).toEqual([{ control: "key", index: 3, down: false }]);
  expect(h.release(1)).toEqual([]); // pointerleave after pointerup
  expect(h.hold(1, { control: "fader", index: 0 })).toEqual([]); // a Fader is dragged, not pressed
});

test("two holders of one Control are one press, let go when the last lets go", () => {
  const h = new Holds();
  expect(h.hold(1, { control: "dial" })).toEqual([{ control: "dial", down: true }]);
  expect(h.hold("key dial", { control: "dial" })).toEqual([]);
  expect(h.release(1)).toEqual([]);
  expect(h.holding({ control: "dial" })).toBe(true);
  expect(h.release("key dial")).toEqual([{ control: "dial", down: false }]);
});

test("a pointer that takes another Control lets go of the first; letting go of everything releases each once", () => {
  const h = new Holds();
  h.hold(1, { control: "key", index: 0 });
  expect(h.hold(1, { control: "knob", index: 2 })).toEqual([{ control: "key", index: 0, down: false }, { control: "knob", index: 2, down: true }]);
  h.hold(2, { control: "key", index: 14 });
  h.hold(3, { control: "key", index: 14 });
  expect(h.releaseAll()).toEqual([{ control: "knob", index: 2, down: false }, { control: "key", index: 14, down: false }]);
  expect(h.releaseAll()).toEqual([]);
});

test("a Control on a later Module of its kind says which Module; on the first it says nothing, as a simulate message may", () => {
  expect(partOf("key2:7")).toEqual({ control: "key", index: 7, module: "key2" });
  expect(partOf("fader3:0")).toEqual({ control: "fader", index: 0, module: "fader3" });
  expect(partOf("dial2")).toEqual({ control: "dial", module: "dial2" });
  expect("module" in partOf("key:7")!).toBe(false);
  expect([moduleOf(partOf("knob:1")!), moduleOf(partOf("knob4:1")!), moduleOf(partOf("dial")!)]).toEqual(["knob", "knob4", "dial"]);
  for (const sel of ["base2", "key2mod", "fader2:5", "key1:0"]) expect(partOf(sel)).toBeUndefined();
});

test("every operation is on its Control's own Module: a press, a turn, a Fader moved by the pointer or the keys", () => {
  expect(press(partOf("key2:3")!, true)).toEqual({ control: "key", index: 3, down: true, module: "key2" });
  expect(press(partOf("knob2:1")!, false)).toEqual({ control: "knob", index: 1, down: false, module: "knob2" });
  expect(press(partOf("dial3")!, true)).toEqual({ control: "dial", down: true, module: "dial3" });
  expect(turn(partOf("knob2:0")!, -2)).toEqual({ control: "knob", index: 0, clicks: -2, module: "knob2" });
  expect(turn(partOf("dial2")!, 1)).toEqual({ control: "dial", clicks: 1, module: "dial2" });
  expect(keyOperation(partOf("dial2")!, "ArrowDown")).toEqual({ control: "dial", clicks: -1, module: "dial2" });
  expect(keyOperation(partOf("fader2:4")!, "PageUp", 50)).toEqual({ control: "fader", index: 4, at: 60, module: "fader2" });
  expect(moveTo({ index: 4, module: "fader2" }, 33)).toEqual({ control: "fader", index: 4, at: 33, module: "fader2" });
  expect(moveTo({ index: 4 }, 33)).toEqual({ control: "fader", index: 4, at: 33 });
});

test("the same Key on two Key modules is two presses, each let go on its own", () => {
  const h = new Holds();
  expect(h.hold(1, partOf("key:3")!)).toEqual([{ control: "key", index: 3, down: true }]);
  expect(h.hold(2, partOf("key2:3")!)).toEqual([{ control: "key", index: 3, down: true, module: "key2" }]);
  expect(h.holding(partOf("key2:3")!)).toBe(true);
  expect(h.release(1)).toEqual([{ control: "key", index: 3, down: false }]);
  expect(h.holding(partOf("key:3")!)).toBe(false);
  expect(h.holding(partOf("key2:3")!)).toBe(true);
  expect(h.releaseAll()).toEqual([{ control: "key", index: 3, down: false, module: "key2" }]);
});

test("the wheel over a roller is a simulate turn: the direction that gives a Knob +1 gives a roller +1 (down), the other -1", () => {
  const roller = { control: "roller", index: 1, module: "roller" } as const;
  expect(partOf("roller:1")).toEqual({ control: "roller", index: 1 });
  expect(partOf("roller2:0")).toEqual({ control: "roller", index: 0, module: "roller2" });
  expect(["rollermod", "roller:2", "roller1:0"].map(partOf)).toEqual([undefined, undefined, undefined]);
  // the same wheel events a Knob turns clockwise by (down) and counter-clockwise by (up)
  const down = wheelClicks(100, DELTA_PIXEL, 0).clicks, up = wheelClicks(-100, DELTA_PIXEL, 0).clicks;
  expect(turn({ control: "knob", index: 1 }, down)).toEqual({ control: "knob", index: 1, clicks: 1 });
  expect(turn(roller, down)).toEqual({ control: "roller", index: 1, clicks: 1, module: "roller" });
  expect(turn(roller, up)).toEqual({ control: "roller", index: 1, clicks: -1, module: "roller" });
  expect(turn(roller, 0)).toBeUndefined();
  expect(turn(partOf("roller2:0")!, 1)).toEqual({ control: "roller", index: 0, clicks: 1, module: "roller2" }); // a later Module says which
  expect(turn(partOf("roller:0")!, 1)).toEqual({ control: "roller", index: 0, clicks: 1 }); // the first says nothing, as for the others
});

test("the arrow keys over a roller roll it up and down: ArrowUp -1 (up), ArrowDown +1 (down); left, right and the rest do nothing", () => {
  const roller = { control: "roller", index: 1, module: "roller" } as const;
  expect(keyOperation(roller, "ArrowUp")).toEqual({ control: "roller", index: 1, clicks: -1, module: "roller" });
  expect(keyOperation(roller, "ArrowDown")).toEqual({ control: "roller", index: 1, clicks: 1, module: "roller" });
  for (const key of ["ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", " ", "a"]) expect(keyOperation(roller, key)).toBeUndefined();
  // the Knob keeps its arrows: up and right clockwise, down and left counter-clockwise
  for (const [key, clicks] of [["ArrowUp", 1], ["ArrowRight", 1], ["ArrowDown", -1], ["ArrowLeft", -1]] as const)
    expect(keyOperation({ control: "knob", index: 1 }, key)).toEqual({ control: "knob", index: 1, clicks });
});

test("a pointer press on a roller builds nothing: a roller has no press", () => {
  const roller = { control: "roller", index: 0 } as const;
  expect(press(roller, true)).toBeUndefined();
  expect(press(roller, false)).toBeUndefined();
  const holds = new Holds();
  expect(holds.hold(7, roller)).toEqual([]);
  expect(holds.holding(roller)).toBe(false);
  expect(holds.release(7)).toEqual([]);
  expect(holds.releaseAll()).toEqual([]);
});

test("the Bench's \"Add a Module\" menu offers every kind but the Base, the Roller module after the Dial module", async () => {
  const html = await Bun.file(new URL("../bench/index.html", import.meta.url)).text();
  const menu = html.match(/<select id="add-module"[^>]*>([\s\S]*?)<\/select>/)?.[1] ?? "";
  const values = [...menu.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]);
  expect(values).toEqual(["", "key", "fader", "knob", "dial", "roller"]);
});

// Arranging in the Bench, pure: which Places a pick can take, what is wrong with it, the Placement inspector's form and its
// colour edits, who else lists a Placement's Places, a pin or unpin seen from another Client, and settings sent but not yet
// answered.
import { expect, test } from "bun:test";
import type { AppletInfo } from "../src/applets/definitions";
import type { PlacementInfo } from "../src/messages";
import { fits, type PlaceName } from "../src/places";
import {
  appletSections, canTake, EXAMPLES_HEADING, EXAMPLES_HINT, formFields, movedByPin, nextSettings, problem, settingEdits, settingsAnswered, settingsSent,
  sharing, toggle, withSetting, type Picking, type Unanswered,
} from "../bench/arrange";
import { initial, type Mirror } from "../bench/mirror";

const PICTURE: AppletInfo = {
  applet: "picture", name: "Picture", description: "One picture across its Keys.",
  places: { keys: { min: 1, max: 15, shape: "block" } },
  settings: { picture: { type: "picture", label: "Picture" }, pressed: { type: "picture", label: "While pressed" } },
  builtin: true, example: false,
};

const info = (placement: string, places: PlaceName[], more: Partial<PlacementInfo> = {}): PlacementInfo =>
  ({ placement, applet: "solid", places, settings: {}, pinned: false, state: "running", error: null, ...more });

/** A Mirror whose Arrangement is these Placements, the Pinned first as the Service lists them. */
const withPlacements = (...placements: PlacementInfo[]): Mirror => ({ ...initial(), placements });

test("Picture: a held Key and a Fader cannot be taken, a free Key can", () => {
  const m = withPlacements(info("aaaa0001", ["key:7"]));
  const pick: Picking = { applet: PICTURE, picked: [] };
  expect(canTake(m, pick, "key:7")).toBe(false);
  expect(canTake(m, pick, "fader:0")).toBe(false);
  expect(canTake(m, pick, "dial")).toBe(false);
  expect(canTake(m, pick, "key:0")).toBe(true);
});

test("a Place a blocked Placement lists is not free, though nothing holds it", () => {
  const m = withPlacements(info("aaaa0002", ["dial"], { pinned: true }), info("aaaa0001", ["dial", "key:3"], { state: "blocked", error: "dial is held by the pinned solid (aaaa0002)" }));
  expect(canTake(m, { applet: PICTURE, picked: [] }, "key:3")).toBe(false);
});

test("problem is the fits sentence, and undefined when the Places fit", () => {
  const two = (a: PlaceName, b: PlaceName): Picking => ({ applet: PICTURE, picked: [a, b] });
  expect(problem(two("key:0", "key:6"))).toBe(fits(PICTURE.places, ["key:0", "key:6"])!);
  expect(problem(two("key:0", "key:6"))).toBe("its Keys must make a filled rectangle");
  expect(problem(two("key:0", "key:1"))).toBeUndefined();
  expect(problem({ applet: PICTURE, picked: [] })).toBe("it needs at least one Place");
});

test("an Applet that takes one Key cannot take a second; the one picked stays takeable, so it can be let go", () => {
  const one: AppletInfo = { ...PICTURE, places: { keys: { min: 1, max: 1 }, base: "optional" } };
  const m = withPlacements();
  const pick: Picking = { applet: one, picked: ["key:0"] };
  expect(canTake(m, pick, "key:1")).toBe(false);
  expect(canTake(m, pick, "key:0")).toBe(true);
  expect(canTake(m, pick, "base")).toBe(true);
  expect(canTake(m, { applet: one, picked: ["key:0", "base"] }, "base")).toBe(true);
});

test("the Dial and the Base: taken when the Applet says true or optional, never when it says false or nothing", () => {
  const m = withPlacements();
  const spec = (places: AppletInfo["places"]): Picking => ({ applet: { ...PICTURE, places }, picked: [] });
  expect(canTake(m, spec({ dial: true }), "dial")).toBe(true);
  expect(canTake(m, spec({ dial: "optional", base: false }), "dial")).toBe(true);
  expect(canTake(m, spec({ dial: "optional", base: false }), "base")).toBe(false);
  expect(canTake(m, spec({ faders: { min: 0, max: 0 }, dial: true }), "fader:0")).toBe(false);
  expect(canTake(m, spec({ knobs: { min: 0, max: 3 }, dial: true }), "knob:2")).toBe(true);
  // A roller is taken when the Applet lists rollers, up to its most, from any Roller module; never when it lists none.
  expect(canTake(m, spec({ rollers: { min: 1, max: 2 } }), "roller2:1")).toBe(true);
  expect(canTake(m, spec({ knobs: { min: 0, max: 3 } }), "roller:0")).toBe(false);
  expect(canTake(m, { applet: { ...PICTURE, places: { rollers: { min: 1, max: 1 } } }, picked: ["roller:0"] }, "roller:1")).toBe(false);
});

test("toggle adds a Place in Place order and takes it away again, leaving the pick as it was", () => {
  const p0: Picking = { applet: PICTURE, picked: [] };
  const p1 = toggle(toggle(toggle(p0, "base"), "key:6"), "key:1");
  expect(p1.picked).toEqual(["key:1", "key:6", "base"]);
  expect(p1.applet).toBe(PICTURE);
  expect(toggle(p1, "key:6").picked).toEqual(["key:1", "base"]);
  expect(p0.picked).toEqual([]);
});

test("toggle keeps Place order across Modules: by kind, then by Module, then by index", () => {
  let p: Picking = { applet: PICTURE, picked: [] };
  for (const place of ["base2", "fader2:0", "key2:9", "fader:4", "knob3:0", "key2:1", "dial2", "knob:2"]) p = toggle(p, place);
  expect(p.picked).toEqual(["key2:1", "key2:9", "fader:4", "fader2:0", "knob:2", "knob3:0", "dial2", "base2"]);
});

test("formFields: every setting in the spec's order, with the Placement's value or undefined", () => {
  const signal: AppletInfo = {
    ...PICTURE, applet: "signal", name: "Signal",
    settings: {
      check: { type: "text", label: "Check" },
      every: { type: "number", label: "Every (seconds)", default: 30, min: 1, max: 86400 },
      colour: { type: "colour", label: "Colour", default: "#ffaa00" },
      effect: { type: "choice", label: "Effect", options: ["static", "breathing"], default: "breathing" },
      quiet: { type: "toggle", label: "Quiet" },
      picture: { type: "picture", label: "Picture" },
    },
  };
  const file = "a".repeat(64);
  const fields = formFields(signal, { every: 5, picture: { file }, quiet: false });
  expect(fields.map((f) => f.key)).toEqual(["check", "every", "colour", "effect", "quiet", "picture"]);
  expect(fields.map((f) => f.value)).toEqual([undefined, 5, undefined, undefined, false, { file }]);
  expect(fields[1].spec).toEqual(signal.settings.every);
  expect(formFields(PICTURE, {})).toEqual([
    { key: "picture", spec: PICTURE.settings.picture, value: undefined },
    { key: "pressed", spec: PICTURE.settings.pressed, value: undefined },
  ]);
});

test("withSetting: a value replaces the key's, undefined leaves the key out so the default is used", () => {
  const was = { colour: "#00ff00", every: 5 };
  expect(withSetting(was, "every", 9)).toEqual({ colour: "#00ff00", every: 9 });
  expect(withSetting(was, "every", undefined)).toEqual({ colour: "#00ff00" });
  expect(withSetting(was, "check", "mail")).toEqual({ colour: "#00ff00", every: 5, check: "mail" });
  expect(was).toEqual({ colour: "#00ff00", every: 5 });
});

/** A clock the test moves by hand: `later` callbacks run, in time order, as `advance` passes their time. */
function clock() {
  let t = 0;
  const timers: { at: number; fn: () => void; live: boolean }[] = [];
  return {
    later: (fn: () => void, ms: number) => {
      const x = { at: t + ms, fn, live: true };
      timers.push(x);
      return () => { x.live = false; };
    },
    advance(ms: number) {
      const end = t + ms;
      for (;;) {
        const due = timers.filter((x) => x.live && x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        t = due.at;
        due.live = false;
        due.fn();
      }
      t = end;
    },
  };
}

/** settingEdits on a hand-moved clock: the colours it settled, and how many edits it has ended. */
function settling() {
  const c = clock();
  const settled: string[] = [];
  let ends = 0;
  const e = settingEdits((colour) => settled.push(colour), { later: c.later, ended: () => { ends++; } });
  return { c, settled, e, ended: () => ends };
}

test("settingEdits: a drag sends nothing while it goes on, then its colour once when it ends", () => {
  const { c, settled, e, ended } = settling();
  e.input("#ff0000");
  e.input("#ff8000");
  c.advance(1000);
  e.input("#ffff00");
  expect(settled).toEqual([]);
  expect(ended()).toBe(0);
  e.commit("#ffff00");
  expect(settled).toEqual(["#ffff00"]);
  expect(ended()).toBe(1);
  // a drag taken away, or the disc left mid-drag: its newest colour, once; end() with no edit under way does nothing
  e.input("#00ff00");
  e.end();
  e.end();
  expect(settled).toEqual(["#ffff00", "#00ff00"]);
  expect(ended()).toBe(2);
});

test("settingEdits: a run of arrow keys is one write, 400 ms after the last step or when the disc is left", () => {
  const { c, settled, e, ended } = settling();
  e.step("#100000");
  c.advance(300);
  e.step("#200000");
  c.advance(399);
  expect(settled).toEqual([]);
  c.advance(1);
  expect(settled).toEqual(["#200000"]);
  expect(ended()).toBe(1);
  e.step("#300000");
  e.end(); // the disc lost the focus before the run went quiet
  c.advance(1000);
  expect(settled).toEqual(["#200000", "#300000"]);
  expect(ended()).toBe(2);
});

test("settingEdits: a swatch or a hex typed in is one write at once, and ends a run under way without its held colour", () => {
  const { c, settled, e, ended } = settling();
  e.commit("#0000ff"); // no edit under way
  expect(settled).toEqual(["#0000ff"]);
  e.step("#000010");
  e.commit("#ff00ff");
  c.advance(1000);
  expect(settled).toEqual(["#0000ff", "#ff00ff"]);
  expect(ended()).toBe(2);
  // steps and then a drag: the drag's end is the edit's end, not the quiet after the steps
  e.step("#000020");
  e.input("#000030");
  c.advance(1000);
  expect(settled).toEqual(["#0000ff", "#ff00ff"]);
  e.commit("#000040");
  expect(settled).toEqual(["#0000ff", "#ff00ff", "#000040"]);
  expect(ended()).toBe(3);
});

test("sharing: the other Placements that list one of a Placement's Places, as the Mirror lists them", () => {
  const pin = info("aaaa0002", ["dial"], { pinned: true, applet: "preset-dial" });
  const drift = info("aaaa0001", ["dial", "key:0"], { state: "blocked", applet: "drift" });
  const other = info("aaaa0003", ["key:5"]);
  const m = withPlacements(pin, drift, other);
  expect(sharing(m, pin).map((p) => p.placement)).toEqual(["aaaa0001"]);
  expect(sharing(m, drift).map((p) => p.placement)).toEqual(["aaaa0002"]);
  expect(sharing(m, other)).toEqual([]);
});

test("movedByPin: a removed Placement and a new one with the same Applet, Places and settings and the other pin are one Placement moved", () => {
  const was = info("aaaa0001", ["key:1", "key:2"], { applet: "picture", settings: { picture: { file: "a".repeat(64) }, quiet: true } });
  const pinned = { ...was, placement: "bbbb0002", pinned: true, settings: { quiet: true, picture: { file: "a".repeat(64) } } }; // keys in another order
  expect(movedByPin(was, pinned)).toBe(true);
  expect(movedByPin(pinned, { ...was, placement: "cccc0003", state: "missing" })).toBe(true); // an unpin; the state is not compared
  expect(movedByPin(was, { ...pinned, applet: "solid" })).toBe(false);
  expect(movedByPin(was, { ...pinned, places: ["key:1"] })).toBe(false);
  expect(movedByPin(was, { ...pinned, places: ["key:2", "key:3"] })).toBe(false);
  expect(movedByPin(was, { ...pinned, settings: { quiet: false, picture: { file: "a".repeat(64) } } })).toBe(false);
  expect(movedByPin(was, { ...pinned, settings: { quiet: true } })).toBe(false);
  expect(movedByPin(was, { ...pinned, settings: { quiet: true, picture: { file: "b".repeat(64) } } })).toBe(false);
  expect(movedByPin(was, { ...pinned, pinned: false })).toBe(false); // the same pin: not a pin or an unpin
  expect(movedByPin(was, { ...pinned, placement: "aaaa0001" })).toBe(false); // the same id: a change, not a move
});

test("settings sent and not yet answered: the next write builds on them, until the newest is echoed or any is refused", () => {
  const p = info("aaaa0001", ["key:1", "key:2"], { applet: "picture", settings: { picture: { file: "0".repeat(64) } } });
  const A = { file: "a".repeat(64) }, B = { file: "b".repeat(64) };
  let un: Unanswered = {};
  // two writes before any echo: the second carries the first's change
  const first = nextSettings(un, p, "picture", A);
  expect(first).toEqual({ picture: A });
  un = settingsSent(un, p.placement, "b1", first);
  const second = nextSettings(un, p, "pressed", B);
  expect(second).toEqual({ picture: A, pressed: B });
  un = settingsSent(un, p.placement, "b2", second);
  // the first's echo: the second is still unanswered, so it stays the base
  const afterFirst = settingsAnswered(un, "b1", false);
  expect(nextSettings(afterFirst, p, "quiet", true)).toEqual({ picture: A, pressed: B, quiet: true });
  // the newest's echo: the Mirror is the base again
  const echoed = settingsAnswered(afterFirst, "b2", false);
  expect(echoed).toEqual({});
  expect(nextSettings(echoed, p, "quiet", true)).toEqual({ picture: { file: "0".repeat(64) }, quiet: true });
  // a refusal of any unanswered write: the Mirror is the base again
  expect(settingsAnswered(un, "b1", true)).toEqual({});
  expect(settingsAnswered(un, "b2", true)).toEqual({});
  // an answer to some other write, or for another Placement, changes nothing
  expect(settingsAnswered(un, "b9", true)).toEqual(un);
  expect(nextSettings(un, { ...p, placement: "cccc0003", settings: {} }, "pressed", undefined)).toEqual({});
  // leaving a setting out builds on what was sent too
  expect(nextSettings(un, p, "picture", undefined)).toEqual({ pressed: B });
  expect(un["aaaa0001"]).toEqual({ ids: ["b1", "b2"], settings: { picture: A, pressed: B } }); // nothing above changed it
});

test("the Applets panel: the built-ins and the person's own first, as listed, then the examples under their own heading", () => {
  const a = (applet: string, builtin: boolean, example: boolean): AppletInfo => ({ ...PICTURE, applet, builtin, example });
  const listed = [a("clock", false, true), a("drift", true, false), a("mine", false, false), a("picture", true, false), a("weather", false, true)];
  const parts = appletSections(listed);
  expect(parts.map((p) => [p.heading, p.applets.map((x) => x.applet)])).toEqual([
    [undefined, ["drift", "mine", "picture"]],
    [{ title: EXAMPLES_HEADING, hint: EXAMPLES_HINT }, ["clock", "weather"]],
  ]);
  expect(EXAMPLES_HEADING).toBe("Examples");
  expect(EXAMPLES_HINT).toBe("Worked examples. Copy one into your own Applets folder to change it.");
  expect(appletSections([a("drift", true, false)]).map((p) => p.heading)).toEqual([undefined]); // no examples: no heading
  expect(appletSections([a("clock", false, true)]).map((p) => p.heading?.title)).toEqual(["Examples"]);
  expect(appletSections([])).toEqual([]);
});

// ---------- a pick of LEDs ----------

const LIGHTS: AppletInfo = { ...PICTURE, applet: "lights", name: "Lights", places: { leds: { min: 2, max: 3 } }, settings: {} };
const TURNER: AppletInfo = { ...PICTURE, applet: "turner", name: "Turner", places: { knobs: { min: 1, max: 3 } }, settings: {} };

test("an Applet that takes LEDs can have any LED nothing lists, on any Module, up to its most; never a Light's own Place", () => {
  const m = withPlacements();
  const pick: Picking = { applet: LIGHTS, picked: [] };
  expect(canTake(m, pick, "knob:0.1")).toBe(true);
  expect(canTake(m, pick, "base.4")).toBe(true);
  expect(canTake(m, pick, "fader2:3.7")).toBe(true);
  expect(canTake(m, pick, "knob:0")).toBe(false); // an LED is not its Light's Control
  expect(canTake(m, pick, "base")).toBe(false);
  expect(canTake(m, pick, "key:0")).toBe(false);
  // LEDs of several Modules in one pick; a fourth cannot be had, and one picked can be let go
  const three: Picking = { applet: LIGHTS, picked: ["fader:0.0", "knob:0.1", "base.4"] };
  expect(canTake(m, three, "knob:0.2")).toBe(false);
  expect(canTake(m, three, "base.4")).toBe(true);
  expect(problem(three)).toBeUndefined();
  expect(toggle({ applet: LIGHTS, picked: ["base.4"] }, "knob:0.1").picked).toEqual(["knob:0.1", "base.4"]); // Place order
});

test("an LED a Placement lists cannot be had, a blocked one's included; under an unpinned Placement on its Light it can: the smaller claim", () => {
  const pick: Picking = { applet: LIGHTS, picked: [] };
  const held = withPlacements(info("aaaa0001", ["knob:0.1"]), info("aaaa0002", ["base.4", "base.5"], { state: "blocked", error: "base is held by the pinned solid (pppp0001)" }));
  expect(canTake(held, pick, "knob:0.1")).toBe(false);
  expect(canTake(held, pick, "base.4")).toBe(false);
  expect(canTake(held, pick, "knob:0.0")).toBe(true);
  const under = withPlacements(info("aaaa0001", ["knob:0", "fader:2"]));
  expect(canTake(under, pick, "knob:0.1")).toBe(true);
  expect(canTake(under, pick, "fader:2.7")).toBe(true);
});

test("an LED of a Light whose holder is Pinned can be had only by a pick that is itself to be Pinned, so no pick meets the Service's refusal", () => {
  const m = withPlacements(info("pppp0001", ["knob:0", "base"], { pinned: true }));
  const pick: Picking = { applet: LIGHTS, picked: [] };
  expect(canTake(m, pick, "knob:0.1")).toBe(false);
  expect(canTake(m, pick, "base.21")).toBe(false);
  expect(canTake(m, pick, "knob:1.1")).toBe(true);
  expect(canTake(m, pick, "knob:0.1", true)).toBe(true);
  expect(canTake(m, pick, "base.21", true)).toBe(true);
  // one already picked can always be let go, Pinned box ticked or not
  expect(canTake(m, { applet: LIGHTS, picked: ["knob:0.1"] }, "knob:0.1")).toBe(true);
  // a Pinned Placement on the LED itself is in the way of any pick
  const own = withPlacements(info("pppp0002", ["knob:2.0"], { pinned: true }));
  expect(canTake(own, pick, "knob:2.0", true)).toBe(false);
  // and the Pinned box changes nothing for any other kind of Place
  expect(canTake(m, { applet: TURNER, picked: [] }, "knob:0", true)).toBe(false);
  expect(canTake(m, { applet: TURNER, picked: [] }, "knob:1", true)).toBe(true);
});

test("an Applet that takes no LEDs cannot have one, and a pick of too many is refused in the Service's sentence", () => {
  const m = withPlacements();
  expect(canTake(m, { applet: TURNER, picked: [] }, "knob:0.1")).toBe(false);
  expect(canTake(m, { applet: TURNER, picked: [] }, "knob:0")).toBe(true);
  const four: Picking = { applet: LIGHTS, picked: ["knob:0.0", "knob:0.1", "knob:0.2", "knob:1.0"] };
  expect(problem(four)).toBe("it takes 2 to 3 LEDs, got 4");
  expect(problem(four)).toBe(fits(LIGHTS.places, four.picked)!);
  expect(problem({ applet: LIGHTS, picked: ["knob:0.0"] })).toBe("it takes 2 to 3 LEDs, got 1");
});

test("review finding 1: LEDs of a Pinned Light picked while Pinned was ticked are a problem once it is unticked, said by name, and each can still be let go", () => {
  const m = withPlacements(info("aaaa0001", ["knob:2"], { pinned: true }), info("aaaa0002", ["fader:1"], { pinned: true }), info("aaaa0003", ["knob:1"]));
  const pick: Picking = { applet: LIGHTS, picked: ["knob:2.0", "knob:2.2"] };
  expect(problem(pick, m, true)).toBeUndefined(); // the pick is to be Pinned: the Service takes it
  expect(problem(pick, m, false)).toBe("LEDs 0, 2 of Knob 2 lie on a Pinned Light: tick Pinned, or click them to let them go.");
  expect(problem(pick, m)).toBe(problem(pick, m, false)!);
  expect(problem(pick)).toBeUndefined(); // with no Mirror given it is the Applet's fit alone, as before
  // the LEDs stay picked, and each can be had still, so a click lets it go
  expect(canTake(m, pick, "knob:2.0")).toBe(true);
  const one = toggle(pick, "knob:2.2");
  expect(one.picked).toEqual(["knob:2.0"]);
  // it is said before the Applet's own count, since it is what the last click, on the Pinned box, made wrong
  expect(problem(one, m)).toBe("LED 0 of Knob 2 lies on a Pinned Light: tick Pinned, or click it to let it go.");
  expect(problem(toggle(one, "knob:2.0"), m)).toBe("it needs at least one Place");
  // only the LEDs on a Pinned Light are named: one under an unpinned holder, and one on a free Light, are the pick's to have
  const mixed: Picking = { applet: LIGHTS, picked: ["knob:1.0", "knob:2.1", "base.3"] };
  expect(problem(mixed, m)).toBe("LED 1 of Knob 2 lies on a Pinned Light: tick Pinned, or click it to let it go.");
  expect(problem({ applet: LIGHTS, picked: ["fader:1.7", "knob:2.1"] }, m)).toBe("LED 7 of Fader 1, LED 1 of Knob 2 lie on Pinned Lights: tick Pinned, or click them to let them go.");
  expect(problem({ applet: LIGHTS, picked: ["knob:1.0", "base.3"] }, m)).toBeUndefined();
  // a Pinned Placement that is not a Light's holder changes nothing for a pick of that Light itself
  expect(problem({ applet: PICTURE, picked: ["key:0"] }, m)).toBeUndefined();
});

import { expect, test } from "bun:test";
import { historyKey, liveSender, newestPicture, NotSent, sendOver } from "../bench/live";

/** A clock the test moves by hand: `later` callbacks run, in time order, as `advance` passes their time. */
function clock() {
  let t = 0;
  const timers: { at: number; fn: () => void; live: boolean }[] = [];
  return {
    now: () => t,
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

/** A liveSender on a hand-moved clock, every send it made (a send that throws is still recorded), and how many edits it has ended. */
function setup(o: { fail?: () => boolean } = {}) {
  const c = clock();
  const sends: { value: string; gesture: string; at: number }[] = [];
  let ends = 0;
  const s = liveSender((value, gesture) => {
    sends.push({ value, gesture, at: c.now() });
    if (o.fail?.()) throw new Error("the link dropped");
  }, { now: c.now, later: c.later, ended: () => { ends++; } });
  return { c, sends, s, ended: () => ends };
}

/** The gaps between consecutive sends, in ms. */
const gaps = (sends: { at: number }[]) => sends.slice(1).map((x, i) => x.at - sends[i].at);

test("the first input goes out at once, a burst sends its last value after 50 ms", () => {
  const { c, sends, s } = setup();
  s.input("1");
  expect(sends.map((x) => [x.value, x.at])).toEqual([["1", 0]]);
  c.advance(10);
  s.input("2");
  c.advance(10);
  s.input("3");
  c.advance(29);
  expect(sends).toHaveLength(1); // nothing more until 50 ms after the first
  c.advance(1);
  expect(sends.map((x) => [x.value, x.at])).toEqual([["1", 0], ["3", 50]]);
  s.commit("3"); // the value last sent: nothing more goes
  c.advance(100);
  expect(sends).toHaveLength(2);
  expect(new Set(sends.map((x) => x.gesture)).size).toBe(1);
  expect(sends[0].gesture.length).toBeGreaterThan(0);
  expect(sends[0].gesture.length).toBeLessThanOrEqual(64); // the Service refuses a longer one
});

test("a steady drag sends at most one value every 50 ms, and its last value always", () => {
  const { c, sends, s } = setup();
  for (let v = 0; v <= 195; v += 5) { s.input(String(v)); c.advance(5); } // an input every 5 ms for 200 ms
  c.advance(100);
  expect(sends.map((x) => x.at)).toEqual([0, 50, 100, 150, 200]);
  expect(sends.at(-1)!.value).toBe("195");
});

test("commit sends the final value with the same gesture, unless it was the one last sent", () => {
  const { c, sends, s } = setup();
  s.input("10");
  c.advance(10);
  s.input("11"); // held back by the 50 ms spacing
  c.advance(10);
  s.commit("11"); // sent now, not at 50 ms
  expect(sends.map((x) => [x.value, x.at])).toEqual([["10", 0], ["11", 20]]);
  expect(sends[1].gesture).toBe(sends[0].gesture);
  c.advance(100);
  expect(sends).toHaveLength(2); // the held-back send was dropped

  s.input("12");
  c.advance(100);
  s.commit("12"); // already sent
  expect(sends.map((x) => x.value)).toEqual(["10", "11", "12"]);
});

test("the next edit gets a new gesture", () => {
  const { c, sends, s } = setup();
  s.input("1");
  s.commit("1");
  c.advance(5);
  s.input("2");
  s.commit("3");
  expect(sends.map((x) => x.value)).toEqual(["1", "2", "3"]);
  expect(sends[1].gesture).not.toBe(sends[0].gesture);
  expect(sends[2].gesture).toBe(sends[1].gesture);
  // another input on the same page never reuses one either
  const other = setup();
  other.s.commit("9");
  expect(sends.map((x) => x.gesture)).not.toContain(other.sends[0].gesture);
});

test("commit with no input before it sends once", () => {
  const { c, sends, s } = setup();
  s.commit("7"); // a keyboard step, or a select
  c.advance(100);
  expect(sends.map((x) => x.value)).toEqual(["7"]);
  s.commit("7"); // the next one is its own edit, so it goes too
  expect(sends).toHaveLength(2);
  expect(sends[1].gesture).not.toBe(sends[0].gesture);
});

test("a send that throws does not break the next edit", () => {
  let down = true;
  const { c, sends, s } = setup({ fail: () => down });
  expect(() => s.input("1")).not.toThrow();
  c.advance(10);
  s.input("2");
  expect(() => c.advance(50)).not.toThrow(); // the held-back send throws inside the timer
  expect(() => s.commit("2")).not.toThrow(); // not sent before, so it is tried again
  expect(sends.map((x) => x.value)).toEqual(["1", "2", "2"]);
  const dropped = sends[0].gesture;
  down = false;
  s.input("3");
  expect(sends.at(-1)).toEqual({ value: "3", gesture: expect.any(String), at: 60 });
  expect(sends.at(-1)!.gesture).not.toBe(dropped);
  c.advance(10);
  s.input("4");
  c.advance(50);
  expect(sends.at(-1)!.value).toBe("4"); // the spacing works as before
});

test("a value the page could not send while the link was down is sent by the commit after the link returns", () => {
  const c = clock();
  let up = false;
  const wire: string[] = [], unsent: string[] = [];
  const s = liveSender((value) => sendOver(up, () => wire.push(value), () => unsent.push(value)), { now: c.now, later: c.later });
  s.input("7"); // the drag goes on while the link is down
  expect(unsent).toEqual(["7"]); // the page logs it as not sent
  expect(wire).toEqual([]);
  up = true;
  s.commit("7"); // the pointer let go once the link was back
  expect(wire).toEqual(["7"]);
  expect(() => sendOver(false, () => {}, () => {})).toThrow(NotSent);
});

test("a held-back value that is the one last sent is not sent again", () => {
  const { c, sends, s } = setup();
  s.input("1");
  c.advance(10);
  s.input("2");
  c.advance(10);
  s.input("1"); // back where it was: the Service already has it
  c.advance(100);
  expect(sends.map((x) => x.value)).toEqual(["1"]);
});

test("a burst of keyboard steps is one gesture, spaced like a drag; 400 ms of quiet ends it; the next step is a new gesture", () => {
  const { c, sends, s, ended } = setup();
  for (let v = 1; v <= 30; v++) { s.step(String(v)); c.advance(33); } // a held arrow key: a step every 33 ms for about a second
  c.advance(50);
  expect(new Set(sends.map((x) => x.gesture)).size).toBe(1); // one undo step
  expect(Math.min(...gaps(sends))).toBeGreaterThanOrEqual(50); // at most 20 writes a second
  expect(sends.at(-1)!.value).toBe("30"); // the final value always goes
  expect(ended()).toBe(0); // under 400 ms since the last step: still open
  c.advance(400);
  expect(ended()).toBe(1);
  const before = sends.length;
  s.step("31");
  expect(sends).toHaveLength(before + 1); // a new edit goes out at once
  expect(sends.at(-1)!.gesture).not.toBe(sends[0].gesture);
});

test("an edit ended without a commit value ends its gesture and sends the held-back value", () => {
  const { c, sends, s, ended } = setup();
  s.input("10");
  c.advance(10);
  s.input("20"); // held back by the spacing
  s.end(); // the pointer let go with no change event, or the input lost focus
  expect(sends.map((x) => [x.value, x.at])).toEqual([["10", 0], ["20", 10]]);
  expect(sends[1].gesture).toBe(sends[0].gesture);
  expect(ended()).toBe(1);
  c.advance(100);
  expect(sends).toHaveLength(2); // nothing left over
  s.end(); // no edit open: nothing happens
  expect(ended()).toBe(1);
  s.input("30");
  expect(sends.at(-1)!.gesture).not.toBe(sends[0].gesture); // the next edit is a new gesture

  // a drag that ends where it began sends nothing more
  const back = setup();
  back.s.input("10");
  back.c.advance(10);
  back.s.input("20");
  back.c.advance(10);
  back.s.input("10");
  back.s.end();
  expect(back.sends.map((x) => x.value)).toEqual(["10"]);
});

test("commit ends the edit once, through `ended`", () => {
  const { s, ended } = setup();
  s.input("1");
  s.commit("2");
  expect(ended()).toBe(1);
  s.commit("3"); // a keyboard step or a select: its own edit
  expect(ended()).toBe(2);
});

test("Ctrl+Z undoes, Ctrl+Shift+Z and Ctrl+Y redo; nothing else, and nothing while a text field has the focus", () => {
  const press = (key: string, mods: { ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; metaKey?: boolean } = {}) =>
    ({ key, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods });
  const cases: [ReturnType<typeof press>, "undo" | "redo" | undefined][] = [
    [press("z", { ctrlKey: true }), "undo"],
    [press("Z", { ctrlKey: true }), "undo"], // Caps Lock on
    [press("Z", { ctrlKey: true, shiftKey: true }), "redo"],
    [press("y", { ctrlKey: true }), "redo"],
    [press("z", { ctrlKey: true, altKey: true }), undefined],
    [press("z", { ctrlKey: true, metaKey: true }), undefined],
    [press("z"), undefined],
    [press("Z", { shiftKey: true }), undefined],
    [press("x", { ctrlKey: true }), undefined],
  ];
  const typingIn = [{ tagName: "INPUT", type: "text" }, { tagName: "INPUT", type: "search" }, { tagName: "TEXTAREA" }, { tagName: "DIV", isContentEditable: true }];
  const notTyping = [null, { tagName: "BODY" }, { tagName: "INPUT", type: "range" }, { tagName: "INPUT", type: "color" }, { tagName: "BUTTON" }, { tagName: "SELECT" }];
  for (const [ev, want] of cases) {
    for (const focus of notTyping) expect(historyKey(ev, focus), `${JSON.stringify(ev)} on ${JSON.stringify(focus)}`).toBe(want);
    for (const focus of typingIn) expect(historyKey(ev, focus), `${JSON.stringify(ev)} on ${JSON.stringify(focus)}`).toBeUndefined();
  }
});

test("on the real clock a held-back value never goes out under 50 ms after the send before it", async () => {
  const at: number[] = [];
  const s = liveSender(() => { at.push(performance.now()); });
  s.input("0");
  const t0 = performance.now();
  while (performance.now() - t0 < 16.6) { /* a wait with a fraction of a ms in it: a timer that drops the fraction fires early */ }
  s.input("1");
  await Bun.sleep(120);
  expect(at).toHaveLength(2);
  expect(at[1] - at[0]).toBeGreaterThanOrEqual(50);
});

/** A newestPicture on a hand-moved clock, and every load it began, oldest first, each ended by the test with `done`. */
function pictures() {
  const c = clock();
  const loads: { r: number; done: (ok: boolean) => void }[] = [];
  const p = newestPicture((r, done) => { loads.push({ r, done }); }, { retryMs: 1000, later: c.later });
  return { c, loads, p, asked: () => loads.map((l) => l.r) };
}

test("a Screen's pictures: one load at a time, the newest told wins, one already asked for is not asked again", () => {
  const { loads, p, asked } = pictures();
  p.told(5);
  p.told(6);
  p.told(7); // both while 5 loads
  expect(asked()).toEqual([5]);
  loads[0].done(true);
  expect(asked()).toEqual([5, 7]); // 6 is never fetched
  p.told(7); // every draw tells the newest again
  loads[1].done(true);
  p.told(7);
  expect(asked()).toEqual([5, 7]);
});

test("a picture that fails is asked for once more after retryMs, or a newer one at once", () => {
  const { c, loads, p, asked } = pictures();
  p.told(5);
  loads[0].done(false);
  p.told(5); // the same picture told again is no retry
  c.advance(999);
  expect(asked()).toEqual([5]);
  c.advance(1);
  expect(asked()).toEqual([5, 5]);
  loads[1].done(false);
  c.advance(10_000);
  expect(asked()).toEqual([5, 5]); // twice only: the next picture told is fetched
  p.told(6);
  loads[2].done(false);
  p.told(7); // before 6's retry: at once, and 6 is not asked again
  loads[3].done(true);
  c.advance(10_000);
  expect(asked()).toEqual([5, 5, 6, 7]);
  // a newer picture told while one fails is asked for when that load ends, with no wait
  p.told(8);
  p.told(9);
  loads[4].done(false);
  expect(asked()).toEqual([5, 5, 6, 7, 8, 9]);
});

test("a hello resets what was asked: the first picture after a reconnect is fetched even when asked for before", () => {
  const { c, loads, p, asked } = pictures();
  p.told(5);
  loads[0].done(true);
  p.reset();
  p.told(5); // a restarted Service may tell an r this page asked the old one for
  expect(asked()).toEqual([5, 5]);
  // a reset while a load is under way: the picture told after it is asked for when that load ends, failed or not
  p.reset();
  p.told(5);
  loads[1].done(false);
  expect(asked()).toEqual([5, 5, 5]);
  // a reset drops a retry that is waiting
  loads[2].done(false);
  p.reset();
  c.advance(10_000);
  expect(asked()).toEqual([5, 5, 5]);
  p.told(6);
  expect(asked()).toEqual([5, 5, 5, 6]);
});

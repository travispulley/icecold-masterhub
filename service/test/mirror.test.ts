import { afterEach, expect, test } from "bun:test";
import type { AppletInfo } from "../src/applets/definitions";
import type { Hello, LedShow, Light, LightEcho, PlacementEcho, PlacementInfo, ServerMessage } from "../src/messages";
import { keyWindows, type PlaceName } from "../src/places";
import { apply, connection, foldKey, holderOf, initial, lightShown, LOG_LINES, placeMarks, rollerClicksOf, sent, type Mirror } from "../bench/mirror";
import { boot as bootHarness, headWith, statusWith, until, type Harness, type TestClient } from "./harness";

// Every Service a test boots is stopped here, and its fake must have seen no rule broken.
const booted: Harness[] = [];
afterEach(async () => { for (const h of booted.splice(0)) { await h.stop(); expect(h.fake.violations).toEqual([]); } });
const boot = async () => { const h = await bootHarness(); booted.push(h); return h; };

const hello = async () => { const h = await boot(); await h.joined(); const c = await h.client(); await h.stop(); return c.hello; };

test("hello fills the Mirror and Control events update it", async () => {
  let m = apply(initial(), await hello());
  expect(m.modules!.fader.faders).toHaveLength(5);
  m = apply(m, { type: "key", module: "key", index: 7, down: true });
  expect(m.modules!.key.keys[7].down).toBe(true);
  m = apply(m, { type: "fader", module: "fader", index: 2, at: 63 });
  expect(m.modules!.fader.faders[2].at).toBe(63);
  m = apply(apply(apply(m, { type: "knob", module: "knob", index: 1, clicks: 1 }), { type: "knob", module: "knob", index: 1, clicks: 1 }), { type: "dial", module: "dial", clicks: -1 });
  expect(m.clicks).toEqual({ knob: [0, 2, 0], dial: -1 });
  m = apply(m, { type: "light", module: "knob", index: 1, colour: "#ff2200", brightness: 4, effect: "static" });
  expect(m.modules!.knob.knobs[1].light.colour).toBe("#ff2200");
  m = apply(m, { type: "image", module: "key", panel: true, url: "/image/key/panel?r=4" });
  expect(m.modules!.key.screen.panel).toBe("/image/key/panel?r=4");
  m = apply(m, { type: "module", module: "dial", ...m.modules!.dial, present: false });
  expect(m.modules!.dial.present).toBe(false);
  expect(m.log.length).toBe(9);
});

test("a new hello resets Click counts", async () => {
  const h = await hello();
  const m = apply(apply(apply(initial(), h), { type: "dial", module: "dial", clicks: 1 }), h);
  expect(m.clicks).toEqual({ knob: [0, 0, 0], dial: 0 });
});

test("the Mirror is simulated while the last hello says so, and not before the first or after a hello that does not", async () => {
  expect(initial().simulated).toBe(false);
  const real = await hello();
  const simulated: Hello = { ...real, simulated: true };
  let m = apply(initial(), simulated);
  expect(m.simulated).toBe(true);
  m = apply(m, { type: "key", module: "key", index: 1, down: true }); // anything else keeps it
  expect(m.simulated).toBe(true);
  m = apply(m, real); // a reconnect to a Service on a real MasterHub
  expect(m.simulated).toBe(false);
});

test("GET / serves the Bench", async () => {
  const h = await boot();
  const res = await h.http("/");
  expect(res.status).toBe(200);
  const html = await res.text();
  expect(html).toContain("<title>MasterHub Bench</title>");
  // the History panel: its button after Redo, and the panel the first box of the side column, before the jumps to each MasterHub
  expect(html).toMatch(/id="redo"[^>]*>Redo<\/button>\s*<button id="history-toggle"[^>]*aria-pressed=/);
  expect(html).toMatch(/<div class="side-in">\s*<section id="historypanel"[^>]*aria-label="History"[\s\S]*<ol id="historylist"[\s\S]*<nav id="hubnav"/);
  await h.stop();
});

test("the page and every bundled file answer only to our own Host", async () => {
  const h = await boot();
  const port = h.service.port;
  const html = await (await h.http("/")).text();
  const assets = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((x) => x[1]);
  expect(assets.some((a) => a.endsWith(".js"))).toBe(true);
  expect(assets.some((a) => a.endsWith(".css"))).toBe(true);
  for (const path of ["/", ...assets]) {
    expect((await h.http(path)).status).toBe(200);
    for (const host of [`evil.example:${port}`, "evil.example", `127.0.0.1:${port + 1}`, "127.0.0.1"]) expect(await statusWith(port, host, path)).toContain("403");
    expect(await statusWith(port, `localhost:${port}`, path)).toContain("200");
  }
  await h.stop();
});

test("screen and image echoes, errors, the log cap and sent lines", async () => {
  let m = apply(initial(), await hello());
  m = apply(m, { type: "screen", module: "dial", brightness: 22 });
  expect(m.modules!.dial.screen.brightness).toBe(22);
  expect(m.modules!.dial.screen).not.toHaveProperty("void");
  expect(m.modules!.key.screen.void).toBe("black");
  m = apply(m, { type: "screen", module: "key", brightness: 33, void: "shown" });
  expect(m.modules!.key.screen).toMatchObject({ brightness: 33, void: "shown" });
  m = apply(m, { type: "screen", module: "key", brightness: 34 }); // an older Service's echo says no void: it stays
  expect(m.modules!.key.screen).toMatchObject({ brightness: 34, void: "shown" });
  m = apply(m, { type: "screen", module: "key", brightness: 34, void: "black" });
  expect(m.modules!.key.screen.void).toBe("black");
  m = apply(m, { type: "image", module: "key", index: 3, url: "/image/key/3?r=1" });
  expect(m.modules!.key.keys[3].image).toBe("/image/key/3?r=1");
  m = apply(m, { type: "image", module: "key", index: 3, url: null });
  expect(m.modules!.key.keys[3].image).toBeNull();
  m = apply(m, { type: "light", module: "base", colour: "#ff8800", brightness: 10, effect: "static" });
  expect(m.modules!.base.light.colour).toBe("#ff8800");
  const before = m;
  m = apply(m, { type: "error", code: "bad-value", message: "no" });
  expect(m.modules).toEqual(before.modules);
  m = apply(sent(m, '{"type":"screen"}'), { type: "key", module: "key", index: 0, down: true });
  expect(m.log[1]).toBe('\u2192 {"type":"screen"}');
  for (let i = 0; i < 250; i++) m = apply(m, { type: "dial", module: "dial", clicks: 1 });
  expect(m.log).toHaveLength(200);
  expect(m.clicks.dial).toBe(250);
  expect(before.modules!.key.keys[0].down).toBe(false); // apply does not change its input
});

test("no response can be framed: the page, an asset, an image, a 404 and a 403 carry both headers", async () => {
  const h = await boot();
  const port = h.service.port;
  const html = await (await h.http("/")).text();
  const asset = html.match(/(?:src|href)="(\/[^"]+\.js)"/)![1];
  const framed = (head: string) => {
    const lower = head.toLowerCase();
    return lower.includes("x-frame-options: deny") && lower.includes("content-security-policy: frame-ancestors 'none'");
  };
  for (const [host, path, status] of [
    [`127.0.0.1:${port}`, "/", "200"], [`127.0.0.1:${port}`, asset, "200"], [`127.0.0.1:${port}`, "/image/key/panel", "404"],
    [`127.0.0.1:${port}`, "/nothing", "404"], ["evil.example", "/", "403"],
  ]) {
    const head = await headWith(port, host, path);
    expect(head.split("\r\n")[0]).toContain(status);
    expect(framed(head), `${path} on ${host}:\n${head}`).toBe(true);
  }
  await h.stop();
});

test("a refused write leaves the Mirror as the Service last said; another Client's change reaches it", async () => {
  let m = apply(initial(), await hello());
  const was = m.modules!.base.light;
  m = apply(sent(m, '{"type":"light","module":"base","brightness":0}'), { type: "error", code: "bad-value", message: "brightness must be 1 to 100" });
  expect(m.modules!.base.light).toEqual(was); // what the inspector shows is read from here, so it snaps back
  m = apply(m, { type: "light", module: "base", colour: "#00ff00", brightness: was.brightness, effect: was.effect });
  expect(m.modules!.base.light.colour).toBe("#00ff00");
});

test("hello fills presets and history; preset and history messages update them", async () => {
  expect(initial().presets).toEqual([null, null, null, null, null, null]); // six empty slots until a hello
  expect(initial().history).toEqual({ undo: 0, redo: 0, at: 0, steps: null });

  // the real messages of a Service: a write, then a Preset saved and cleared
  const h = await boot();
  await h.joined();
  const c = await h.client();
  let m = apply(initial(), c.hello);
  expect(m.presets).toEqual([null, null, null, null, null, null]);
  expect(m.history).toEqual({ undo: 0, redo: 0, at: 0, steps: [] });
  c.send({ type: "light", module: "base", colour: "#ff0000" });
  m = apply(m, await c.next((x) => x.type === "light"));
  m = apply(m, await c.next((x) => x.type === "history"));
  expect(m.history).toEqual({ undo: 1, redo: 0, at: 1, steps: [{ text: "Base Light: colour", from: expect.any(String), to: "#ff0000", when: expect.any(Number) }] });
  c.send({ type: "preset", slot: 2, action: "save", name: "Work" });
  m = apply(m, await c.next((x) => x.type === "preset"));
  expect(m.presets).toEqual([null, null, { name: "Work", savedAt: expect.any(String) }, null, null, null]);
  c.send({ type: "preset", slot: 2, action: "clear" });
  m = apply(m, await c.next((x) => x.type === "preset"));
  expect(m.presets).toEqual([null, null, null, null, null, null]);
  await h.stop();

  // a hello names the slots and the steps as they are, and a history message replaces the steps
  const work = { name: "Work", savedAt: "2026-12-09T20:14:00Z" };
  const steps = [{ text: "Fader 2 Light: colour", from: "#ffffff", to: "#ff8800", when: 1797020000000 }, { text: "Key 7: image set", when: 1797020004000 }, { text: "Loaded Preset Night", when: 1797020009000 }];
  m = apply(m, { ...c.hello, presets: [work, null, null, null, null, null], history: { undo: 2, redo: 1, at: 2, steps } });
  expect(m.presets).toEqual([work, null, null, null, null, null]);
  expect(m.history).toEqual({ undo: 2, redo: 1, at: 2, steps });
  expect(m.history.steps).not.toBe(steps); // copies: the Mirror holds nothing of the message
  expect(m.history.steps![0]).not.toBe(steps[0]);
  const three = [...steps.slice(0, 2), { text: "Knob 0 Light: effect breathing", when: 1797020012000 }];
  m = apply(m, { type: "history", undo: 3, redo: 0, at: 3, steps: three });
  expect(m.history).toEqual({ undo: 3, redo: 0, at: 3, steps: three });
  expect(m.history.steps![2]).not.toBe(three[2]);

  // a Service from before Presets sends neither
  const { presets: _p, history: _h, ...old } = c.hello;
  m = apply(m, old as Hello);
  expect(m.presets).toEqual([null, null, null, null, null, null]);
  expect(m.history).toEqual({ undo: 0, redo: 0, at: 0, steps: null });
});

test("a Service from before the history list sends counts alone: the Mirror keeps them, with no steps", async () => {
  const h = await hello();
  let m = apply(initial(), { ...h, history: { undo: 3, redo: 1 } } as ServerMessage);
  expect(m.history).toEqual({ undo: 3, redo: 1, at: 3, steps: null });
  m = apply(m, { type: "history", undo: 4, redo: 0 } as ServerMessage);
  expect(m.history).toEqual({ undo: 4, redo: 0, at: 4, steps: null });
  expect(m.log[0]).toBe('← {"type":"history","undo":4,"redo":0}');
});

const step = (text: string, when: number) => ({ text, when });

test("a history line in the log is its counts, and its id, however many steps it carries", async () => {
  let m = apply(initial(), await hello());
  const steps = Array.from({ length: 100 }, (_, i) => step(`Dial module Screen: brightness ${i + 1}`, 1797020000000 + i));
  m = apply(m, { type: "history", undo: 100, redo: 0, at: 100, steps });
  expect(m.log[0]).toBe('← {"type":"history","undo":100,"redo":0}');
  m = apply(m, { type: "history", undo: 99, redo: 1, at: 99, steps, id: "c7" });
  expect(m.log[0]).toBe('← {"type":"history","undo":99,"redo":1,"id":"c7"}');
});

test("a history that only brings a gesture's row up to date adds no log line; one with an id, other counts or another step does", async () => {
  let m = apply(initial(), await hello());
  const row = (to: string) => [{ text: "Knob 1 Light: colour", from: "#ffffff", to, when: 1797020000000 }];
  m = apply(m, { type: "history", undo: 1, redo: 0, at: 1, steps: row("#ff0000") });
  const log = m.log;
  expect(log[0]).toBe('← {"type":"history","undo":1,"redo":0}');
  m = apply(m, { type: "history", undo: 1, redo: 0, at: 1, steps: row("#00ff00") });
  expect(m.history.steps).toEqual(row("#00ff00"));
  expect(m.log).toBe(log); // the same array: nothing was logged
  m = apply(m, { type: "history", undo: 1, redo: 0, at: 1, steps: row("#0000ff"), id: "c1" }); // the answer to something this page sent
  expect(m.log).toHaveLength(log.length + 1);
  expect(m.log[0]).toBe('← {"type":"history","undo":1,"redo":0,"id":"c1"}');
  m = apply(m, { type: "history", undo: 2, redo: 0, at: 2, steps: [...row("#0000ff"), step("Key 7: image set", 1797020004000)] });
  expect(m.log).toHaveLength(log.length + 2);
  expect(m.log[0]).toBe('← {"type":"history","undo":2,"redo":0}');

  // at the 100-step limit a new step leaves the counts as they were: it is another step all the same, and is logged
  const hundred = Array.from({ length: 100 }, (_, i) => step(`s${i}`, 1797020000000 + i));
  m = apply(m, { type: "history", undo: 100, redo: 0, at: 100, steps: hundred });
  const full = m.log;
  m = apply(m, { type: "history", undo: 100, redo: 0, at: 100, steps: [...hundred.slice(1), step("s100", 1797020000100)] });
  expect(m.log).toHaveLength(full.length + 1);

  // from a Service from before the list, the counts are all there is to compare
  m = apply(m, { type: "history", undo: 5, redo: 0 } as ServerMessage);
  const old = m.log;
  m = apply(m, { type: "history", undo: 5, redo: 0 } as ServerMessage);
  expect(m.log).toBe(old);
});

test("a drag whose every echo is followed by a history still folds into one line each way, with one history line", async () => {
  let m = apply(initial(), await hello());
  const n = m.log.length;
  const key = foldKey({ type: "light", module: "knob", index: 1 });
  const write = (b: number) => JSON.stringify({ type: "light", module: "knob", index: 1, brightness: b, gesture: "g1" });
  const history = (b: number): ServerMessage => ({ type: "history", undo: 1, redo: 0, at: 1, steps: [step(`Knob 1 Light: brightness ${b}`, 1797020000000)] });
  for (const b of [10, 11, 12]) m = apply(apply(sent(m, write(b), key), knobEcho(1, b)), history(b));
  expect(m.log.slice(0, 3)).toEqual([
    '← {"type":"history","undo":1,"redo":0}',
    `← ${JSON.stringify(knobEcho(1, 12))} ×3`,
    `→ ${write(12)} ×3`,
  ]);
  expect(m.log).toHaveLength(n + 3);
  expect(m.history.steps).toEqual([step("Knob 1 Light: brightness 12", 1797020000000)]);
});

const knobEcho = (index: number, brightness: number): LightEcho => ({ type: "light", module: "knob", index, colour: "#ff2200", brightness, effect: "static" });

test("repeated light messages for one Light fold into one log line with a count", async () => {
  let m = apply(initial(), await hello());
  const n = m.log.length;
  m = apply(apply(apply(m, knobEcho(1, 10)), knobEcho(1, 11)), knobEcho(1, 12));
  expect(m.log).toHaveLength(n + 1);
  expect(m.log[0]).toBe(`← ${JSON.stringify(knobEcho(1, 12))} ×3`); // the newest message, and how many
  m = apply(m, knobEcho(2, 12));
  expect(m.log).toHaveLength(n + 2);
  expect(m.log[0]).toBe(`← ${JSON.stringify(knobEcho(2, 12))}`);
  m = apply(apply(m, { type: "screen", module: "dial", brightness: 20 }), { type: "screen", module: "dial", brightness: 21 });
  expect(m.log[0]).toBe(`← ${JSON.stringify({ type: "screen", module: "dial", brightness: 21 })} ×2`);
});

test("a drag folds each direction into one line, past the history line; anything else ends the fold", async () => {
  let m = apply(initial(), await hello());
  const n = m.log.length;
  const key = foldKey({ type: "light", module: "knob", index: 1 });
  const write = (b: number) => JSON.stringify({ type: "light", module: "knob", index: 1, brightness: b, gesture: "g1" });
  m = apply(apply(sent(m, write(10), key), knobEcho(1, 10)), { type: "history", undo: 1, redo: 0 } as ServerMessage);
  m = apply(sent(m, write(11), key), knobEcho(1, 11));
  m = apply(sent(m, write(12), key), knobEcho(1, 12));
  expect(m.log.slice(0, 3)).toEqual([
    '← {"type":"history","undo":1,"redo":0}',
    `← ${JSON.stringify(knobEcho(1, 12))} ×3`,
    `→ ${write(12)} ×3`,
  ]);
  expect(m.log).toHaveLength(n + 3);

  // a Control event, a note, a line sent with no key: each ends the fold
  m = apply(apply(m, { type: "key", module: "key", index: 0, down: true }), knobEcho(1, 13));
  expect(m.log[0]).toBe(`← ${JSON.stringify(knobEcho(1, 13))}`);
  m = sent(connection(m, false), write(14), key);
  expect(m.log[0]).toBe(`→ ${write(14)}`);
  m = sent(sent(m, '{"type":"undo"}'), '{"type":"undo"}');
  expect(m.log.slice(0, 2)).toEqual(['→ {"type":"undo"}', '→ {"type":"undo"}']);
});

test("a write to every Light of a Module folds into one line per Light", async () => {
  let m = apply(initial(), await hello());
  const n = m.log.length;
  for (const b of [10, 11, 12]) {
    m = sent(m, JSON.stringify({ type: "light", module: "fader", brightness: b }), foldKey({ type: "light", module: "fader" }));
    for (let i = 0; i < 5; i++) m = apply(m, { type: "light", module: "fader", index: i, colour: "#ffffff", brightness: b, effect: "static" });
    if (b === 10) m = apply(m, { type: "history", undo: 1, redo: 0 } as ServerMessage);
  }
  expect(m.log).toHaveLength(n + 7); // the write, five echoes, the history
  expect(m.log.filter((l) => l.endsWith(" ×3"))).toHaveLength(6);
});

test("each write's echo stays beside it: Knob 0, then Knob 1, then Knob 0 again", () => {
  const write = (index: number, b: number) => JSON.stringify({ type: "light", module: "knob", index, brightness: b });
  const history = (undo: number) => ({ type: "history", undo, redo: 0 }) as ServerMessage; // as a Service from before the history list sends it
  let m = initial();
  m = apply(apply(sent(m, write(0, 10), foldKey({ type: "light", module: "knob", index: 0 })), knobEcho(0, 10)), history(1));
  m = apply(apply(sent(m, write(1, 20), foldKey({ type: "light", module: "knob", index: 1 })), knobEcho(1, 20)), history(2));
  m = apply(apply(sent(m, write(0, 30), foldKey({ type: "light", module: "knob", index: 0 })), knobEcho(0, 30)), history(3));
  expect(m.log).toEqual([
    `← ${JSON.stringify(history(3))}`, `← ${JSON.stringify(knobEcho(0, 30))}`, `→ ${write(0, 30)}`,
    `← ${JSON.stringify(history(2))}`, `← ${JSON.stringify(knobEcho(1, 20))}`, `→ ${write(1, 20)}`,
    `← ${JSON.stringify(history(1))}`, `← ${JSON.stringify(knobEcho(0, 10))}`, `→ ${write(0, 10)}`,
  ]); // nothing folded: no line stands for more than one message
});

test("the log keeps one fold entry per line past its cap, and still folds there", () => {
  let m = initial();
  for (let i = 0; i < LOG_LINES + 50; i++) m = apply(m, { type: "dial", module: "dial", clicks: 1 });
  expect(m.folds).toHaveLength(m.log.length);
  m = apply(apply(m, knobEcho(1, 10)), knobEcho(1, 11));
  expect(m.log).toHaveLength(LOG_LINES);
  expect(m.folds).toHaveLength(LOG_LINES);
  expect(m.log[0]).toBe(`← ${JSON.stringify(knobEcho(1, 11))} ×2`);
});

/** Every message that reaches `c` until `quietMs` pass with nothing new, the `shown` ones included, oldest first. */
async function everything(c: TestClient, quietMs = 60): Promise<ServerMessage[]> {
  for (let n = -1; n !== c.inbox.length;) { n = c.inbox.length; await Bun.sleep(quietMs); }
  return c.inbox.splice(0);
}
/** Until a message matching `pred` has reached `c`, leaving it in the inbox for `everything`. */
const told = (c: TestClient, pred: (m: any) => boolean) => until(() => c.inbox.some(pred), 3000);
const fed = (m: Mirror, msgs: ServerMessage[]) => msgs.reduce((acc, msg) => apply(acc, msg), m);

test("the Mirror shows what the MasterHub shows: which Placement holds a Place, an Applet's Light over the hand-set one, each Screen's newest picture", async () => {
  const h = await boot();
  await h.joined();
  const c = await h.client();
  let m = apply(initial(), c.hello);
  expect(m.shown.key).toBe(c.hello.shown.key);
  expect(m.shown.dial).toBe(c.hello.shown.dial);

  c.send({ type: "place", applet: "solid", places: ["base", "key:7"], id: "p" });
  await told(c, (x) => x.type === "placement" && x.id === "p");
  await told(c, (x) => x.type === "shown" && x.place === "base" && x.light !== null);
  await told(c, (x) => x.type === "shown" && x.module === "key" && x.r > c.hello.shown.key);
  const msgs = await everything(c);
  m = fed(m, msgs);
  const placement = (msgs.find((x) => x.type === "placement" && x.id === "p") as PlacementInfo).placement;
  expect(holderOf(m, "key:7")?.applet).toBe("solid");
  expect(holderOf(m, "base")?.placement).toBe(placement);
  expect(holderOf(m, "key:6")).toBeUndefined();
  expect(lightShown(m, "base").colour).toBe("#ff0000");
  expect(m.modules!.base.light.colour).toBe("#ffffff"); // the hand-set Light beneath is unchanged
  expect(lightShown(m, "fader:0")).toEqual(m.modules!.fader.faders[0].light); // no Applet there: the hand-set Light
  const screens = msgs.filter((x) => x.type === "shown" && "module" in x && x.module === "key") as { r: number }[];
  expect(m.shown.key).toBe(screens.at(-1)!.r);

  // a Client that connects now is told the same in its hello
  const late = apply(initial(), (await h.client()).hello);
  expect(holderOf(late, "key:7")?.placement).toBe(placement);
  expect(lightShown(late, "base")).toEqual(lightShown(m, "base"));

  // 50 lines from one Placement are one line, the newest with a count
  m = apply(m, { type: "key", module: "key", index: 0, down: true }); // a line that folds with nothing
  const n = m.log.length;
  for (let i = 1; i <= 50; i++) m = apply(m, { type: "applet-log", placement, line: `line ${i}` });
  expect(m.log).toHaveLength(n + 1);
  expect(m.log[0]).toBe(`solid ${placement}: line 50 ×50`);

  c.send({ type: "placement", placement, remove: true, id: "r" });
  await told(c, (x) => x.type === "placement" && x.id === "r");
  await told(c, (x) => x.type === "shown" && x.place === "base" && x.light === null);
  m = fed(m, await everything(c));
  expect(m.placements).toEqual([]);
  expect(holderOf(m, "key:7")).toBeUndefined();
  expect(lightShown(m, "base")).toEqual(m.modules!.base.light);
  expect(lightShown(m, "base").colour).toBe("#ffffff");
});

const echoOf = (placement: string, places: PlaceName[], more: Partial<PlacementInfo> = {}): PlacementEcho =>
  ({ type: "placement", placement, applet: "solid", places, settings: {}, pinned: false, state: "running", error: null, ...more });
const SOLID: AppletInfo = { applet: "solid", name: "Solid", description: "One colour.", places: { keys: { min: 0, max: 15 } }, settings: {}, builtin: true, example: false };

test("Placements keep the Pinned first; a blocked one holds nothing; the Applets listed; a Screen's picture is not logged, a Light's is", async () => {
  let m = apply(initial(), await hello());
  m = apply(m, echoOf("aaaa0001", ["dial", "key:0"]));
  m = apply(m, echoOf("aaaa0002", ["dial"], { pinned: true }));
  m = apply(m, echoOf("aaaa0001", ["dial", "key:0"], { state: "blocked", error: "dial is held by the pinned solid (aaaa0002)" }));
  expect(m.placements.map((p) => p.placement)).toEqual(["aaaa0002", "aaaa0001"]); // the Pinned first; a change keeps no second copy
  expect(m.placements[1]).toEqual({ placement: "aaaa0001", applet: "solid", places: ["dial", "key:0"], settings: {}, pinned: false, state: "blocked", error: "dial is held by the pinned solid (aaaa0002)" });
  expect(holderOf(m, "dial")?.placement).toBe("aaaa0002");
  expect(holderOf(m, "key:0")).toBeUndefined();

  m = apply(m, { type: "applets", applets: [SOLID] });
  expect(m.applets).toEqual([SOLID]);
  expect(m.log[0]).toBe("← applets: solid"); // the list is summed up, as a hello is

  // a Screen's new picture is drawn, not logged: there are ten a second while anything moves
  const n = m.log.length;
  m = apply(m, { type: "shown", module: "dial", r: 5 });
  expect(m.shown.dial).toBe(5);
  expect(m.log).toHaveLength(n);
  // what an Applet shows on a Light is logged, and folds by Light
  const amber: Light = { colour: "#ffaa00", brightness: 10, effect: "breathing" };
  m = apply(apply(m, { type: "shown", place: "fader:1", light: { ...amber, brightness: 20 } }), { type: "shown", place: "fader:1", light: amber });
  expect(m.log).toHaveLength(n + 1);
  expect(m.log[0]).toBe(`← ${JSON.stringify({ type: "shown", place: "fader:1", light: amber })} ×2`);
  expect(lightShown(m, "fader:1")).toEqual(amber);
  m = apply(m, { type: "shown", place: "fader:1", light: null });
  expect(lightShown(m, "fader:1")).toEqual(m.modules!.fader.faders[1].light);

  // a line from a Placement just removed still names its Applet; a line from another Placement folds with nothing
  m = apply(m, { type: "placement", placement: "aaaa0001", removed: true });
  expect(m.placements.map((p) => p.placement)).toEqual(["aaaa0002"]);
  m = apply(m, { type: "applet-log", placement: "aaaa0001", line: "bye" });
  m = apply(m, { type: "applet-log", placement: "aaaa0002", line: "hi" });
  expect(m.log.slice(0, 2)).toEqual(["solid aaaa0002: hi", "solid aaaa0001: bye"]);
});

test("a Service from before Applets sends no applets, placements or shown: the Mirror has none", async () => {
  const { applets: _a, placements: _p, shown: _s, ...old } = await hello();
  const m = apply(initial(), old as Hello);
  expect(m.applets).toEqual([]);
  expect(m.placements).toEqual([]);
  expect(m.shown).toEqual({ lights: {}, key: 0, dial: 0 });
  expect(lightShown(m, "base")).toEqual(m.modules!.base.light);
});

test("a drag on a Light beneath an Applet's: the writes, the echoes and what the Applet shows each fold into one line", () => {
  let m = initial();
  const key = foldKey({ type: "light", module: "fader", index: 1 });
  for (const b of [30, 31, 32]) {
    m = apply(sent(m, JSON.stringify({ type: "light", module: "fader", index: 1, brightness: b, gesture: "g1" }), key), { type: "light", module: "fader", index: 1, colour: "#ffffff", brightness: b, effect: "static" });
    m = apply(m, { type: "shown", place: "fader:1", light: { colour: "#ffaa00", brightness: b, effect: "breathing" } });
  }
  expect(m.log).toHaveLength(3);
  expect(m.log.every((line) => line.endsWith(" ×3"))).toBe(true);
});

test("a Place's label names each Placement with its own state: a running Pin over a blocked one, failed, missing, a blocked one alone", () => {
  const info = (applet: string, name: string): AppletInfo => ({ ...SOLID, applet, name });
  let m = apply(initial(), { type: "applets", applets: [info("preset-dial", "Preset dial"), info("drift", "Drift"), info("picture", "Picture")] });
  const pinWhy = "dial is held by the pinned preset-dial (bbbb0002)";
  m = apply(m, echoOf("bbbb0002", ["dial"], { applet: "preset-dial", pinned: true }));
  m = apply(m, echoOf("bbbb0001", ["dial", "key:0"], { applet: "drift", state: "blocked", error: pinWhy }));

  // the Pin runs, and is named with no word; the blocked Drift is named apart
  expect(placeMarks(m, "dial")).toEqual({
    holder: { name: "Preset dial", pinned: true, title: "Preset dial (bbbb0002), pinned" },
    blocked: { text: "Drift blocked", title: `Drift (bbbb0001): ${pinWhy}` },
    why: `Drift (bbbb0001): ${pinWhy}`,
  });
  // on a Place of the blocked one that the Pin does not hold there is no holder: only the blocked one is named
  expect(placeMarks(m, "key:0")).toEqual({ blocked: { text: "Drift blocked", title: `Drift (bbbb0001): ${pinWhy}` }, why: `Drift (bbbb0001): ${pinWhy}` });
  // several blocked: the first by name, then how many more; the title lists every one
  m = apply(m, echoOf("bbbb0003", ["dial"], { applet: "picture", state: "blocked", error: pinWhy }));
  m = apply(m, echoOf("bbbb0004", ["dial"], { state: "blocked", error: null }));
  expect(placeMarks(m, "dial").blocked).toEqual({
    text: "Drift blocked +2",
    title: [`Drift (bbbb0001): ${pinWhy}`, `Picture (bbbb0003): ${pinWhy}`, "solid (bbbb0004): blocked"].join("\n"),
  });

  // a failed holder and a missing one carry their own word, their error the title; an Applet not listed is named by its id
  m = apply(m, echoOf("bbbb0005", ["key:3"], { applet: "picture", state: "failed", error: "crashed 5 times within 300 s" }));
  m = apply(m, echoOf("bbbb0006", ["key:4"], { applet: "gone", state: "missing", error: "there is no Applet gone" }));
  expect(placeMarks(m, "key:3")).toEqual({ holder: { name: "Picture", pinned: false, word: "failed", title: "crashed 5 times within 300 s" }, why: "crashed 5 times within 300 s" });
  expect(placeMarks(m, "key:4")).toEqual({ holder: { name: "gone", pinned: false, word: "missing", title: "there is no Applet gone" }, why: "there is no Applet gone" });
  // a running holder with a last error says it in its title; a free Place has no marks
  m = apply(m, echoOf("bbbb0007", ["key:5"], { applet: "drift", error: "crashed: it broke" }));
  expect(placeMarks(m, "key:5")).toEqual({ holder: { name: "Drift", pinned: false, title: "Drift (bbbb0007): crashed: it broke" } });
  expect(placeMarks(m, "key:6")).toEqual({});
});

test("the mirror counts a roller's Clicks each way, not netted, apart for each Roller module, and a new hello starts them again", async () => {
  const h = await hello();
  const entry = h.modules.roller;
  expect(entry.kind).toBe("roller");
  let m = apply(initial(), h);
  m = apply(m, { type: "module", module: "roller2", ...entry, present: true, serial: "SERIAL-2" });
  const roller = (module: string, index: number, clicks: 1 | -1): ServerMessage => ({ type: "roller", module, index, clicks });
  for (const msg of [roller("roller", 0, 1), roller("roller", 0, 1), roller("roller", 0, -1), roller("roller", 1, -1)]) m = apply(m, msg);
  expect(m.clicks.roller).toEqual([{ down: 2, up: 1 }, { down: 0, up: 1 }]); // +1 is down, -1 up: the two are not netted
  expect(m.clicks.roller2).toBeUndefined(); // a second Roller module's counts are apart
  m = apply(m, roller("roller2", 1, 1));
  expect(m.clicks.roller2).toEqual([{ down: 0, up: 0 }, { down: 1, up: 0 }]);
  expect(m.clicks.roller).toEqual([{ down: 2, up: 1 }, { down: 0, up: 1 }]);
  expect(rollerClicksOf(m, "roller", 0)).toEqual({ down: 2, up: 1 });
  expect(rollerClicksOf(m, "roller2", 0)).toEqual({ down: 0, up: 0 });
  expect(rollerClicksOf(m, "roller3", 1)).toEqual({ down: 0, up: 0 }); // nothing heard
  expect(m.clicks.knob).toEqual([0, 0, 0]); // the Knobs' and the Dial's are not touched
  expect(m.clicks.dial).toBe(0);
  expect(m.log[0]).toBe('← {"type":"roller","module":"roller2","index":1,"clicks":1}');
  // a roller is a Control of a Roller module only: an event for a Module of another kind, or one not listed, counts nothing
  const same = m.clicks;
  m = apply(m, roller("key", 0, 1));
  m = apply(m, roller("roller9", 0, 1));
  expect(m.clicks).toEqual(same);
  // the counts are not state: a hello starts them again; a Module forgotten takes its own away
  expect(apply(m, h).clicks).toEqual({ knob: [0, 0, 0], dial: 0 });
  m = apply(m, { type: "module", module: "roller2", forgotten: true, present: false });
  expect(m.clicks.roller2).toBeUndefined();
  expect(m.clicks.roller).toEqual([{ down: 2, up: 1 }, { down: 0, up: 1 }]);
});

test("a nudge echo sets that Key's nudge and no other", async () => {
  let m = apply(initial(), await hello());
  const was = m.modules!.key, fader = m.modules!.fader;
  m = apply(m, { type: "nudge", module: "key", index: 7, x: 2, y: -1 });
  expect(m.modules!.fader).toBe(fader); // every other Module's entry is the object it was
  expect(m.modules!.key.keys[7].nudge).toEqual({ x: 2, y: -1 });
  expect(m.modules!.key.keys.map((k) => k.nudge).filter((n) => n.x !== 0 || n.y !== 0)).toHaveLength(1);
  expect(m.modules!.key.keys[7]).toEqual({ ...was.keys[7], nudge: { x: 2, y: -1 } }); // its window, its image and whether it is down are as they were
  expect(was.keys[7].nudge).toEqual({ x: 0, y: 0 }); // the Mirror before is not changed
  // a nudge for a Module that is no Key module, or one the Mirror does not hold, changes nothing but the log
  const dial = m.modules!.dial;
  m = apply(apply(m, { type: "nudge", module: "dial", index: 0, x: 1, y: 1 }), { type: "nudge", module: "key9", index: 0, x: 1, y: 1 });
  expect(m.modules!.dial).toEqual(dial);
  expect(m.modules!.key9).toBeUndefined();
  // a Service from before the nudge sends no such field in its entry: the echo is held all the same
  const old = await hello();
  for (const k of old.modules.key.keys) delete (k as Partial<typeof k>).nudge;
  const o = apply(apply(initial(), old), { type: "nudge", module: "key", index: 3, x: -5, y: 5 });
  expect(o.modules!.key.keys[3].nudge).toEqual({ x: -5, y: 5 });
});

test("a run of nudges on one Key folds into one line each way, as a drag does; another Key's does not", async () => {
  let m = apply(initial(), await hello());
  const n = m.log.length;
  const key = foldKey({ type: "nudge", module: "key", index: 7 });
  expect(key).toBe("nudge:key:7");
  const write = (x: number) => JSON.stringify({ type: "nudge", module: "key", index: 7, x, y: 0, id: `b${x}`, gesture: "g1" });
  const echo = (x: number, index = 7) => ({ type: "nudge" as const, module: "key", index, x, y: 0 });
  m = apply(apply(sent(m, write(1), key), echo(1)), { type: "history", undo: 1, redo: 0 } as ServerMessage);
  m = apply(sent(m, write(2), key), echo(2));
  m = apply(sent(m, write(3), key), echo(3));
  expect(m.log.slice(0, 3)).toEqual([
    '← {"type":"history","undo":1,"redo":0}',
    `← ${JSON.stringify(echo(3))} ×3`,
    `→ ${write(3)} ×3`,
  ]);
  expect(m.log).toHaveLength(n + 3);
  m = apply(m, echo(1, 8));
  expect(m.log[0]).toBe(`← ${JSON.stringify(echo(1, 8))}`);
  expect(m.log).toHaveLength(n + 4);
});

test("a probe echo sets that Key module's probe; a run of them folds into one line each way", async () => {
  let m = apply(initial(), await hello());
  const fader = m.modules!.fader, n = m.log.length;
  expect(m.modules!.key.screen.probe).toBeNull();
  const key = foldKey({ type: "probe", module: "key" });
  expect(key).toBe("probe:key:");
  const write = (at: number) => JSON.stringify({ type: "probe", module: "key", show: "column", at, id: `b${at}` });
  const echo = (at: number) => ({ type: "probe" as const, module: "key", show: "column" as const, at });
  for (const at of [40, 41, 42]) m = apply(sent(m, write(at), key), echo(at));
  expect(m.modules!.key.screen.probe).toEqual({ show: "column", at: 42 });
  expect(m.modules!.fader).toBe(fader); // every other Module's entry is the object it was
  expect(m.log.slice(0, 2)).toEqual([`← ${JSON.stringify(echo(42))} ×3`, `→ ${write(42)} ×3`]);
  expect(m.log).toHaveLength(n + 2);
  m = apply(m, { type: "probe", module: "key", show: "ruler" });
  expect(m.modules!.key.screen.probe).toEqual({ show: "ruler" });
  m = apply(m, { type: "probe", module: "key", show: null });
  expect(m.modules!.key.screen.probe).toBeNull();
  // a probe for a Module that is no Key module, or one the Mirror does not hold, changes nothing but the log
  const dial = m.modules!.dial;
  m = apply(apply(m, { type: "probe", module: "dial", show: "ruler" }), { type: "probe", module: "key9", show: "ruler" });
  expect(m.modules!.dial).toEqual(dial);
  expect(m.modules!.key9).toBeUndefined();
});

test("a windows echo sets that Key module's table and every Key's window by it", async () => {
  let m = apply(initial(), await hello());
  const fader = m.modules!.fader, n = m.log.length;
  expect(m.modules!.key.windows).toEqual({ columns: [[1, 80], [101, 180], [200, 279], [300, 379], [399, 479]], rows: [[0, 74], [97, 174], [196, 271]], custom: false });
  const columns = [[0, 78], [99, 181], [202, 279], [301, 377], [400, 478]] as [number, number][], rows = [[2, 76], [95, 170], [198, 270]] as [number, number][];
  m = apply(m, { type: "windows", module: "key", columns, rows, custom: true, id: "w1" });
  expect(m.modules!.key.windows).toEqual({ columns, rows, custom: true });
  expect(m.modules!.key.keys.map((k) => k.window)).toEqual(keyWindows({ columns, rows }).map((w) => ({ ...w })));
  expect(m.modules!.key.keys[6].window).toEqual({ x: 99, y: 95, width: 83, height: 76 });
  expect(m.modules!.fader).toBe(fader); // no other Module's entry is touched
  expect(m.log).toHaveLength(n + 1);
  expect(m.log[0]).toBe(`← ${JSON.stringify({ type: "windows", module: "key", columns, rows, custom: true, id: "w1" })}`);
  // the default back
  m = apply(m, { type: "windows", module: "key", columns: [[1, 80], [101, 180], [200, 279], [300, 379], [399, 479]], rows: [[0, 74], [97, 174], [196, 271]], custom: false });
  expect(m.modules!.key.windows.custom).toBe(false);
  expect(m.modules!.key.keys.map((k) => k.window)).toEqual(keyWindows().map((w) => ({ ...w })));
  // one about a Module the Mirror does not hold, or one that is no Key module, changes nothing
  const before = m.modules;
  m = apply(m, { type: "windows", module: "key9", columns, rows, custom: true });
  m = apply(m, { type: "windows", module: "dial", columns, rows, custom: true });
  expect(m.modules).toEqual(before);
});

// ---------- every LED its own: what each LED plays, and the shared clock ----------

const BLINK: LedShow = { timeline: { period: 1000, keyframes: [{ at: 0, colour: "#ff0000", fade: false }, { at: 500, colour: "#000000", fade: false }] }, phase: 0, start: 0, placement: "cccc0001" };
const STEADY: LedShow = { timeline: { period: 1, keyframes: [{ at: 0, colour: "#ff0000", fade: false }] }, phase: 0, start: 0, placement: "bbbb0001" };
const CHASE: AppletInfo = { applet: "chase", name: "Chase", description: "", places: { leds: { min: 2, max: 40 } }, settings: {}, builtin: false, example: true };
const BEACON: AppletInfo = { applet: "beacon", name: "Beacon", description: "", places: { leds: { min: 1, max: 22 } }, settings: {}, builtin: false, example: true };
const placed = (placement: string, applet: string, places: PlaceName[]): PlacementInfo => ({ placement, applet, places, settings: {}, pinned: false, state: "running", error: null });

test("a hello gives every LED that is not simply its Light and the shared clock; a later one replaces both; an older Service's gives none", async () => {
  const h = await hello();
  expect(initial()).toMatchObject({ leds: {}, clock: null, hellos: 0 });
  let m = apply(initial(), { ...h, leds: [{ place: "knob:0.1", show: BLINK }, { place: "base.14", show: STEADY }], clock: 5000 });
  expect(m.leds).toEqual({ "knob:0.1": BLINK, "base.14": STEADY });
  expect(m.clock).toBe(5000);
  expect(m.hellos).toBe(1);
  m = apply(m, { ...h, leds: [], clock: 9000 });
  expect(m.leds).toEqual({});
  expect(m.clock).toBe(9000);
  expect(m.hellos).toBe(2);
  // a Service from before every LED its own says neither
  const { leds: _leds, clock: _clock, ...older } = h;
  m = apply(apply(initial(), { ...h, leds: [{ place: "knob:0.1", show: BLINK }], clock: 5000 }), older as Hello);
  expect(m.leds).toEqual({});
  expect(m.clock).toBeNull();
  expect(m.hellos).toBe(2);
});

test("an led message sets, replaces and deletes that LED's entry, each time in a new object, and leaves what the Lights show as it was", async () => {
  const m0 = apply(initial(), await hello());
  const m1 = apply(m0, { type: "led", place: "knob:0.1", show: BLINK });
  expect(m1.leds).toEqual({ "knob:0.1": BLINK });
  expect(m1.leds).not.toBe(m0.leds);
  expect(m1.shown).toBe(m0.shown);
  expect(m1.modules!.knob).toBe(m0.modules!.knob);
  const m2 = apply(m1, { type: "led", place: "knob:0.1", show: STEADY });
  expect(m2.leds).toEqual({ "knob:0.1": STEADY });
  expect(m2.leds).not.toBe(m1.leds);
  const m3 = apply(apply(m2, { type: "led", place: "base.3", show: BLINK }), { type: "led", place: "knob:0.1", show: null });
  expect(m3.leds).toEqual({ "base.3": BLINK });
  expect(m3.leds).not.toBe(m2.leds);
  expect(m3.shown).toBe(m0.shown);
  expect(m3.clock).toBe(m0.clock);
  expect(m3.hellos).toBe(1);
});

test("an led message for a Module the Mirror does not list, or for no LED at all, changes nothing and logs nothing", async () => {
  const m = apply(initial(), await hello());
  expect(m.modules!.knob9).toBeUndefined();
  for (const place of ["knob9:0.1", "base7.3", "knob:0", "key:3", "nothing"]) {
    const after = apply(m, { type: "led", place, show: BLINK });
    expect(after.leds).toBe(m.leds);
    expect(after.log).toBe(m.log);
    expect(apply(m, { type: "led", place, show: null }).log).toBe(m.log);
  }
  // before any hello there is no Module at all
  expect(apply(initial(), { type: "led", place: "knob:0.1", show: BLINK })).toMatchObject({ leds: {}, log: [] });
  // a Module forgotten takes what its LEDs played with it, and one told of afterwards is not drawn
  let gone = apply(apply(m, { type: "module", module: "knob2", ...m.modules!.knob }), { type: "led", place: "knob2:1.0", show: BLINK });
  expect(gone.leds).toEqual({ "knob2:1.0": BLINK });
  gone = apply(gone, { type: "module", module: "knob2", forgotten: true, present: false });
  expect(gone.leds).toEqual({});
  expect(apply(gone, { type: "led", place: "knob2:1.0", show: BLINK }).leds).toEqual({});
});

test("the log says what an LED plays in words, naming the Applet that set it", async () => {
  let m = apply(initial(), await hello());
  m = apply(m, { type: "applets", applets: [CHASE, BEACON] });
  m = apply(apply(m, { type: "placement", ...placed("cccc0001", "chase", ["knob:0.0", "knob:0.1"]) }), { type: "placement", ...placed("bbbb0001", "beacon", ["base.14"]) });
  m = apply(m, { type: "led", place: "knob:0.1", show: BLINK });
  expect(m.log[0]).toBe("← LED 1 of Knob 0 plays a Timeline of 1000 ms (Chase)");
  m = apply(m, { type: "led", place: "base.14", show: STEADY });
  expect(m.log[0]).toBe("← LED 14 of the Base shows #ff0000 (Beacon)");
  m = apply(m, { type: "led", place: "knob:0.1", show: null });
  expect(m.log[1]).toBe("← LED 1 of Knob 0 is its Light's again ×2"); // its own line, the one from before, says the newest
  expect(apply(apply(m, { type: "key", module: "key", index: 0, down: true }), { type: "led", place: "knob:0.1", show: null }).log[0]).toBe("← LED 1 of Knob 0 is its Light's again");
  // an Applet that is not listed goes by its id, and a Placement the Mirror was never told of by its own
  m = apply(apply(m, { type: "placement", ...placed("dddd0001", "glow", ["fader:3.7"]) }), { type: "led", place: "fader:3.7", show: { ...STEADY, placement: "dddd0001" } });
  expect(m.log[0]).toBe("← LED 7 of Fader 3 shows #ff0000 (glow)");
  m = apply(m, { type: "led", place: "fader:3.6", show: { ...BLINK, placement: "eeee0001" } });
  expect(m.log[0]).toBe("← LED 6 of Fader 3 plays a Timeline of 1000 ms (eeee0001)");
});

test("twenty led messages for one LED are one log line with its count, and a Chase set again over three LEDs is three lines", async () => {
  let m = apply(initial(), await hello());
  const n = m.log.length;
  for (let i = 0; i < 20; i++) m = apply(m, { type: "led", place: "knob:0.1", show: { ...BLINK, phase: i } });
  expect(m.log).toHaveLength(n + 1);
  expect(m.log[0]).toBe("← LED 1 of Knob 0 plays a Timeline of 1000 ms (cccc0001) ×20");
  expect(m.leds["knob:0.1"]!.phase).toBe(19);
  // the LEDs of one Placement are told one after another, each time it sets them: each LED keeps its one line
  for (let round = 0; round < 4; round++) for (const led of [0, 1, 2]) m = apply(m, { type: "led", place: `knob:2.${led}`, show: BLINK });
  expect(m.log).toHaveLength(n + 4);
  expect(m.log.slice(0, 3).every((l) => l.endsWith("×4"))).toBe(true);
  // anything else between ends the run
  m = apply(apply(m, { type: "key", module: "key", index: 0, down: true }), { type: "led", place: "knob:0.1", show: BLINK });
  expect(m.log[0]).toBe("← LED 1 of Knob 0 plays a Timeline of 1000 ms (cccc0001)");
});

test("a malformed led message is ignored: nothing is kept of it, nothing is logged and nothing throws, in a hello's list too", async () => {
  const h = await hello();
  const m = apply(apply(initial(), h), { type: "led", place: "knob:0.1", show: BLINK });
  const bad: unknown[] = [
    undefined, // no `show` at all
    "red", 7, {},
    { ...BLINK, timeline: undefined },
    { ...BLINK, timeline: { period: 1000 } },
    { ...BLINK, timeline: { period: 1000, keyframes: [] } },
    { ...BLINK, timeline: { period: 1000, keyframes: "none" } },
    { ...BLINK, timeline: { period: 1000, keyframes: [null] } },
    { ...BLINK, timeline: { period: 1000, keyframes: [{ at: 0, colour: "red", fade: false }] } },
    { ...BLINK, timeline: { period: 1000, keyframes: [{ at: "0", colour: "#ff0000", fade: false }] } },
    { ...BLINK, timeline: { period: "long", keyframes: BLINK.timeline.keyframes } },
    { ...BLINK, phase: undefined },
    { ...BLINK, start: null },
    { ...BLINK, placement: 5 },
  ];
  for (const show of bad) {
    const after = apply(m, { type: "led", place: "knob:0.1", show } as never);
    expect(after).toBe(m); // what the LED played before stays
    expect(apply(m, { type: "led", place: "knob:0.2", show } as never)).toBe(m);
  }
  expect(apply(m, { type: "led", show: BLINK } as never)).toBe(m); // no Place
  // a hello's list keeps the LEDs that are well formed
  const leds = [{ place: "knob:0.0", show: BLINK }, ...bad.map((show) => ({ place: "knob:0.1", show })), { place: "base.3", show: STEADY }, { show: BLINK }, null];
  expect(apply(initial(), { ...h, leds } as never).leds).toEqual({ "knob:0.0": BLINK, "base.3": STEADY });
});

// The entry of every Applet Worker. Told `define`, it imports the Applet's file and posts what the file says of itself. Told
// `start`, it imports the file, builds ctx from what the host told it, calls start(ctx), and from then on relays: Controls,
// Modules coming and going, frame ticks, neighbours, channel messages and the Presets in; pictures, Lights, log lines,
// channel messages and Preset loads out. It checks what it sends, so an Applet's mistake throws where the Applet made it; the
// host checks everything again and trusts nothing.
import { sharedClock } from "../clock";
import { PRESET_SLOTS, SIZES } from "../constants";
import { PHASE_MAX, timelineOf } from "../leds/timeline";
import { lightProps } from "../masterhub";
import type { ControlEvent } from "../messages";
import type { Pixels } from "../pictures";
import type { PlaceName } from "../places";
import * as api from "./api";
import type { AppletDefinition, Base, Channel, Context, Dial, Fader, Key, Knob, Led, LightControl, Neighbours, OtherPlacement, Presets, PresetsCurrent, Roller, SettingSpec, SettingValues, Surface } from "./api";
import { CHANNEL_NAME_MAX, isChannelName, pixelsProblem, type FromWorker, type LedStart, type StartMessage, type ToWorker } from "./protocol";

type Settings = SettingValues<Record<string, SettingSpec>>;

// `import ... from "masterhub"` in an Applet, wherever its file lies, is this Worker's own api module.
Bun.plugin({ name: "masterhub", setup(build) { build.module("masterhub", () => ({ exports: { ...api }, loader: "object" })); } });

const scope = self as unknown as { onmessage: ((ev: MessageEvent<ToWorker>) => void) | null };
const post = (m: FromWorker) => postMessage(m);
const describe = (e: unknown) => (e instanceof Error ? (e.name === "Error" ? e.message : `${e.name}: ${e.message}`) : String(e));

// An uncaught error or an unhandled rejection is the Applet failing: the host is told, and ends the Worker.
process.on("uncaughtException", (e) => post({ type: "error", error: describe(e) }));
process.on("unhandledRejection", (r) => post({ type: "error", error: describe(r) }));

async function load(file: string): Promise<AppletDefinition> {
  const def = (await import(file)).default;
  if (typeof def !== "object" || def === null || typeof def.start !== "function") {
    throw new Error("its default export is not an Applet: export default defineApplet({ name, places, start(ctx) { ... } })");
  }
  return def;
}

async function define(file: string): Promise<void> {
  try {
    const d = await load(file);
    post({ type: "definition", definition: { name: d.name, description: d.description, places: d.places, settings: d.settings } });
  } catch (e) {
    post({ type: "error", error: describe(e) });
  }
}

type Listener = (...args: any[]) => void;
type Emit = (event: string, ...args: unknown[]) => void;

/** A Place's `on`, which takes only the events it names, and the `emit` this file keeps to itself. */
function events(what: string, names: readonly string[]): { on: (event: string, fn: Listener) => void; emit: Emit } {
  const by = new Map<string, Set<Listener>>();
  return {
    on(event, fn) {
      if (!names.includes(event)) throw new TypeError(`${what} has no event ${JSON.stringify(event)}; it has ${names.join(", ")}`);
      if (typeof fn !== "function") throw new TypeError(`${what}.on(${JSON.stringify(event)}) needs a function`);
      by.set(event, (by.get(event) ?? new Set()).add(fn));
    },
    emit(event, ...args) { for (const fn of by.get(event) ?? []) fn(...args); },
  };
}

/** The picture as it is posted (only its three fields), once it is the size the Place takes; otherwise a TypeError. */
function checked(px: unknown, width: number, height: number, what: string): Pixels {
  const bad = pixelsProblem(px, width, height);
  if (bad) throw new TypeError(`${what}: ${bad}`);
  const { data, width: w, height: h } = px as Pixels;
  return { data, width: w, height: h };
}

/** One Placement's ctx, and what the Worker does with each message that follows `start`. */
function placement(m: StartMessage, def: AppletDefinition): { ctx: Context<Settings>; receive(msg: ToWorker): void } {
  let stopping = false;
  /** Shows, Lights and frame requests; nothing more once the stop has begun, as the host would drop it. */
  const send = (msg: FromWorker) => { if (!stopping) post(msg); };
  const everyPlace: { place: { module: string; present: boolean }; emit: Emit }[] = [];

  // Every LED it was told of, by its Place name: one it holds by its own Place and as an LED of a Light it holds is one object.
  const ledBy = new Map<PlaceName, { led: Led & { present: boolean; each: boolean; own: boolean }; emit: Emit }>();
  const ledOf = (s: LedStart): Led => {
    const known = ledBy.get(s.place);
    if (known) return known.led;
    const ev = events(`LED ${s.place}`, ["own", "present"]);
    const led = {
      ...s,
      play(what: unknown, options?: { phase?: number; from?: "epoch" | "now" }) {
        const timeline = timelineOf(what);
        if (typeof timeline === "string") throw new TypeError(`${s.place}: ${timeline}`);
        const phase = options?.phase ?? 0, from = options?.from ?? "epoch";
        if (typeof phase !== "number" || !Number.isInteger(phase) || phase < 0 || phase > PHASE_MAX) throw new TypeError(`${s.place}: phase is a whole number of ms from 0 to ${PHASE_MAX}`);
        if (from !== "epoch" && from !== "now") throw new TypeError(`${s.place}: from is "epoch" or "now"`);
        send({ type: "led", place: s.place, show: { timeline, phase, from } });
      },
      clear() { send({ type: "led", place: s.place, show: null }); },
      on: ev.on,
    };
    ledBy.set(s.place, { led, emit: ev.emit });
    everyPlace.push({ place: led, emit: ev.emit });
    return led;
  };
  // Those it holds by their own Places first, so each is its own from the start whatever a Light's list says of it.
  const leds = m.leds.map(ledOf);

  const light = (place: PlaceName, of: LedStart[]): LightControl => ({
    leds: of.map(ledOf),
    set(l) {
      const props = typeof l === "object" && l !== null ? lightProps(l as Record<string, unknown>) : "a Light is { colour, brightness, effect }";
      if (typeof props === "string") throw new TypeError(`${place}: ${props}`);
      send({ type: "light", place, light: props });
    },
    clear() { send({ type: "light", place, light: null }); },
  });

  const keyBy = new Map<number, { key: { down: boolean }; emit: Emit }>();
  const keys = m.keys.map((k): Key => {
    const ev = events(`Key ${k.index}`, ["down", "up", "present"]);
    const key = {
      ...k,
      show(px: Pixels) { send({ type: "key", index: k.index, pixels: checked(px, ...SIZES.key, `Key ${k.index}`) }); },
      clear() { send({ type: "key", index: k.index, pixels: null }); },
      on: ev.on,
    };
    keyBy.set(k.index, { key, emit: ev.emit });
    everyPlace.push({ place: key, emit: ev.emit });
    return key;
  });

  const rect = m.surface;
  const surface: Surface | undefined = rect === null ? undefined : {
    ...rect,
    show(px) { send({ type: "surface", pixels: checked(px, rect.width, rect.height, "the Surface") }); },
    clear() { send({ type: "surface", pixels: null }); },
  };

  // Faders, Knobs and rollers may be on several Modules, so each is found by its Place name (`fader2:0`).
  const faderBy = new Map<PlaceName, { fader: { at: number }; emit: Emit }>();
  const faders = m.faders.map((f): Fader => {
    const place = `${f.module}:${f.index}`;
    const ev = events(`Fader ${place}`, ["move", "present"]);
    const { leds: of, ...rest } = f;
    const fader = { ...rest, light: light(place, of), on: ev.on };
    faderBy.set(place, { fader, emit: ev.emit });
    everyPlace.push({ place: fader, emit: ev.emit });
    return fader;
  });

  const knobBy = new Map<PlaceName, { knob: { down: boolean }; emit: Emit }>();
  const knobs = m.knobs.map((k): Knob => {
    const place = `${k.module}:${k.index}`;
    const ev = events(`Knob ${place}`, ["turn", "down", "up", "present"]);
    const { leds: of, ...rest } = k;
    const knob = { ...rest, light: light(place, of), on: ev.on };
    knobBy.set(place, { knob, emit: ev.emit });
    everyPlace.push({ place: knob, emit: ev.emit });
    return knob;
  });

  const rollerBy = new Map<PlaceName, Emit>();
  const rollers = m.rollers.map((r): Roller => {
    const place = `${r.module}:${r.index}`;
    const ev = events(`Roller ${place}`, ["turn", "present"]);
    const roller = { ...r, on: ev.on };
    rollerBy.set(place, ev.emit);
    everyPlace.push({ place: roller, emit: ev.emit });
    return roller;
  });

  let dialOf: { dial: { down: boolean }; emit: Emit } | undefined;
  let dial: Dial | undefined;
  if (m.dial) {
    const ev = events("the Dial", ["turn", "down", "up", "present"]);
    const d = {
      ...m.dial,
      show(px: Pixels) { send({ type: "dial", pixels: checked(px, ...SIZES.dial, "the Dial") }); },
      clear() { send({ type: "dial", pixels: null }); },
      on: ev.on,
    };
    dialOf = { dial: d, emit: ev.emit };
    everyPlace.push({ place: d, emit: ev.emit });
    dial = d;
  }

  let base: Base | undefined;
  if (m.base) {
    const ev = events("the Base", ["present"]);
    const { leds: of, ...rest } = m.base;
    const b = { ...rest, light: light(m.base.module, of), on: ev.on };
    everyPlace.push({ place: b, emit: ev.emit });
    base = b;
  }

  // Frame ticks: the host sends one only once the last is answered, so a tick that comes while this one runs is skipped.
  const ticking = new Set<{ fn: (now: number) => unknown }>();
  function frames(fn: (now: number) => void | Promise<void>): () => void {
    if (typeof fn !== "function") throw new TypeError("frames needs a function");
    const entry = { fn };
    ticking.add(entry);
    if (ticking.size === 1) send({ type: "frames", on: true });
    return () => { if (ticking.delete(entry) && ticking.size === 0) send({ type: "frames", on: false }); };
  }
  async function frame(now: number): Promise<void> {
    try { await Promise.all([...ticking].map((e) => e.fn(now))); } finally { send({ type: "framed" }); }
  }

  // Neighbours, as the host last told them: it tells a change, and only a change.
  let beside = m.neighbours;
  const besideFns: (() => void)[] = [];
  function neighbours(key: Key | number): Neighbours {
    const index = typeof key === "object" && key !== null ? key.index : key;
    if (typeof index !== "number" || !keyBy.has(index)) throw new TypeError(`neighbours: Key ${String(index)} is not one of this Placement's Keys`);
    return structuredClone(beside[index] ?? {});
  }

  // Channels: the host is told a name once something listens on it here, and relays to this Worker only what others send.
  const heard = new Map<string, ((msg: unknown, from: OtherPlacement) => void)[]>();
  function channel(name: string): Channel {
    if (!isChannelName(name)) throw new TypeError(`channel: a channel's name is 1 to ${CHANNEL_NAME_MAX} characters`);
    return {
      send(msg) {
        let data: string | undefined;
        try { data = JSON.stringify(msg); } catch (e) { throw new TypeError(`channel ${name}: the message is not JSON: ${describe(e)}`); }
        if (data === undefined) throw new TypeError(`channel ${name}: the message is not JSON`);
        send({ type: "channel", channel: name, data });
      },
      on(fn) {
        if (typeof fn !== "function") throw new TypeError(`channel ${name}: on needs a function`);
        const fns = heard.get(name);
        if (fns) { fns.push(fn); return; }
        heard.set(name, [fn]);
        send({ type: "listen", channel: name });
      },
    };
  }
  /** What another Placement sent: it was JSON when the API sent it, but the host never looks, so text that is not is dropped. */
  function hear(name: string, data: string, from: OtherPlacement): void {
    const fns = heard.get(name);
    if (!fns) return;
    let msg: unknown;
    try { msg = JSON.parse(data); } catch { return; }
    for (const fn of fns) fn(msg, { ...from });
  }

  // The Presets, as the host last told them; a load waits for the host's answer to its request.
  let presetsNow = m.presets;
  const presetFns: ((current: PresetsCurrent) => void)[] = [];
  const loads = new Map<number, { resolve: () => void; reject: (e: Error) => void }>();
  let requests = 0;
  const presets: Presets = {
    list: () => presetsNow.slots.map((p) => p && { ...p }),
    current: () => ({ slot: presetsNow.slot, changed: presetsNow.changed }),
    load(slot) {
      if (!Number.isInteger(slot) || slot < 0 || slot >= PRESET_SLOTS) return Promise.reject(new RangeError(`slot must be an integer 0 to ${PRESET_SLOTS - 1}`));
      if (stopping) return Promise.reject(new Error("this Placement is stopping"));
      const request = ++requests;
      return new Promise<void>((resolve, reject) => {
        loads.set(request, { resolve, reject });
        send({ type: "load-preset", request, slot });
      });
    },
    on(fn) {
      if (typeof fn !== "function") throw new TypeError("presets.on needs a function");
      presetFns.push(fn);
    },
  };

  const stops: (() => unknown)[] = [];
  async function stop(): Promise<void> {
    if (stopping) return;
    stopping = true;
    const done = await Promise.allSettled(stops.map(async (fn) => fn()));
    for (const r of done) if (r.status === "rejected") post({ type: "log", line: `an onStop function failed: ${describe(r.reason)}` });
    post({ type: "stopped" });
  }

  function control(e: ControlEvent): void {
    if (e.type === "key") {
      const k = keyBy.get(e.index);
      if (!k) return;
      k.key.down = e.down;
      k.emit(e.down ? "down" : "up");
    } else if (e.type === "fader") {
      const f = faderBy.get(`${e.module}:${e.index}`);
      if (!f) return;
      f.fader.at = e.at;
      f.emit("move", e.at);
    } else if (e.type === "roller") {
      rollerBy.get(`${e.module}:${e.index}`)?.("turn", e.clicks);
    } else {
      const c = e.type === "knob" ? knobBy.get(`${e.module}:${e.index}`) : dialOf;
      if (!c) return;
      if ("clicks" in e) { c.emit("turn", e.clicks); return; }
      ("knob" in c ? c.knob : c.dial).down = e.down;
      c.emit(e.down ? "down" : "up");
    }
  }

  // What the person chose over the Applet's own defaults. The host has dropped what does not fit the Applet's settings.
  const settings: Record<string, unknown> = {};
  for (const [key, s] of Object.entries(def.settings ?? {})) if ((s as { default?: unknown }).default !== undefined) settings[key] = (s as { default?: unknown }).default;
  Object.assign(settings, m.settings);

  const ctx: Context<Settings> = {
    placement: m.placement,
    settings: Object.freeze(settings) as Settings,
    keys, surface, faders, knobs, rollers, dial, base, leds,
    frames,
    clock: { now: () => sharedClock(m.startedAt) },
    log: (...parts) => post({ type: "log", line: parts.map((p) => (typeof p === "string" ? p : Bun.inspect(p))).join(" ") }),
    onStop(fn) {
      if (typeof fn !== "function") throw new TypeError("onStop needs a function");
      stops.push(fn);
    },
    configDir: m.configDir,
    neighbours,
    onNeighbours(fn) {
      if (typeof fn !== "function") throw new TypeError("onNeighbours needs a function");
      besideFns.push(fn);
    },
    channel,
    presets,
  };

  return {
    ctx,
    receive(msg) {
      if (msg.type === "stop") { void stop(); return; }
      if (stopping) return; // a load still waiting for its answer never settles
      if (msg.type === "frame") void frame(msg.now);
      else if (msg.type === "control") control(msg.event);
      else if (msg.type === "present") {
        // Whether the Module lights each LED is read when it joins, so it is told with its coming: set before anyone is told.
        for (const { led } of ledBy.values()) if (led.module === msg.module) led.each = msg.each;
        for (const p of everyPlace) {
          if (p.place.module !== msg.module || p.place.present === msg.present) continue;
          p.place.present = msg.present;
          p.emit("present", msg.present);
        }
      } else if (msg.type === "led-own") {
        const l = ledBy.get(msg.place);
        if (!l || l.led.own === msg.own) return;
        l.led.own = msg.own;
        l.emit("own", msg.own);
      } else if (msg.type === "neighbours") {
        beside = msg.neighbours;
        for (const fn of besideFns) fn();
      } else if (msg.type === "channel") hear(msg.channel, msg.data, msg.from);
      else if (msg.type === "presets") {
        if (JSON.stringify(msg.presets) === JSON.stringify(presetsNow)) return; // as it was told at its start
        presetsNow = msg.presets;
        for (const fn of presetFns) fn(presets.current());
      } else if (msg.type === "preset-loaded") {
        const load = loads.get(msg.request);
        loads.delete(msg.request);
        if (msg.error === null) load?.resolve(); else load?.reject(new Error(msg.error));
      }
    },
  };
}

async function start(m: StartMessage): Promise<ReturnType<typeof placement> | undefined> {
  try {
    const def = await load(m.file);
    const run = placement(m, def);
    void Promise.resolve(def.start(run.ctx)).catch((e) => post({ type: "error", error: describe(e) }));
    post({ type: "ready" });
    return run;
  } catch (e) {
    post({ type: "error", error: describe(e) });
    return undefined;
  }
}

// Every message after `start` waits for start(ctx) to have been called, and they are handled in the order they came. A ping
// is answered at once, whatever else is going on: only a Worker that never gets back to its messages misses one.
let running: ReturnType<typeof start> | undefined;
scope.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === "ping") post({ type: "pong" });
  else if (m.type === "define") void define(m.file);
  else if (m.type === "start") running = start(m);
  else void running?.then((r) => r?.receive(m));
};

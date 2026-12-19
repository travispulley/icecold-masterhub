// The Shown layer: what every MasterHub shows, Place by Place. Where an Applet shows something on a Place, that; elsewhere the
// hand-set look. It sits between the held state and the Output queue: Lights are queued one property at a time and only what
// differs from what was last queued (but see handLight's `again`); each Screen is composed when something on it changes, at
// most once per frameMs.
//
// Dark is laid over all of it here, and is part of no state: while it is dark each Screen has been sent a black picture and
// brightness 1 and each Light the off effect, and nothing else is sent. Everything is still held, composed and told to Clients
// as ever, so waking only sends what is in force: each Screen its newest picture and its brightness, each Light what differs
// from what its Module holds. Brightness 0 is never sent (it wedges a Key or Dial module), and a Roller module is sent nothing.
//
// A Light of a Module that lights whole Lights (the vendor firmware) cannot show an LED by itself. Where an Applet has set
// an LED of it alone, the whole Light shows one steady colour in place of its Effect (the LED layer says which, leds/show.ts):
// static, in that colour, at the Light's own brightness, sent as any Light is, at the vendor firmware's pace.
import { LIGHT_COUNT, SIZES, type Timings } from "./constants";
import type { Leds } from "./leds/show";
import type { MasterHub } from "./masterhub";
import type { Light, LightKind } from "./messages";
import { hasLights, hasScreen, kindOfName, type ModuleName } from "./modules";
import type { Output } from "./output";
import { black, composeDial, composeKey, type KeyOverlay, type Pixels } from "./pictures";
import { byPlace, isLed, keyWindow, parsePlace, surfaceRect, type PlaceName } from "./places";
import type { LightProp } from "./protocol/reports";

/**
 * To every Client: what an Applet shows on a Light, or what a Light shows while it is steady for an LED set alone on a Module
 * that lights whole Lights (`null`: the hand-set Light shows again); or that a Screen has a new picture.
 */
export type ShownMessage = { type: "shown"; place: PlaceName; light: Light | null } | { type: "shown"; module: ModuleName; r: number };

export interface Shown {
  /**
   * The hand-set Light changed. Each of `again` is queued even where it equals what was last queued, unless an Applet shows its
   * own there: a write to every Light of a Module passes the properties it set, so the Output folds them into one report each.
   */
  handLight(module: ModuleName, index: number, again?: readonly LightProp[]): void;
  handBrightness(module: ModuleName): void;
  /** Any hand-set picture of that Module's Screen changed, or its probe, or a Key module's void or its table of Key windows. */
  handPicture(module: ModuleName): void;
  /** What a Placement shows on a Light: what it leaves out is the hand-set Light's. `null` lets the hand-set Light show. */
  setLight(placement: string, place: PlaceName, light: Partial<Light> | null): void;
  /** A 72x72 picture on one Key of that Key module, laid on its Key slot within its Key window; not smeared, and never nudged. */
  setKey(placement: string, module: ModuleName, index: number, pixels: Pixels | null): void;
  /** One picture of that Key module's Surface of these Keys in size (surfaceRect, by its table of Key windows in force), on every listed Key. */
  setSurface(placement: string, module: ModuleName, keys: number[], pixels: Pixels | null): void;
  /** A 240x240 picture on that Dial module's Screen. */
  setDial(placement: string, module: ModuleName, pixels: Pixels | null): void;
  /** Takes away everything that Placement showed. */
  clear(placement: string): void;
  /**
   * Runs `change`, which changes what shows on Lights in more than one way (what an Applet set for a Light, and through the
   * LED layer the Light's steady colour), and shows each Light it touched once, when it is through: so Clients are told the
   * end state and nothing in between, and the Module is queued only that.
   */
  together(change: () => void): void;
  /** A Module joined: queues all that shows on it; resolves once queued. */
  restore(module: ModuleName): Promise<void>;
  /** The Output dropped what was queued for that Module while it stayed attached: the next showing of each of its Lights queues all of it. */
  lost(module: ModuleName): void;
  /** What shows on that Light now. */
  lightAt(module: ModuleName, index: number): Light;
  /** What shows on each Light where an Applet shows, or that is steady for an LED set alone, in Place order. */
  lights(): { place: PlaceName; light: Light }[];
  /** The steady colour of that Light came, changed or went (the LED layer's `steady`): the Light is shown again. */
  steadyChanged(module: ModuleName, light: number): void;
  /** The picture last composed for that Module's Screen; null before the first, and for a name that has no Screen. */
  jpeg(module: ModuleName): Uint8Array | null;
  revision(module: ModuleName): number;
  /** The number of each Screen's newest picture, by Module name, for every Module with a Screen. */
  revisions(): Record<ModuleName, number>;
  /**
   * Makes every MasterHub dark, or wakes them all. Dark: each attached Screen is sent brightness 1 and a black picture, each
   * Light that is not off the off effect, and from then on nothing that shows is sent (a Module that joins is brought up
   * dark). Waking: each Screen is sent its brightness and its newest picture, each Light what differs from what its Module
   * holds. Nothing held changes either way, and Clients are told nothing here.
   */
  setDark(dark: boolean): void;
  /** Whether it is dark now. */
  dark(): boolean;
  /** Forgets what was shown and composed under a name: its Module was forgotten. */
  drop(module: ModuleName): void;
  /** No compose starts after it; resolves when none is running. */
  stop(): Promise<void>;
}

/** The order a Light's properties are queued in, at a join (restore) as at any change: the Effect first. */
const LIGHT_PROPS = ["effect", "brightness", "colour"] as const;
/** The Place of a Module's Light: the Module's name for a Base, with the Light's index for a Fader or Knob module. */
const placeOf = (module: ModuleName, index: number): PlaceName => (kindOfName(module) === "base" ? module : `${module}:${index}`);
const lightCount = (module: ModuleName) => LIGHT_COUNT[kindOfName(module) as LightKind];

interface Screen {
  module: ModuleName;
  dirty: boolean; // something on it changed since its last compose began
  due: boolean; // a compose is set to begin (on a timer, or in a microtask)
  timer?: ReturnType<typeof setTimeout>;
  running?: Promise<void>;
  began: number; // performance.now() when its last compose began
  jpeg: Uint8Array | null;
  r: number;
  toldAt: number; // performance.now() when Clients were last told of a new picture
  tellTimer?: ReturnType<typeof setTimeout>;
  next: (() => void)[]; // joins waiting for the compose not yet begun
  current: (() => void)[]; // joins waiting for the compose running now
  failing: boolean; // the last compose failed, and that has been logged
}

export function createShown(d: { hub: MasterHub; output: Output; timings: Timings; log: (line: string) => void; tell: (m: ShownMessage) => void; leds?: Pick<Leds, "steady"> }): Shown {
  const { hub, output, timings, log, tell } = d;
  let stopped = false;
  let dark = false;
  /** The brightness a dark Screen is sent: the least there is, as 0 is never sent. */
  const DARK_BRIGHTNESS = 1;

  // --- Lights ---
  const appletLights = new Map<PlaceName, { placement: string; light: Partial<Light> }>();
  // The Light last queued for each Light Place; none where the Output has lost it since (see lost), so all of it goes next time.
  const queued = new Map<PlaceName, Light>();
  const told = new Map<PlaceName, Light>(); // what Clients were last told an Applet shows there, or the Light shows while steady
  const steadied = new Set<PlaceName>(); // the Light Places that showed a steady colour when last shown
  /** While `together` runs: the Lights to show when it ends. */
  let waiting: Map<PlaceName, { module: ModuleName; index: number; again: readonly LightProp[] }> | undefined;
  for (const module of hub.names().filter(hasLights)) hub.lights(module).forEach((l, i) => queued.set(placeOf(module, i), { ...l }));

  function lightAt(module: ModuleName, index: number): Light {
    const hand = hasLights(module) ? hub.lights(module)[index] : undefined;
    if (!hand) throw new RangeError(`${module} has no Light ${index}`);
    const light = { ...hand, ...appletLights.get(placeOf(module, index))?.light };
    // An LED of it set alone on a Module that lights whole Lights: the Light as before, but static in that one colour.
    const steady = d.leds?.steady(module, index);
    return steady === undefined ? light : { ...light, effect: "static", colour: steady };
  }

  /** Queues what differs from what was last queued for that Light, and each of `again` whatever it was; tells Clients what an Applet shows there when that changed. */
  function showLight(module: ModuleName, index: number, again: readonly LightProp[] = []): void {
    if (waiting) { // within `together`: shown once, at its end
      const w = waiting.get(placeOf(module, index));
      waiting.set(placeOf(module, index), { module, index, again: w ? [...new Set([...w.again, ...again])] : again });
      return;
    }
    const place = placeOf(module, index), now = lightAt(module, index), last = queued.get(place);
    // While it is dark nothing is queued, and `queued` goes on saying what the Module holds: waking queues what differs.
    if (!dark) {
      for (const p of LIGHT_PROPS) if (!last || now[p] !== last[p] || again.includes(p)) output.light(module, index, p, now[p]);
      queued.set(place, now);
    }
    const was = told.get(place);
    const steady = d.leds?.steady(module, index) !== undefined;
    if (steady) steadied.add(place); else steadied.delete(place);
    if (!appletLights.has(place) && !steady) {
      if (was) { told.delete(place); tell({ type: "shown", place, light: null }); }
    } else if (!was || LIGHT_PROPS.some((p) => was[p] !== now[p])) {
      told.set(place, now);
      tell({ type: "shown", place, light: { ...now } });
    }
  }

  /**
   * Turns one Light off for the dark. `anyway`: the off effect is queued whatever was last queued (a Module that has just
   * joined holds what it powered up with), and nothing is counted on from then, so waking queues all of the Light.
   */
  function darkenLight(module: ModuleName, index: number, anyway = false): void {
    const place = placeOf(module, index), last = queued.get(place);
    if (anyway || !last) { output.light(module, index, "effect", "off"); queued.delete(place); return; }
    if (last.effect === "off") return;
    output.light(module, index, "effect", "off");
    queued.set(place, { ...last, effect: "off" });
  }

  // --- Screens ---
  const screens = new Map<ModuleName, Screen>();
  /** The Screen of a Key or Dial module, made the first time its name is asked for. */
  const screenOf = (module: ModuleName): Screen => {
    let s = screens.get(module);
    if (!s) {
      if (!hasScreen(module)) throw new RangeError(`${module} has no Screen`);
      // From the clock, as the hand-set image revision is (masterhub.ts), so no number of an earlier run names another picture.
      s = { module, dirty: false, due: false, began: -Infinity, jpeg: null, r: Date.now(), toldAt: -Infinity, next: [], current: [], failing: false };
      screens.set(module, s);
    }
    return s;
  };
  for (const module of hub.names().filter(hasScreen)) screenOf(module);
  // What the Placements show on each Key module's 15 Keys, and on each Dial module.
  const keyOverlays = new Map<ModuleName, ({ placement: string; overlay: KeyOverlay } | null)[]>();
  const overlaysOf = (module: ModuleName) => {
    let o = keyOverlays.get(module);
    if (!o) keyOverlays.set(module, (o = Array(15).fill(null)));
    return o;
  };
  const dialOverlays = new Map<ModuleName, { placement: string; pixels: Pixels }>();
  const refused = new Set<string>(); // Placements whose refused picture has been logged, until one of theirs fits

  /** True when `px` is RGB or RGBA of exactly width x height; otherwise logs it, once per Placement until one fits. */
  function rightSize(placement: string, target: string, px: Pixels, width: number, height: number): boolean {
    const n = width * height;
    if (px.data instanceof Uint8Array && px.width === width && px.height === height && (px.data.length === n * 3 || px.data.length === n * 4)) {
      refused.delete(placement);
      return true;
    }
    if (!refused.has(placement)) {
      refused.add(placement);
      log(`placement ${placement}: a picture for ${target} of ${px.width}x${px.height}, ${px.data?.length} bytes, is not ${width}x${height} RGB or RGBA: refused (further refusals are not logged until one fits)`);
    }
    return false;
  }

  function mark(s: Screen): void {
    s.dirty = true;
    schedule(s);
  }

  /** At once (in a microtask, so changes made together are composed together) when frameMs has passed since the last compose began, else when it has. */
  function schedule(s: Screen): void {
    if (stopped || s.due || s.running) return;
    s.due = true;
    const wait = s.began + timings.frameMs - performance.now();
    if (wait > 0) s.timer = setTimeout(() => void compose(s), wait);
    else queueMicrotask(() => void compose(s));
  }

  /** The Screen's picture from the state as it is now: everything is read before this returns. */
  function pictureNow(module: ModuleName): Promise<Uint8Array> {
    if (kindOfName(module) === "dial") return composeDial(hub.dialImage(module), dialOverlays.get(module)?.pixels ?? null);
    // The nudges go with the hand-set Key images and nowhere else: no overlay is moved by one (pictures.ts).
    // A probe set on the Module is the whole picture, over all of it. Else the void is blacked last, unless that Module's is shown.
    // Every Key window, and so the void, is by the Module's table of Key windows in force.
    const { panel, keys, nudges, void: voidLook, windows } = hub.keyLayers(module);
    return composeKey(panel, keys, nudges, overlaysOf(module).map((o) => o?.overlay ?? null), hub.probe(module), voidLook, windows);
  }

  /**
   * Composes the Screen from the state as it is now, and sends the picture while its Module is attached. One that fails leaves
   * the Screen dirty, so it is tried again frameMs later; it is logged once until a compose succeeds.
   */
  async function compose(s: Screen): Promise<void> {
    s.due = false;
    s.timer = undefined;
    if (stopped) return;
    s.dirty = false;
    s.began = performance.now();
    s.current = s.next;
    s.next = [];
    const picture = pictureNow(s.module);
    s.running = (async () => {
      try {
        const jpeg = await picture;
        s.failing = false;
        s.jpeg = jpeg;
        s.r++;
        if (stopped || screens.get(s.module) !== s) return; // stopped, or its Module was forgotten meanwhile
        if (output.attached(s.module) && !dark) output.picture(s.module, jpeg); // while dark it is composed and told, not sent
        tellPicture(s);
      } catch (e) {
        s.dirty = true;
        if (!s.failing) log(`composing the ${s.module} Screen failed: ${(e as Error).message} (tried again every frame, not logged again until one succeeds)`);
        s.failing = true;
      }
    })();
    await s.running;
    s.running = undefined;
    for (const w of s.current.splice(0)) w();
    if (s.dirty) schedule(s);
  }

  /** Tells Clients the Screen's newest number: at once when shownTellMs has passed since the last, else once it has. */
  function tellPicture(s: Screen): void {
    if (s.tellTimer) return; // one is due, and will carry the newest number
    const say = () => { s.tellTimer = undefined; s.toldAt = performance.now(); tell({ type: "shown", module: s.module, r: s.r }); };
    const wait = s.toldAt + timings.shownTellMs - performance.now();
    if (wait <= 0) say(); else s.tellTimer = setTimeout(say, wait);
  }

  /** Sends a Screen brightness 1 and a black picture; resolves once both are queued. Nothing is sent when it has woken meanwhile. */
  async function darkenScreen(s: Screen): Promise<void> {
    output.brightness(s.module, DARK_BRIGHTNESS);
    const [width, height] = kindOfName(s.module) === "dial" ? SIZES.dial : SIZES.panel;
    const { jpeg } = await black(width, height);
    if (dark && !stopped && screens.get(s.module) === s) output.picture(s.module, jpeg);
  }

  function restoreScreen(s: Screen): Promise<void> {
    if (dark) {
      // Brought up dark. What would show is composed all the same when nothing has been yet, for Clients and for waking.
      if (!s.jpeg && !s.due && !s.running) mark(s);
      return darkenScreen(s);
    }
    output.brightness(s.module, hub.screenBrightness(s.module));
    // A compose running now sends its picture once done, as the Module is attached by now; one that is due, likewise.
    if (s.running) return new Promise((resolve) => s.current.push(resolve));
    if (!s.due) {
      if (s.jpeg) { output.picture(s.module, s.jpeg); return Promise.resolve(); }
      s.dirty = true; // nothing composed yet
    }
    return new Promise((resolve) => { s.next.push(resolve); schedule(s); });
  }

  return {
    handLight(module, index, again = []) {
      const own = appletLights.get(placeOf(module, index))?.light;
      showLight(module, index, again.filter((p) => own?.[p] === undefined));
    },
    handBrightness(module) { if (!dark) output.brightness(module, hub.screenBrightness(module)); },
    handPicture(module) { mark(screenOf(module)); },
    setLight(placement, place, light) {
      const p = parsePlace(place);
      if (!p || isLed(p) || !hasLights(p.module)) throw new RangeError(`${place} has no Light`); // an LED is not a Light: see leds/show.ts
      if (light === null) {
        if (appletLights.get(place)?.placement !== placement) return;
        appletLights.delete(place);
      } else {
        const own: Partial<Light> = {};
        for (const k of LIGHT_PROPS) if (light[k] !== undefined) (own as Record<string, unknown>)[k] = light[k];
        appletLights.set(place, { placement, light: own });
      }
      showLight(p.module, p.index);
    },
    setKey(placement, module, index, pixels) {
      keyWindow(index); // throws for a Key there is not
      const overlays = overlaysOf(module);
      if (pixels === null) {
        if (overlays[index]?.placement !== placement) return;
        overlays[index] = null;
      } else {
        if (!rightSize(placement, `${module}:${index}`, pixels, ...SIZES.key)) return;
        overlays[index] = { placement, overlay: { from: "key", pixels } };
      }
      mark(screenOf(module));
    },
    setSurface(placement, module, keys, pixels) {
      const rect = surfaceRect(keys, hub.windows(module)), overlays = overlaysOf(module);
      if (pixels === null) {
        let changed = false;
        for (const k of keys) if (overlays[k]?.placement === placement) { overlays[k] = null; changed = true; }
        if (changed) mark(screenOf(module));
        return;
      }
      if (!rightSize(placement, "its Surface", pixels, rect.width, rect.height)) return;
      const overlay: KeyOverlay = { from: "surface", rect, pixels };
      for (const k of keys) overlays[k] = { placement, overlay };
      mark(screenOf(module));
    },
    setDial(placement, module, pixels) {
      if (pixels === null) {
        if (dialOverlays.get(module)?.placement !== placement) return;
        dialOverlays.delete(module);
      } else {
        if (!rightSize(placement, module, pixels, ...SIZES.dial)) return;
        dialOverlays.set(module, { placement, pixels });
      }
      mark(screenOf(module));
    },
    together(change) {
      if (waiting) return change(); // already within one
      const mine = (waiting = new Map());
      try { change(); } finally {
        waiting = undefined;
        for (const { module, index, again } of mine.values()) showLight(module, index, again);
      }
    },
    clear(placement) {
      refused.delete(placement);
      for (const [place, shown] of appletLights) {
        if (shown.placement !== placement) continue;
        appletLights.delete(place);
        const p = parsePlace(place)!;
        showLight(p.module, p.index);
      }
      for (const [module, overlays] of keyOverlays) {
        let keys = false;
        overlays.forEach((o, i) => { if (o?.placement === placement) { overlays[i] = null; keys = true; } });
        if (keys) mark(screenOf(module));
      }
      for (const [module, o] of dialOverlays) if (o.placement === placement) { dialOverlays.delete(module); mark(screenOf(module)); }
    },
    restore(module) {
      if (stopped) return Promise.resolve();
      if (hasLights(module)) {
        for (let i = 0; i < lightCount(module); i++) if (dark) darkenLight(module, i, true); else showLight(module, i, LIGHT_PROPS);
        return Promise.resolve();
      }
      return restoreScreen(screenOf(module));
    },
    lost(module) {
      if (hasLights(module)) for (let i = 0; i < lightCount(module); i++) queued.delete(placeOf(module, i));
    },
    lightAt,
    lights() {
      return [...new Set([...appletLights.keys(), ...steadied])].sort(byPlace).map((place) => {
        const p = parsePlace(place)!;
        return { place, light: lightAt(p.module, p.index) };
      });
    },
    steadyChanged(module, light) {
      if (hasLights(module) && light >= 0 && light < lightCount(module)) showLight(module, light);
    },
    setDark(on) {
      if (stopped || on === dark) return;
      dark = on;
      for (const module of hub.names()) {
        if (hasLights(module)) {
          for (let i = 0; i < lightCount(module); i++) if (on) darkenLight(module, i); else showLight(module, i);
        } else if (hasScreen(module)) {
          const s = screenOf(module);
          if (on) { void darkenScreen(s).catch((e) => log(`could not make the ${module} Screen dark: ${(e as Error).message}`)); continue; }
          output.brightness(module, hub.screenBrightness(module));
          // A compose running or due sends its picture itself, now that it is not dark; else the newest one goes.
          if (s.running || s.due) continue;
          if (s.jpeg) output.picture(module, s.jpeg); else mark(s);
        }
      }
    },
    dark: () => dark,
    jpeg: (module) => screens.get(module)?.jpeg ?? null,
    revision: (module) => screenOf(module).r,
    revisions: () => Object.fromEntries(hub.names().filter(hasScreen).map((module) => [module, screenOf(module).r])),
    drop(module) {
      const s = screens.get(module);
      if (s) { clearTimeout(s.timer); clearTimeout(s.tellTimer); s.due = false; s.dirty = false; screens.delete(module); }
      keyOverlays.delete(module);
      dialOverlays.delete(module);
      if (hasLights(module)) for (let i = 0; i < lightCount(module); i++) { queued.delete(placeOf(module, i)); told.delete(placeOf(module, i)); appletLights.delete(placeOf(module, i)); steadied.delete(placeOf(module, i)); }
    },
    async stop() {
      stopped = true;
      for (const s of screens.values()) { clearTimeout(s.timer); clearTimeout(s.tellTimer); s.due = false; }
      await Promise.all([...screens.values()].map((s) => s.running));
      for (const s of screens.values()) for (const w of [...s.next.splice(0), ...s.current.splice(0)]) w();
    },
  };
}

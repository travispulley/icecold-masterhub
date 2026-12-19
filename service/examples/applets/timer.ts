// Timer: a countdown on the Dial. Turn to set it, press to start; press again to pause, and again to go on. At 0 the Dial
// Screen pulses and the Base's Light, when the Placement holds the Base, strobes until you press the Dial. A turn while it is
// paused ends that run and sets the time again.
// Places: the Dial; and the Base, if you like.
// Shows how to: keep a small state machine (set, running, paused, ringing); ask for frame ticks only while something moves
// and stop them when nothing does; time on ctx.clock; give a Light an Effect once and let the Module run it, rather than
// animate the Light from the Applet.
// Try it: place it on the Dial and the Base. Turn the Dial back to 1:00 (four Clicks) and press it; press again to pause.
import { DIAL_SCREEN, defineApplet, draw } from "masterhub";

const { width: W, height: H } = DIAL_SCREEN;
const MOST_MS = 10 * 3600_000; // the longest it can be set to
const R = 106; // the ring's radius
/** The ring-out pulse: from LOW of the colour to all of it and back once every PULSE_MS, drawn PULSE_STEP_MS apart. */
const PULSE_MS = 1000, PULSE_STEP_MS = 100, LOW = 0.2;

type State = { is: "set" } | { is: "running"; ends: number } | { is: "paused"; left: number } | { is: "ringing" };

/** `ms` as the timer shows it: minutes and seconds, with hours once there are any; part of a second counts as a second. */
function readout(ms: number): string {
  const s = Math.ceil(ms / 1000), m = Math.floor(s / 60) % 60, h = Math.floor(s / 3600), ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** The Dial Screen: the ring, `fill` of it left; the time and a word beneath it; behind them, while ringing, a glow. */
function face(o: { fill: number; time: string; below: string; colour: string; glow: number }): string {
  const a = 2 * Math.PI * o.fill, x = W / 2 + R * Math.sin(a), y = H / 2 - R * Math.cos(a);
  const stroke = `fill="none" stroke="${o.colour}" stroke-width="10" stroke-linecap="round"`;
  const ring = o.fill >= 1 ? `<circle cx="${W / 2}" cy="${H / 2}" r="${R}" ${stroke}/>`
    : o.fill <= 0 ? "" : `<path d="M ${W / 2} ${H / 2 - R} A ${R} ${R} 0 ${o.fill > 0.5 ? 1 : 0} 1 ${x.toFixed(1)} ${y.toFixed(1)}" ${stroke}/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#000000"/>`
    + (o.glow > 0 ? `<circle cx="${W / 2}" cy="${H / 2}" r="${R}" fill="${o.colour}" fill-opacity="${o.glow.toFixed(2)}"/>` : "")
    + `<circle cx="${W / 2}" cy="${H / 2}" r="${R}" fill="none" stroke="#303030" stroke-width="10"/>${ring}`
    + `<g font-family="sans-serif" text-anchor="middle" fill="#ffffff"><text x="${W / 2}" y="${H / 2 + 18}" font-size="${o.time.length > 5 ? 44 : 56}" font-weight="bold">${o.time}</text>`
    + `<text x="${W / 2}" y="${H / 2 + 58}" font-size="18" fill="#a0a0a0">${o.below}</text></g></svg>`;
}

export default defineApplet({
  name: "Timer",
  description: "A countdown on the Dial: turn to set, press to start, pause and go on. At 0 the Dial pulses, and the Base's Light strobes if it holds the Base, until you press.",
  places: { dial: true, base: "optional" },
  settings: {
    // Both become waits, so both have a max: any Client can fill in a setting.
    minutes: { type: "number", label: "Set to (minutes)", default: 5, min: 0, max: 600, step: 1 },
    click: { type: "number", label: "Each Click (seconds)", default: 60, min: 1, max: 3600, step: 1 },
    colour: { type: "colour", label: "Colour", default: "#ff7a1a" },
  },
  start(ctx) {
    const dial = ctx.dial!; // it always holds the Dial
    const { colour } = ctx.settings;
    let set = ctx.settings.minutes * 60_000; // what it is set to: where each run starts, and where it goes back to after one
    let state: State = { is: "set" };

    // What the Dial shows now, as SVG; a picture is drawn and sent only when that changes. The ring moves in whole degrees
    // and the pulse in PULSE_STEP_MS steps, so a frame tick between them sends nothing.
    function look(now: number): string {
      const left = state.is === "running" ? Math.max(0, state.ends - now) : state.is === "paused" ? state.left : state.is === "ringing" ? 0 : set;
      const step = Math.floor(now / PULSE_STEP_MS) * PULSE_STEP_MS;
      const glow = state.is === "ringing" ? LOW + (1 - LOW) * (0.5 - 0.5 * Math.cos((2 * Math.PI * step) / PULSE_MS)) : 0;
      const below = { set: set > 0 ? "press to start" : "turn to set", running: "", paused: "paused", ringing: "press" }[state.is];
      return face({ fill: set > 0 ? Math.round((left / set) * 360) / 360 : 0, time: readout(left), below, colour, glow });
    }
    let shown = "", drawing = 0;
    async function paint(): Promise<void> {
      const svg = look(ctx.clock.now());
      if (svg === shown) return;
      shown = svg;
      const n = ++drawing, px = await draw.svg(svg, W, H);
      if (n === drawing) dial.show(px); // a slower draw that a newer one overtook is not shown
    }
    const repaint = () => void paint().catch((e) => ctx.log(`cannot draw the Dial: ${e instanceof Error ? e.message : String(e)}`));

    // Frame ticks only while running or ringing; none while set or paused, when nothing on the Screen moves.
    let stopFrames: (() => void) | undefined;
    function become(next: State): void {
      const was = state.is;
      state = next;
      if (next.is === "running" || next.is === "ringing") stopFrames ??= ctx.frames(tick);
      else { stopFrames?.(); stopFrames = undefined; }
      if (next.is === "ringing") ctx.base?.light.set({ colour, effect: "strobe" }); // once: the Base runs the strobe itself
      else if (was === "ringing") ctx.base?.light.clear(); // the hand-set Light again
      repaint();
    }
    function tick(now: number): Promise<void> {
      if (state.is === "running" && now >= state.ends) become({ is: "ringing" });
      return paint();
    }

    dial.on("turn", (clicks) => {
      if (state.is === "running" || state.is === "ringing") return;
      set = Math.min(MOST_MS, Math.max(0, set + clicks * ctx.settings.click * 1000));
      become({ is: "set" });
    });
    dial.on("down", () => {
      const now = ctx.clock.now();
      if (state.is === "set" && set > 0) become({ is: "running", ends: now + set });
      else if (state.is === "running") become({ is: "paused", left: state.ends - now });
      else if (state.is === "paused") become({ is: "running", ends: now + state.left });
      else if (state.is === "ringing") become({ is: "set" });
    });
    // With the Dial gone nothing can be pressed to stop the ringing, so it stops; a run goes on, on the clock.
    dial.on("present", (present) => { if (!present && state.is === "ringing") become({ is: "set" }); });
    ctx.onStop(() => stopFrames?.());
    repaint();
  },
});

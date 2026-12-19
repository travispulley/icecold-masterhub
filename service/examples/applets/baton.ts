// Baton: a dot that runs along the Keys of its Placement. At an edge where another Baton Placement holds the next Key, the dot is
// handed over and carries on there; with none, it turns. There is one dot among all the Baton Placements, however they are
// arranged and re-arranged.
// Places: 1 to 15 Keys, any shape.
// Shows how to: find the Placements beside your Keys with neighbours(key), and follow changes with onNeighbours; send a channel
// message meant for one Placement, and check what is heard and who sent it; hand state from one Placement to another; keep
// exactly one of something among Placements that come and go, with none of them in charge.
// Try it: place a Baton on Keys 0 and 1, another on Keys 2 and 3, and a third on Keys 7 and 8, just below. A faint bar marks
// each edge the dot can cross. Then remove the one holding the dot: within a second or so the dot starts again in another.
import { defineApplet, draw, type OtherPlacement, type Pixels } from "masterhub";

const SIDES = ["up", "right", "down", "left"] as const; // clockwise
type Side = (typeof SIDES)[number];
const turn = (side: Side, quarters: number) => SIDES[(SIDES.indexOf(side) + quarters + 4) % 4];

/**
 * What Batons say on channel `baton`. Every Baton beats every BEAT_MS, saying whether it holds the dot; that is how each knows
 * which Placements are Batons, and that the dot is somewhere. A pass hands the dot to one Placement: it reaches every Baton,
 * and only the one it names takes it.
 */
type Said = { kind: "beat"; holding: boolean } | { kind: "pass"; to: string; key: number; going: Side };
const BEAT_MS = 250;
const LOST_MS = 1000; // a Baton not heard from for this long has gone; a dot not heard of for this long is lost

/** Any Applet may send on the channel, so nothing heard is taken on trust. */
function isSaid(m: unknown): m is Said {
  if (typeof m !== "object" || m === null) return false;
  const o = m as Record<string, unknown>;
  return (o.kind === "beat" && typeof o.holding === "boolean")
    || (o.kind === "pass" && typeof o.to === "string" && Number.isInteger(o.key) && SIDES.includes(o.going as Side));
}

/** The Key beside Key `index` on that side (rows of five, three rows), or undefined past the edge of the Key module. */
function beside(index: number, side: Side): number | undefined {
  const column = index % 5;
  if (side === "left") return column > 0 ? index - 1 : undefined;
  if (side === "right") return column < 4 ? index + 1 : undefined;
  const i = side === "up" ? index - 5 : index + 5;
  return i >= 0 && i < 15 ? i : undefined;
}

export default defineApplet({
  name: "Baton",
  description: "A dot that runs along its Keys and is handed from one Baton Placement to the next where they touch.",
  places: { keys: { min: 1, max: 15, shape: "any" } },
  settings: {
    colour: { type: "colour", label: "Colour", default: "#ffb040" },
    speed: { type: "number", label: "Keys a second", default: 3, min: 0.5, max: 20 }, // at least 0.5: at most 2 s a Key
  },
  async start(ctx) {
    const { colour, speed } = ctx.settings;
    // What a Key shows: the dot, a faint bar on each side where a Baton holds the next Key, both, or nothing. Every such look is
    // drawn here, once, so a Key changes in the same moment the dot leaves it: a look drawn only when first wanted would come a
    // few ms late, and the next Placement's dot could reach the Screen first. Each is clear where it draws nothing, so the
    // hand-set look shows round it.
    const looks = new Map<string, Pixels>();
    const bars = {
      up: `x="16" y="0" width="40" height="4"`, right: `x="68" y="16" width="4" height="40"`,
      down: `x="16" y="68" width="40" height="4"`, left: `x="0" y="16" width="4" height="40"`,
    };
    const lookOf = (dot: boolean, doors: readonly Side[]) => `${dot ? "dot" : ""} ${doors.join(" ")}`.trim();
    await Promise.all([false, true].flatMap((dot) => Array.from({ length: 16 }, async (_, m) => {
      const doors = SIDES.filter((_, i) => m & (1 << i));
      if (!dot && doors.length === 0) return; // nothing: the Key is cleared instead
      looks.set(lookOf(dot, doors), await draw.svg(`<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 72 72" fill="${colour}">`
        + (dot ? `<circle cx="36" cy="36" r="18"/>` : "") + doors.map((s) => `<rect ${bars[s]} fill-opacity="0.5"/>`).join("") + `</svg>`, 72, 72));
    })));

    const keys = new Map(ctx.keys.map((k) => [k.index, k]));
    const channel = ctx.channel("baton");
    const alive = new Map<string, number>(); // the other Batons, by Placement id, and when each was last heard
    let at: number | undefined; // the Key the dot is on, while this Placement holds it
    let going: Side = "right";
    let seen = ctx.clock.now(); // when the dot was last known to be somewhere: a new Baton waits LOST_MS before making one
    let stepTimer: ReturnType<typeof setTimeout> | undefined;

    const isBaton = (p: OtherPlacement | undefined): p is OtherPlacement => p !== undefined && alive.has(p.placement);

    /** Shows a Key's look as it is now, when that has changed. */
    const painted = new Map<number, string>();
    function paint(index: number): void {
      const look = lookOf(at === index, SIDES.filter((s) => isBaton(ctx.neighbours(index)[s])));
      if (painted.get(index) === look) return;
      painted.set(index, look);
      const key = keys.get(index)!;
      if (look === "") key.clear(); else key.show(looks.get(look)!);
    }
    const paintAll = () => { for (const index of keys.keys()) paint(index); };

    /** The dot is here now, at that Key, going that way. */
    function take(index: number, side: Side): void {
      at = index;
      going = side;
      seen = ctx.clock.now();
      channel.send({ kind: "beat", holding: true } satisfies Said); // so the others know at once
      paint(index);
      stepTimer = setTimeout(step, 1000 / speed);
    }

    /**
     * One step: straight on while it can; at an edge, into a Baton that holds the next Key that way, else turning to either side
     * it can go (its own Key or a Baton's), at random, else back the way it came. One Key on its own, with no Baton beside it, keeps the dot.
     */
    function step(): void {
      const from = at!;
      const [a, b] = Math.random() < 0.5 ? [1, -1] : [-1, 1];
      for (const side of [going, turn(going, a), turn(going, b), turn(going, 2)]) {
        const next = beside(from, side);
        if (next === undefined) continue;
        if (keys.has(next)) {
          at = next;
          going = side;
          paint(from);
          paint(next);
          stepTimer = setTimeout(step, 1000 / speed);
          return;
        }
        const other = ctx.neighbours(from)[side];
        if (isBaton(other)) { // handed over, meant for that one Placement alone
          // The dot leaves this Key before the pass goes: the Service handles what one Placement sends in order, so the other
          // cannot show the dot while it still shows here.
          at = undefined;
          paint(from);
          seen = ctx.clock.now();
          channel.send({ kind: "pass", to: other.placement, key: next, going: side } satisfies Said);
          return;
        }
      }
      stepTimer = setTimeout(step, 1000 / speed);
    }

    channel.on((msg, from) => {
      if (!isSaid(msg)) return;
      const now = ctx.clock.now();
      alive.set(from.placement, now);
      if (msg.kind === "beat" && msg.holding) {
        seen = now;
        // Two dots (two Batons each made one): the one with the lower Placement id keeps its dot, so both settle on the same one.
        if (at !== undefined && from.placement < ctx.placement) {
          clearTimeout(stepTimer);
          const was = at;
          at = undefined;
          paint(was);
        }
      } else if (msg.kind === "pass") {
        seen = now;
        // Only the Placement it names takes it, and only one dot: a pass to one that already has the dot is let go. A Key that is
        // no longer its own (the Placements were re-arranged meanwhile) starts it on its first Key instead.
        if (msg.to === ctx.placement && at === undefined) take(keys.has(msg.key) ? msg.key : ctx.keys[0].index, msg.going);
      }
    });

    /**
     * Each beat: say whether this one holds the dot, forget Batons not heard from, and redraw the bars. With no dot anywhere for
     * LOST_MS (at the start, or once the Placement holding it has gone), the one with the lowest id among those alive makes one,
     * so only one does. Nothing can be handed on from onStop: what a stopping Placement sends is not relayed.
     */
    function beat(): void {
      const now = ctx.clock.now();
      channel.send({ kind: "beat", holding: at !== undefined } satisfies Said);
      for (const [id, heard] of alive) if (now - heard > LOST_MS) alive.delete(id);
      if (at !== undefined) seen = now;
      else if (now - seen > LOST_MS && [...alive.keys()].every((id) => ctx.placement < id)) take(ctx.keys[0].index, "right");
      paintAll();
    }
    const beats = setInterval(beat, BEAT_MS);
    ctx.onNeighbours(paintAll);
    ctx.onStop(() => { clearInterval(beats); clearTimeout(stepTimer); });
    beat();
  },
});

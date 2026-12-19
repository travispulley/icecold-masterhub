// Test fixture: logs what it is told of the other Placements. At its start, and whenever they change, `neighbours <json>`: the
// neighbours of each of its Keys, by index. At its start, and on every presets event, `presets <slot> <changed>`. A Key down
// sends `{ at: ctx.clock.now() }` on channel `echo`, and each message it hears there is logged as `heard <from.applet> <at>`.
// A Key down on its last Key also loads Preset slot `slot` (default 1) and logs the refusal, if there is one. It listens on
// the channel before it logs anything, so once a test sees a line from it, it hears every message sent after.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Echo",
  description: "Logs its neighbours, the Presets, and what it hears on channel echo.",
  places: { keys: { min: 1, max: 15 } },
  settings: { slot: { type: "number", label: "Preset slot its last Key loads", min: 0, max: 5, step: 1, default: 1 } },
  start(ctx) {
    const echo = ctx.channel("echo");
    echo.on((msg, from) => ctx.log(`heard ${from.applet} ${(msg as { at?: number }).at}`));
    const beside = () => ctx.log(`neighbours ${JSON.stringify(Object.fromEntries(ctx.keys.map((k) => [k.index, ctx.neighbours(k)])))}`);
    const presets = (now: { slot: number | null; changed: boolean }) => ctx.log(`presets ${now.slot} ${now.changed}`);
    beside();
    ctx.onNeighbours(beside);
    presets(ctx.presets.current());
    ctx.presets.on(presets);
    const last = ctx.keys.at(-1);
    for (const k of ctx.keys) {
      k.on("down", () => {
        echo.send({ at: ctx.clock.now() });
        if (k === last) ctx.presets.load(ctx.settings.slot).catch((e: Error) => ctx.log(e.message));
      });
    }
  },
});

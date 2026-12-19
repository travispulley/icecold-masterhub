// Test fixture: holds one roller, and logs each of its turns as `<place> turn <clicks>`.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Roll",
  description: "Logs each turn of its one roller.",
  places: { rollers: { min: 1, max: 1 } },
  start(ctx) {
    const [r] = ctx.rollers;
    ctx.log(`roller ${r.module}:${r.index}`);
    r.on("turn", (clicks) => ctx.log(`${r.module}:${r.index} turn ${clicks}`));
  },
});

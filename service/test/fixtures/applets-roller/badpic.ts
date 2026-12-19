// Test fixture: holds a roller and sends a picture for a Key, which it does not hold: the types give a roller no picture, and the
// Worker's own channel to the Service takes what they refuse. It logs `asked` when it has, and `turn <clicks>` for each turn it hears.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Bad Pic",
  description: "Asks for a picture on a roller's Module.",
  places: { rollers: { min: 1, max: 2 } },
  start(ctx) {
    postMessage({ type: "key", index: 0, pixels: null });
    ctx.log("asked");
    for (const r of ctx.rollers) r.on("turn", (clicks) => ctx.log(`turn ${clicks}`));
  },
});

// Test fixture: holds a roller and asks for a Light on it. Through the Worker's own channel to the Service, since the types give
// a roller no Light. It logs `asked` when it has, and `turn <clicks>` for each turn it hears after, so a test sees it went on running.
import { defineApplet } from "masterhub";

export default defineApplet({
  name: "Bad Roll",
  description: "Asks for a Light on a roller.",
  places: { rollers: { min: 1, max: 2 } },
  start(ctx) {
    postMessage({ type: "light", place: "roller:0", light: { colour: "#ff0000", effect: "static" } });
    postMessage({ type: "light", place: "roller:0", light: null });
    ctx.log("asked");
    for (const r of ctx.rollers) r.on("turn", (clicks) => ctx.log(`turn ${clicks}`));
  },
});

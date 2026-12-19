// Test fixture: a definition whose `leds` is not a count.
import { defineApplet } from "masterhub";

export default defineApplet({ name: "LEDs Odd", places: { leds: true as never }, start() {} });

// Test fixture: a definition whose places allow no Place at all.
import { defineApplet } from "masterhub";

export default defineApplet({ name: "LEDs Zero", places: { leds: { min: 0, max: 0 } }, start() {} });

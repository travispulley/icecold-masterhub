// The Bench's words for Places, pure and with nothing of the Bench's own behind them: only the Service's Place names. The
// Mirror's log, the pick bar, the inspector and the Tour all say a Place through these, so none of them needs another.
import type { Kind } from "../src/messages";
import { byName } from "../src/modules";
import { byPlace, isLed, parsePlace, type LedPlace, type PlaceName } from "../src/places";

/** Numbers as a person reads a run of them: "3", "0, 1", "0 to 2", "0 to 2, 5". */
function runsOf(numbers: number[]): string {
  const n = [...numbers].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < n.length;) {
    let j = i;
    while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++;
    parts.push(j === i ? String(n[i]) : j === i + 1 ? `${n[i]}, ${n[j]}` : `${n[i]} to ${n[j]}`);
    i = j + 1;
  }
  return parts.join(", ");
}

/** The Light of an LED in words: "Knob 0", "Fader 3 of fader2", "the Base", "the Base base2". */
function lightWords(p: LedPlace): string {
  const first = p.module === p.of;
  if (p.of === "base") return `the Base${first ? "" : ` ${p.module}`}`;
  return `${p.of === "knob" ? "Knob" : "Fader"} ${p.light}${first ? "" : ` of ${p.module}`}`;
}

/** An LED in words: "LED 2 of Knob 0", "LED 14 of the Base", "LED 7 of Fader 3 of fader2", "LED 0 of the Base base2". Anything that is not an LED's Place name is given back as it is. */
export function ledWords(place: PlaceName): string {
  const p = parsePlace(place);
  return p && isLed(p) ? `LED ${p.led} of ${lightWords(p)}` : place;
}

/**
 * The Places as a person reads them: "Keys 0 to 4, the Dial". Places on a later Module of a kind (a Placement of the person's
 * that the Tour takes away and puts back) say which: "Keys 0 to 4 of key2, the Dial dial2". LEDs come after everything else,
 * a run for each Light, in Place order: "Key 0, LEDs 0 to 2 of Knob 0, LED 14 of the Base".
 */
export function placesText(places: PlaceName[]): string {
  const parsed = places.map((p) => parsePlace(p)!);
  const modulesOf = (kind: Kind) => [...new Set(parsed.filter((p) => p.kind === kind).map((p) => p.module))].sort(byName);
  const runs = (kind: Kind, one: string, many: string): string[] => modulesOf(kind).map((module) => {
    const n = parsed.filter((p) => p.kind === kind && p.module === module).map((p) => p.index); // by kind too: an LED is on a Module of another kind
    return `${n.length === 1 ? one : many} ${runsOf(n)}${module === kind ? "" : ` of ${module}`}`;
  });
  const leds = parsed.filter(isLed).sort((a, b) => byPlace(a.name, b.name));
  const lights = [...new Set(leds.map((p) => p.lightPlace))];
  const ledRuns = lights.map((light) => {
    const of = leds.filter((p) => p.lightPlace === light);
    return `${of.length === 1 ? "LED" : "LEDs"} ${runsOf(of.map((p) => p.led))} of ${lightWords(of[0])}`;
  });
  const single = (kind: Kind, word: string): string[] => modulesOf(kind).map((module) => (module === kind ? `the ${word}` : `the ${word} ${module}`));
  return [...runs("key", "Key", "Keys"), ...runs("fader", "Fader", "Faders"), ...runs("knob", "Knob", "Knobs"), ...runs("roller", "roller", "rollers"), ...single("dial", "Dial"), ...single("base", "Base"), ...ledRuns].join(", ");
}

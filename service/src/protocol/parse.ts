// Input reports to Control changes, from protocol.md's tables for each Module's Controls. Pure: nothing here holds state.
import type { InputChange, Kind } from "../messages";

/** Where one Module's Controls are held: its Keys or Knobs down, its Fader positions, its Dial down. A Module uses only its own kind's part. */
export interface Controls { keys: boolean[]; faders: number[]; knobs: boolean[]; dial: boolean }
export type { InputChange };

/** Input report 1 is `01 <tag> <len LE16> <payload>`; the payload is `<event> <count> <values...>`. */
export function parseInput(kind: Kind, report: Uint8Array, held: Controls): InputChange[] {
  if (report.length < 6 || report[0] !== 0x01) return [];
  const len = report[2] | (report[3] << 8);
  const payload = report.subarray(4, 4 + len); // hidraw reads are padded: trim to the declared length
  const [tag, event, count] = [report[1], payload[0], payload[1]];
  const values = payload.subarray(2, 2 + count);
  if (values.length < count) return [];

  if (kind === "key" && tag === 0x34 && event === 0x02 && count === 15) {
    return diff(values, held.keys, (index, v) => ({ type: "key", index, down: v === 1 }), (v) => v === 1);
  }
  if (kind === "fader" && tag === 0x2a && event === 0x02 && count === 5) {
    const out: InputChange[] = [];
    values.forEach((at, index) => { if (at <= 100 && at !== held.faders[index]) out.push({ type: "fader", index, at }); });
    return out;
  }
  if (kind === "knob" && tag === 0x2a && count === 3) {
    if (event === 0x00) { // turn: 01 clockwise, 00 counter-clockwise, ff not turned
      const out: InputChange[] = [];
      values.forEach((v, index) => { if (v === 1) out.push({ type: "knob", index, clicks: 1 }); else if (v === 0) out.push({ type: "knob", index, clicks: -1 }); });
      return out;
    }
    if (event === 0x03) return diff(values, held.knobs, (index, v) => ({ type: "knob", index, down: v === 1 }), (v) => v === 1);
  }
  if (kind === "roller" && tag === 0x2a && event === 0x01 && count === 2) { // a step of each roller: 01 one way, 00 the other, ff not stepped (protocol.md)
    const out: InputChange[] = [];
    values.forEach((v, index) => { if (v === 1) out.push({ type: "roller", index, clicks: 1 }); else if (v === 0) out.push({ type: "roller", index, clicks: -1 }); });
    return out;
  }
  if (kind === "dial" && tag === 0x44 && count === 1) {
    if (event === 0x03) return values[0] === 0 ? [{ type: "dial", clicks: 1 }] : values[0] === 1 ? [{ type: "dial", clicks: -1 }] : []; // opposite of the Knob module's bytes
    if (event === 0x04 && (values[0] === 0 || values[0] === 1) && (values[0] === 1) !== held.dial) return [{ type: "dial", down: values[0] === 1 }];
  }
  return [];
}

/** One change per slot whose state differs from the held one. */
function diff(values: Uint8Array, held: boolean[], make: (index: number, v: number) => InputChange, down: (v: number) => boolean): InputChange[] {
  const out: InputChange[] = [];
  values.forEach((v, index) => { if (down(v) !== held[index]) out.push(make(index, v)); });
  return out;
}

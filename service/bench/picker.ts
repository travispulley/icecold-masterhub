// The Bench's colour picker: a disc where one press or drag chooses hue and saturation together, eight swatches, the person's
// last six colours, and a hex field. It has no brightness of its own: a Light has a brightness slider, and every colour the
// disc gives is at full strength. The arithmetic is in colour.ts; this file is the part that needs a browser.
import { discColour, discPixels, discPlace, parseHex, RECENT, remember, SWATCHES } from "./colour";

/** What the picker tells its owner: the four calls of a LiveSender, so one drag or one run of key presses is one undo step. */
export interface PickerEdits {
  /** A colour from a drag under way. */
  input(colour: string): void;
  /** A colour from a key press on the disc. */
  step(colour: string): void;
  /** A chosen colour: the end of a drag, a swatch, a hex typed in. */
  commit(colour: string): void;
  /** The edit ended with no new colour (the drag was taken away, the disc lost the focus). */
  end(): void;
}

export interface Picker {
  node: HTMLElement;
  /** Shows the Light's colour, unless the person is mid-edit. */
  show(colour: string): void;
  /** The owner's edit has ended: the picker follows show() again. */
  ended(): void;
}

/** The disc's width on the page, in CSS px. */
const DISC = 208;
const STORE = "masterhub.bench.recent-colours";

function loadRecent(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(STORE) ?? "[]");
    return Array.isArray(list) ? list.reduceRight<string[]>((all, c) => (typeof c === "string" ? remember(all, c) : all), []) : [];
  } catch {
    return []; // no storage, or not ours: start empty
  }
}

/** The disc's pixels, drawn once per size: the inspector is rebuilt at every selection. */
const drawn = new Map<number, ImageData>();
function discImage(px: number): ImageData {
  let image = drawn.get(px);
  if (!image) drawn.set(px, (image = new ImageData(discPixels(px), px, px)));
  return image;
}

export function colourPicker(edits: PickerEdits): Picker {
  let current = "#ffffff"; // the colour shown
  let place = { hue: 0, sat: 0 }; // where the marker is
  let busy = false; // mid-edit: show() waits
  let dragging = false;

  const canvas = document.createElement("canvas");
  const px = Math.round(DISC * Math.min(2, window.devicePixelRatio || 1));
  canvas.width = canvas.height = px;
  canvas.getContext("2d")!.putImageData(discImage(px), 0, 0);
  const marker = document.createElement("i");
  const disc = document.createElement("div");
  disc.className = "disc";
  disc.tabIndex = 0;
  disc.setAttribute("role", "group");
  disc.setAttribute("aria-label", "Colour: hue round the disc, paler toward the centre. Drag, or move with the arrow keys.");
  disc.append(canvas, marker);

  const hex = document.createElement("input");
  hex.type = "text";
  hex.className = "hex";
  hex.maxLength = 7;
  hex.spellcheck = false;
  hex.setAttribute("aria-label", "Colour as hex");

  const swatch = (colour: string | undefined): HTMLButtonElement => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "swatch";
    if (colour === undefined) { b.disabled = true; return b; }
    b.style.background = colour;
    b.title = colour;
    b.addEventListener("click", () => choose(colour));
    return b;
  };
  const fixed = document.createElement("div");
  fixed.className = "swatches";
  fixed.append(...SWATCHES.map(swatch));
  const recent = document.createElement("div");
  recent.className = "swatches";
  const drawRecent = () => {
    const list = loadRecent();
    recent.replaceChildren(...Array.from({ length: RECENT }, (_, i) => swatch(list[i])));
  };
  const keep = (colour: string) => {
    try { localStorage.setItem(STORE, JSON.stringify(remember(loadRecent(), colour))); } catch { /* no storage: nothing is kept */ }
    drawRecent();
  };

  const draw = () => {
    const r = place.sat * 50, a = (place.hue * Math.PI) / 180;
    marker.style.left = `${50 + r * Math.cos(a)}%`;
    marker.style.top = `${50 - r * Math.sin(a)}%`;
    marker.style.background = current;
    if (document.activeElement !== hex) hex.value = current;
  };
  /** The marker goes where the person put it, not where the rounded colour would sit, so it never jitters under the pointer. */
  const move = (hue: number, sat: number) => {
    place = { hue, sat: Math.min(1, Math.max(0, sat)) };
    current = discColour(place.hue, place.sat);
    draw();
  };
  const choose = (colour: string) => {
    current = colour;
    place = discPlace(colour);
    draw();
    keep(colour);
    edits.commit(colour);
  };

  const under = (ev: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    const x = ((ev.clientX - box.left) / box.width) * 2 - 1, y = 1 - ((ev.clientY - box.top) / box.height) * 2;
    move((Math.atan2(y, x) * 180) / Math.PI, Math.hypot(x, y)); // past the rim is the rim
  };
  disc.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    disc.setPointerCapture(ev.pointerId);
    busy = dragging = true;
    under(ev);
    edits.input(current);
  });
  disc.addEventListener("pointermove", (ev) => {
    if (!dragging) return;
    under(ev);
    edits.input(current);
  });
  disc.addEventListener("pointerup", () => {
    if (!dragging) return;
    dragging = false;
    keep(current);
    edits.commit(current);
  });
  disc.addEventListener("pointercancel", () => { dragging = false; edits.end(); });
  disc.addEventListener("keydown", (ev) => {
    // the arrow keys push the marker the way they point: 4% of the disc's radius, or 1% with Shift
    const by: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    const d = by[ev.key];
    if (!d || ev.ctrlKey || ev.altKey || ev.metaKey) return;
    ev.preventDefault();
    busy = true;
    const size = ev.shiftKey ? 0.01 : 0.04, angle = (place.hue * Math.PI) / 180;
    const x = place.sat * Math.cos(angle) + d[0] * size, y = place.sat * Math.sin(angle) + d[1] * size;
    move((Math.atan2(y, x) * 180) / Math.PI, Math.hypot(x, y));
    edits.step(current);
  });
  disc.addEventListener("blur", () => { if (!dragging) edits.end(); });

  /** The hex field: Enter or leaving it takes what was typed, if it is a colour; then it shows the Light's colour again. Untouched, it sends nothing. */
  let touched = false;
  const typed = () => {
    const colour = touched ? parseHex(hex.value) : null;
    touched = false;
    if (colour !== null && colour !== current) choose(colour);
    hex.value = current;
  };
  hex.addEventListener("focus", () => hex.select());
  hex.addEventListener("input", () => { touched = true; });
  hex.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") typed();
    else if (ev.key === "Escape") { touched = false; hex.blur(); }
  });
  hex.addEventListener("blur", typed);

  const node = document.createElement("div");
  node.className = "picker";
  const last = document.createElement("div");
  last.className = "last";
  last.append(recent, hex);
  node.append(disc, fixed, last);
  drawRecent();
  draw();

  return {
    node,
    show(colour) {
      if (busy || colour === current) return;
      current = colour;
      place = discPlace(colour);
      draw();
    },
    ended() { if (!dragging) busy = false; },
  };
}

// The Bench page: draws the Mirror and sends writes. It draws only what the Service sends, never what it sent.
import type { AppletInfo, SettingSpec } from "../src/applets/definitions";
import type { SettingValue } from "../src/arrangement";
import { MAX_IMAGE_BYTES, MAX_PRESET_NAME, PRESET_SLOTS, SIZES } from "../src/constants";
import { LEDS } from "../src/leds/layout";
import { FRAME_MS } from "../src/leds/timeline";
import type { Cells, Turn } from "../src/lie";
import {
  EFFECTS, type DarkWrite, type Effect, type FileHeader, type FileMessage, type ImageHeader, type KeyEntry, type Kind, type Light, type LightKind, type LightWrite, type ModuleEntry, type ModuleWrite,
  type Nudge, type NudgeWrite, type Operation, type PlacementEcho, type PlacementInfo, type PlacementWrite, type PlaceWrite, type PresetWrite, type ProbeEcho, type ProbePicture,
  type ProbeWrite, type ScreenWrite, type SettingsWrite,
  type ServerMessage, type SimulateWrite, type UndoWrite, type VoidLook, type WindowsEcho, type WindowsWrite,
} from "../src/messages";
import { isLightKind, kindOf, numberOf, spoken, type ModuleName } from "../src/modules";
import type { DarkWhen, FirstTouch } from "../src/settings";
import { DEFAULT_WINDOWS, ledPlace, ledPlacesOf, lightPlaceOf, parsePlace, placesOf, sameWindows, type PlaceName, type Rect, type WindowTable } from "../src/places";
import { appletSections, canTake, formFields, movedByPin, nextSettings, problem, settingEdits, settingsAnswered, settingsSent, sharing, toggle, type Picking, type Unanswered } from "./arrange";
import { boardOf, controlCells, upFraction, type Board, type Piece } from "./board";
import { DARK_BAR, darkNote, darkNowLabel, FIRST_TOUCH_CHOICES, minutesApply, minutesWrite, SETTINGS_PANEL_KEY, settingsOpen, WHEN_CHOICES } from "./dark";
import { aloneLine, anyMoves, anyWholeLights, BASE_TURN, clockNow, dotAt, dotLook, dotOf, dotShade, ledFacts, lightWhole, shade, wholeLightsLine, type Watching } from "./leds";
import { HISTORY_PANEL_KEY, historyRows, jumpFor, jumpWrite, panelOpen, rowKey, type HistoryRow } from "./history";
import { moduleSel, moduleTitle, named, neverSeen, rollerLine, seatLine, sections, sectionTitle, selection, swaps, whyNotForgotten, type Section } from "./desk";
import { historyKey, liveSender, newestPicture, nextGesture, NotSent, sendOver, type NewestPicture } from "./live";
import { apply, appletName, clicksOf, connection, foldKey, holderOf, initial, isAppletLine, lightShown, placeMarks, rollerClicksOf, sent, type Mirror } from "./mirror";
import { Holds, keyOperation, moduleOf, moveTo, partOf, turn, wheelClicks, type Part } from "./operate";
import { colourPicker, type Picker } from "./picker";
import {
  BACK_TO_DEFAULT, echoPaced, emptyWalk, keyGoesTo, keyPixels, lineOf, nudgedBy, nudgeRun, nudgeStep, pictureOf, pixelScale, pixelWords, probeOf, probeStart,
  probeStep, probeWords, turnedRect, USE_WINDOWS, VOID_HINT, VOID_LABEL, voidHatch, voidOf, voidWrite, WALK, walkAny, walkKeeper, walkLines, walkMove, walkRecorded, walkSpan, walkSteps, walkTable, walkText, walkWindows, windowsOf, windowsWords, windowsWrite,
  type Arrow, type EchoPaced, type Probe, type Walked, type WalkResult, type WalkStep,
} from "./pixels";
import { absent, absentLine, Answers, lineFor, parseState, slotList, STOPS, STORE_KEY, Tour, type Answer, type Saved, type TourWrite } from "./tour";
import { ledWords, placesText } from "./words";

/** One on-and-off of the strobe and the spring Effect, in ms (on for half, off for half). Guesses, until the flashes are counted on the device. */
const STROBE_MS = 1000, SPRING_MS = 280;
document.documentElement.style.setProperty("--strobe-ms", `${STROBE_MS}ms`);
document.documentElement.style.setProperty("--spring-ms", `${SPRING_MS}ms`);

/** How long the Service's newest error shows by the header. */
const NOTICE_MS = 6000;

type Modules = NonNullable<Mirror["modules"]>;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const range = (n: number) => [...Array(n).keys()];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const { class: cls, ...rest } = props as any;
  const e = Object.assign(document.createElement(tag), rest) as HTMLElementTagNameMap[K];
  if (cls) e.className = cls;
  e.append(...kids);
  return e;
}

// ---------- the Mirror, and what writes it ----------

let mirror = initial();
let link: "connecting" | "connected" | "disconnected" = "connecting";
let ws: WebSocket | undefined;
let selected = "key:0";
/** How many hellos the Mirror had taken when this page last noted the time, and that time (performance.now()): the shared clock is counted on from there (see clockT). */
let hellosHeard = 0, heardAt = 0;

function connect(): void {
  const socket = new WebSocket(`ws://${location.host}/ws`);
  ws = socket;
  socket.onopen = () => { link = "connected"; mirror = connection(mirror, true); clearNotice(); schedule(); };
  socket.onmessage = (ev) => {
    if (typeof ev.data !== "string") return;
    const msg = JSON.parse(ev.data) as ServerMessage;
    if (msg.type === "hello") { for (const t of tiles.values()) t.picture?.reset(); pixel?.picture.reset(); forgetWrites(); plugging.clear(); answers.drop(LINK_LOST); } // a new connection: its first pictures are fetched, whatever was asked before
    if (msg.type === "hello" || msg.type === "module") seats++;
    if (msg.type === "module") {
      plugging.delete(msg.module);
      walks.renamed(msg.module); // a walk held under the name alone (a Module with no serial) may be another Module's now
      if (msg.id !== undefined) renaming.delete(msg.id);
      if (mirror.modules && !mirror.modules[msg.module] && performance.now() - addedAt < REVEAL_MS) reveal = msg.module; // read before the Mirror has it
    }
    const gone = msg.type === "placement" && "removed" in msg ? mirror.placements.find((p) => p.placement === msg.placement) : undefined; // read before the removal
    mirror = apply(mirror, msg);
    if (mirror.hellos !== hellosHeard) { hellosHeard = mirror.hellos; heardAt = performance.now(); } // a new hello brings the clock anew
    answers.heard(msg); // after the Mirror has it: a Tour step awaiting this answer goes on from the Mirror as it is now
    tour.heard(msg, gone);
    if (msg.type === "hello" && resumed) { resumed = false; tour.verify(); if (tour.running && mirror.simulated) setMode("operate"); }
    if (msg.type === "hello" && !mirror.placements.some((p) => p.placement === inspecting)) closePlacement();
    if (msg.type !== "placement") batchEnded();
    if (msg.type === "error") { notice(msg.message); if (msg.id !== undefined) refused(msg.id, msg.message); }
    if (msg.type === "nudge" && msg.id !== undefined && msg.id === nudgeSent?.id) nudgeSent = undefined; // the Mirror has the newest nudge this page sent
    if (msg.type === "probe") probeHeard(msg); // after the Mirror has it
    if (msg.type === "windows") windowsHeard(msg);
    if (msg.type === "error" && msg.id !== undefined) probeRefused(msg.id);
    if (msg.type === "hello") { operateAll(holds.releaseAll()); probeLinked(); windowsLinked(); } // a press made over the old link is let go over the new one
    else if (msg.type === "placement") answered(msg, gone);
    else if (msg.type === "file") fileKept(msg);
    schedule();
  };
  socket.onclose = () => {
    if (ws !== socket) return;
    answers.drop(LINK_LOST);
    if (link !== "disconnected") { link = "disconnected"; mirror = connection(mirror, false); clearNotice(); } // a failed retry is not logged again
    schedule();
    setTimeout(connect, 1000);
  };
}

const open = () => ws !== undefined && ws.readyState === WebSocket.OPEN;
/** Undo, Redo and the Preset buttons work only while the link is up. */
const linked = () => link === "connected" && open();

/**
 * Sends one write. `light`, `screen`, `nudge` and `probe` lines fold in the log by target, so a drag is a line or two; a write that could not go
 * folds only with others that could not. While the link is down it is logged as not sent and throws NotSent, so a live input
 * sends that value again when it is committed after the link returns.
 */
function send(msg: LightWrite | ScreenWrite | NudgeWrite | ProbeWrite | WindowsWrite | UndoWrite | PresetWrite | PlaceWrite | PlacementWrite | ModuleWrite | SimulateWrite | SettingsWrite | DarkWrite): void {
  const text = JSON.stringify(msg);
  const key = msg.type === "light" || msg.type === "screen" || msg.type === "nudge" || msg.type === "probe" ? foldKey(msg) : undefined;
  try {
    sendOver(open(), () => { ws!.send(text); mirror = sent(mirror, text, key); }, () => { mirror = sent(mirror, `(not sent, disconnected) ${text}`, key && `unsent ${key}`); });
  } finally {
    schedule();
  }
}

/** Runs a send from a control that does not send again later (a select, a file, a button): a value the link could not take is only logged. */
function once(sendIt: () => void): void {
  try { sendIt(); } catch (e) { if (!(e instanceof NotSent)) throw e; }
}

let noticeTimer: ReturnType<typeof setTimeout> | undefined;
/** Shows the Service's newest error (or why the page could not act) by the header for a few seconds, so it is seen; an error also stays in the log. */
function notice(text: string): void {
  const n = $("notice");
  n.textContent = text;
  n.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(clearNotice, NOTICE_MS);
}

/** A notice belongs to the link it came over: it goes when the link drops or comes back. */
function clearNotice(): void {
  clearTimeout(noticeTimer);
  $("notice").hidden = true;
}

/** One binary frame: the JSON header, one newline byte, the bytes (an image with none clears it). Throws NotSent while the link is down, as send() does. */
function sendFrame(header: ImageHeader | FileHeader, bytes: Uint8Array = new Uint8Array()): void {
  const head = new TextEncoder().encode(JSON.stringify(header));
  const text = `${JSON.stringify(header)} + ${bytes.length} bytes`;
  try {
    sendOver(open(), () => {
      const frame = new Uint8Array(head.length + 1 + bytes.length);
      frame.set(head);
      frame[head.length] = 0x0a;
      frame.set(bytes, head.length + 1);
      ws!.send(frame);
      mirror = sent(mirror, text);
    }, () => { mirror = sent(mirror, `(not sent, disconnected) ${text}`); });
  } finally {
    schedule();
  }
}

// ---------- drawing, coalesced ----------

let pending: ReturnType<typeof setTimeout> | undefined;
function schedule(): void {
  pending ??= setTimeout(() => { pending = undefined; draw(); }, 16);
}

function draw(): void {
  const status = $("status");
  status.textContent = link;
  status.classList.toggle("off", link !== "connected");
  $("desk").classList.toggle("off", link === "disconnected");
  $<HTMLButtonElement>("undo").disabled = !can("undo");
  $<HTMLButtonElement>("redo").disabled = !can("redo");
  drawHistory();
  drawSettings();
  drawPresets();
  drawApplets(); // first: a pick follows its Applet as listed now, and the desk draws the pick
  if (mirror.modules) {
    const sel = selection(selected)?.module ?? "";
    if (!mirror.modules[sel] || neverSeen(mirror.modules, sel)) { selected = "key:0"; inspectorBuilt = false; } // the Module it was on has been forgotten (a Roller module forgotten stays in `hello` by its name, but is a Module never seen again)
    drawDesk(mirror.modules);
    if (reveal) tiles.get(reveal)?.box.parentElement?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    reveal = undefined;
  }
  drawSimulated();
  drawLog();
  drawPlacement();
  drawInspector();
  drawPixelView();
  drawTour();
  animate();
}

/** The log lines last drawn: most draws add none (a Screen's new picture is not logged), and then the log is left as it is. */
let logDrawn: string[] | undefined;

function drawLog(): void {
  if (mirror.log === logDrawn) return;
  logDrawn = mirror.log;
  const log = $("log");
  log.replaceChildren(...mirror.log.map((line, i) => {
    const cls = isAppletLine(mirror.folds[i]) ? "applet" : line.startsWith("←") ? (line.includes('"type":"error"') ? "err" : "in") : line.startsWith("→") ? "out" : "note";
    return el("div", { class: cls, textContent: line });
  }));
}

// ---------- Undo and Redo: the header buttons and the keys ----------

const can = (what: "undo" | "redo") => linked() && mirror.history[what] > 0;
function undoRedo(what: "undo" | "redo"): void {
  if (can(what)) send({ type: what });
}
$("undo").addEventListener("click", () => undoRedo("undo"));
$("redo").addEventListener("click", () => undoRedo("redo"));

// Ctrl+Z undoes; Ctrl+Shift+Z and Ctrl+Y redo; while a field that takes typing has the focus they are the field's own.
document.addEventListener("keydown", (ev) => {
  const what = historyKey(ev, document.activeElement as HTMLElement | null);
  if (!what) return;
  ev.preventDefault();
  undoRedo(what);
});

// ---------- Settings: when the MasterHub goes dark, Dark now, and the mark while it is dark ----------

/** Whether the panel is open: as the person left it, kept over a reload; closed where nothing is kept. */
let settingsShown = false;
try { settingsShown = settingsOpen(localStorage.getItem(SETTINGS_PANEL_KEY)); } catch { /* closed */ }

function setSettingsShown(to: boolean): void {
  settingsShown = to;
  try { localStorage.setItem(SETTINGS_PANEL_KEY, to ? "open" : "closed"); } catch { /* as chosen until the page is reloaded */ }
  schedule();
}
$("settings-toggle").addEventListener("click", () => setSettingsShown(!settingsShown));
$("settings-close").addEventListener("click", () => { setSettingsShown(false); $("settings-toggle").focus({ preventScroll: true }); });

$<HTMLSelectElement>("dark-when").replaceChildren(...WHEN_CHOICES.map(([value, textContent]) => el("option", { value, textContent })));
$<HTMLSelectElement>("dark-first").replaceChildren(...FIRST_TOUCH_CHOICES.map(([value, textContent]) => el("option", { value, textContent })));
$("dark-when").addEventListener("change", (ev) => once(() => send({ type: "settings", dark: { when: (ev.target as HTMLSelectElement).value as DarkWhen } })));
$("dark-first").addEventListener("change", (ev) => once(() => send({ type: "settings", dark: { firstTouch: (ev.target as HTMLSelectElement).value as FirstTouch } })));
$("dark-minutes").addEventListener("change", (ev) => {
  const input = ev.target as HTMLInputElement, write = minutesWrite(input.value);
  if (typeof write === "string") { notice(write); input.value = String(mirror.settings?.dark.minutes ?? ""); return; }
  once(() => send(write));
});
/** Dark now, or Wake while it is dark: the Service makes it so and tells every Client. */
$("dark-now").addEventListener("click", () => once(() => send({ type: "dark", dark: !mirror.dark })));
$("darkwake").addEventListener("click", () => once(() => send({ type: "dark", dark: false })));

/** What the panel and the mark were last drawn from. */
let settingsDrawn: string | undefined;

/**
 * The Settings button and panel, as the Service last said the settings (a field a person is in is left alone until they leave
 * it), and the mark while the MasterHub is dark: the bar under the header and the dimmed desk.
 */
function drawSettings(): void {
  const s = mirror.settings;
  const hubs = mirror.modules ? sections(mirror.modules).filter((x) => x.hub !== null).length : 1;
  const key = JSON.stringify([s, mirror.dark, mirror.display, settingsShown, linked(), hubs]);
  if (key === settingsDrawn) return;
  settingsDrawn = key;
  const toggle = $<HTMLButtonElement>("settings-toggle");
  toggle.disabled = !s;
  toggle.title = s ? "When the MasterHub goes dark, and Dark now" : mirror.modules ? "This Service is from before the settings: it has none to set" : "Not connected yet";
  toggle.setAttribute("aria-pressed", String(s !== null && settingsShown));
  $("settingspanel").hidden = !(s && settingsShown);
  $("darkbar").hidden = !mirror.dark;
  $("darknote").textContent = DARK_BAR(hubs);
  $<HTMLButtonElement>("darkwake").disabled = !linked();
  $("desk").classList.toggle("dark", mirror.dark);
  if (!s) return;
  const when = $<HTMLSelectElement>("dark-when"), first = $<HTMLSelectElement>("dark-first"), mins = $<HTMLInputElement>("dark-minutes"), now = $<HTMLButtonElement>("dark-now");
  if (document.activeElement !== when) when.value = s.dark.when;
  if (document.activeElement !== first) first.value = s.dark.firstTouch;
  if (document.activeElement !== mins) mins.value = String(s.dark.minutes);
  const apply = minutesApply(s.dark, mirror.display);
  mins.disabled = !apply || !linked();
  mins.title = apply ? "1 to 240" : s.dark.when === "never" ? "Not used while it never goes dark" : "Not used while it follows the displays";
  when.disabled = first.disabled = now.disabled = !linked();
  $("dark-note").textContent = darkNote(s.dark, mirror.display);
  now.textContent = darkNowLabel(mirror.dark);
  now.title = mirror.dark ? "Wake the MasterHub now" : "Make the MasterHub dark now, until a Control is touched or it is woken here";
}

// ---------- The History panel: every undo and redo step in words, the state in force marked; a click on a row goes to it ----------

/** Whether the panel is open: as the person left it, kept over a reload; open where nothing is kept. Where storage fails, open until the page is reloaded. */
let historyOpen = true;
try { historyOpen = panelOpen(localStorage.getItem(HISTORY_PANEL_KEY)); } catch { /* open */ }

function setHistoryOpen(to: boolean): void {
  historyOpen = to;
  try { localStorage.setItem(HISTORY_PANEL_KEY, to ? "open" : "closed"); } catch { /* as chosen until the page is reloaded */ }
  historyAt = undefined; // opened again, the list shows the state in force
  schedule();
}
$("history-toggle").addEventListener("click", () => setHistoryOpen(!historyOpen));
$("history-close").addEventListener("click", () => { setHistoryOpen(false); $("history-toggle").focus({ preventScroll: true }); });

/** One row as the page shows it: its key (see rowKey), the row as last drawn, and its button, which stays while the key does. */
interface ShownRow { key: string; row: HistoryRow; button: HTMLButtonElement; item: HTMLLIElement; mark: HTMLElement; swatches: HTMLElement; from: HTMLElement; to: HTMLElement; words: HTMLElement }
/** The history last drawn and its rows, newest first; and how many steps were in force when the current row was last brought into view. */
let historyDrawn: Mirror["history"] | undefined;
let historyShown: ShownRow[] = [];
let historyAt: number | undefined;

/** A new row's button: a mark for the state in force, the two swatches of a step that changed a colour (before, then after), the words. Empty until painted. */
function historyRow(key: string, row: HistoryRow): ShownRow {
  const button = el("button", {});
  const mark = el("span", { class: "mark" }), words = el("span", { class: "words" });
  const from = el("i", {}), to = el("i", {});
  const arrow = el("span", { textContent: "→" });
  arrow.setAttribute("aria-hidden", "true");
  const swatches = el("span", { class: "swatches" }, from, arrow, to);
  button.append(mark, swatches, words);
  const shown: ShownRow = { key, row, button, item: el("li", {}, button), mark, swatches, from, to, words };
  // counted from the list the page holds now, which may be newer than the one drawn, for the row as this button now shows it; nothing for the current row
  button.addEventListener("click", () => {
    const jump = linked() ? jumpFor(mirror.history, historyShown.map((r) => r.row), shown.row) : null;
    if (jump) send(jumpWrite(jump));
  });
  return shown;
}

/** Brings a row's button up to date with its row, touching only what differs: the button itself stays, so a click under way on it lands. */
function paintHistoryRow(s: ShownRow, row: HistoryRow): void {
  s.row = row;
  const set = <T extends object, K extends keyof T>(o: T, k: K, v: T[K]) => { if (o[k] !== v) o[k] = v; };
  set(s.button, "className", `${row.state}${row.when === undefined ? " start" : ""}`);
  set(s.mark, "textContent", row.state === "current" ? "▶" : "");
  const coloured = row.from !== undefined && row.to !== undefined;
  set(s.swatches, "hidden", !coloured);
  if (coloured) for (const [i, colour] of [[s.from, row.from!], [s.to, row.to!]] as const) {
    if (i.title !== colour) { i.title = colour; i.style.background = colour; }
  }
  set(s.words, "textContent", row.text);
  set(s.button, "title", row.when === undefined ? "" : new Date(row.when).toLocaleString()); // the time it was made
  if (row.state === "current") s.button.setAttribute("aria-current", "true"); else s.button.removeAttribute("aria-current");
}

/**
 * The History button and the panel. The list is looked at again only when the Mirror's history is another object (as the log
 * is), and then each row is brought up to date in place: a row in the same place with the same words keeps its button, only
 * the rows that are new are built and only those that are gone are taken out, and none that stays is moved. So a click lands
 * though another Client's drag sends a `history` with every write. When another state comes into force its row is brought
 * into view within the list, which never moves the page.
 */
function drawHistory(): void {
  const listed = mirror.history.steps !== null;
  const toggle = $<HTMLButtonElement>("history-toggle");
  toggle.disabled = !listed;
  toggle.title = listed ? "Show or hide the list of every undo and redo step"
    : mirror.modules ? "This Service is from before the history list: it tells how many steps there are, not what they are" : "Not connected yet";
  toggle.setAttribute("aria-pressed", String(listed && historyOpen));
  $("historypanel").hidden = !(listed && historyOpen);
  if (!listed || !historyOpen) return;
  const list = $("historylist");
  if (mirror.history !== historyDrawn) {
    historyDrawn = mirror.history;
    const focused = list.contains(document.activeElement);
    const rows = historyRows(mirror.history);
    const kept = new Map(historyShown.map((s) => [s.key, s]));
    historyShown = rows.map((row, i) => {
      const key = rowKey(row, i, rows);
      const s = kept.get(key) ?? historyRow(key, row);
      kept.delete(key);
      paintHistoryRow(s, row);
      return s;
    });
    for (const gone of kept.values()) gone.item.remove();
    historyShown.forEach((s, i) => { if (list.children[i] !== s.item) list.insertBefore(s.item, list.children[i] ?? null); });
    // a row that had the focus and is gone (a click on a greyed row, then a write): the state now in force takes it, so the keys go on from there
    if (focused && !list.contains(document.activeElement)) historyShown.find(({ row }) => row.state === "current")?.button.focus({ preventScroll: true });
  }
  const off = !linked(); // as Undo and Redo: nothing goes while the link is down
  for (const { button } of historyShown) button.disabled = off;
  if (mirror.history.at !== historyAt) {
    historyAt = mirror.history.at;
    const current = historyShown.find(({ row }) => row.state === "current")?.item;
    if (current) {
      // within the list only (scrollIntoView would move the page too when the panel is out of sight), and with the row
      // before and the row after in sight, so it shows that there are undone rows above it or older ones below
      const top = current.offsetTop - current.offsetHeight, bottom = current.offsetTop + 2 * current.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = Math.max(0, top);
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }
  }
}

// ---------- Presets: six slots under the header, built once, updated in place ----------

const slotEls: { name: HTMLElement; input: HTMLInputElement; load: HTMLButtonElement; save: HTMLButtonElement; clear: HTMLButtonElement }[] = [];
let naming: number | undefined; // the slot whose name is being typed

function buildPresets(): void {
  $("presets").replaceChildren(...range(PRESET_SLOTS).map((slot) => {
    const name = el("span", { class: "name" });
    const input = el("input", { type: "text", maxLength: MAX_PRESET_NAME, hidden: true });
    input.setAttribute("aria-label", `Name for preset ${slot + 1}`);
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); saveAs(slot); }
      else if (ev.key === "Escape") { ev.preventDefault(); stopNaming(); }
    });
    const load = el("button", { textContent: "Load" });
    const save = el("button", { textContent: "Save" });
    const clear = el("button", { textContent: "Clear" });
    load.addEventListener("click", () => { if (linked() && mirror.presets[slot]) send({ type: "preset", slot, action: "load" }); });
    save.addEventListener("click", () => (naming === slot ? saveAs(slot) : startNaming(slot)));
    clear.addEventListener("click", () => clearSlot(slot));
    slotEls[slot] = { name, input, load, save, clear };
    const head = el("div", { class: "head" }, el("span", { class: "n", textContent: String(slot + 1) }), name, input);
    return el("div", { class: "preset" }, head, el("div", { class: "row" }, load, save, clear));
  }));
}

/** Save turns the slot's name into a text input, filled with the name it has; Enter saves, Escape cancels. */
function startNaming(slot: number): void {
  naming = slot;
  const { input } = slotEls[slot];
  const was = mirror.presets[slot]?.name;
  input.value = was ?? "";
  input.placeholder = was ?? `Preset ${slot + 1}`; // what the Service names it when the input is left empty
  drawPresets();
  input.focus();
  input.select();
}

function stopNaming(): void {
  const slot = naming;
  naming = undefined;
  drawPresets();
  if (slot !== undefined) slotEls[slot].save.focus();
}

/** Saves what the MasterHub holds now into `slot`, asking first when the slot is filled. An empty name keeps the slot's name, or is "Preset N". */
function saveAs(slot: number): void {
  if (!linked()) { notice("not connected"); return; } // the name stays, to be saved once the link is back
  const was = mirror.presets[slot];
  if (was && !confirm(`Replace preset ${slot + 1} “${was.name}”?`)) { slotEls[slot].input.focus(); return; }
  const name = slotEls[slot].input.value.trim();
  send({ type: "preset", slot, action: "save", ...(name ? { name } : {}) });
  stopNaming();
}

function clearSlot(slot: number): void {
  const was = mirror.presets[slot];
  if (!was || !linked() || !confirm(`Clear preset ${slot + 1} “${was.name}”?`)) return;
  send({ type: "preset", slot, action: "clear" });
}

function savedAt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `, saved ${d.toLocaleString()}`;
}

function drawPresets(): void {
  const up = linked();
  mirror.presets.forEach((info, slot) => {
    const { name, input, load, save, clear } = slotEls[slot];
    name.textContent = info?.name ?? "empty";
    name.classList.toggle("empty", !info);
    name.title = info ? `${info.name}${savedAt(info.savedAt)}` : "";
    name.hidden = naming === slot;
    input.hidden = naming !== slot;
    load.disabled = !up || !info;
    save.disabled = !up;
    clear.disabled = !up || !info;
  });
}

// ---------- colours ----------

/** What a Light looks like: dark when off, else its colour at its brightness (leds.ts, shade); the effect as a rough animation. */
function lightColour(l: Light): string {
  return l.effect === "off" ? "#2a2d33" : shade(l.colour, l.brightness);
}

/** Strobe and spring as the device shows them (the colour hard on and off, at STROBE_MS and SPRING_MS); breathing as a fade; the five other moving Effects as one rough colour drift. */
function setEffect(e: HTMLElement, effect: Effect): void {
  const cls = effect === "off" || effect === "static" ? "" : effect === "breathing" || effect === "strobe" || effect === "spring" ? `fx-${effect}` : "fx-other";
  for (const c of ["fx-breathing", "fx-strobe", "fx-spring", "fx-other"]) e.classList.toggle(c, c === cls);
  // Each runs as if it began when the page was loaded, so a Light and its LEDs' dots are in step whenever each took the Effect.
  if ((e.dataset.fx ?? "") !== cls) { e.dataset.fx = cls; e.style.animationDelay = cls ? `${-Math.round(performance.now())}ms` : ""; }
}

const screenFilter = (brightness: number) => `brightness(${0.25 + 0.75 * (brightness / 100)})`;

// ---------- the desk: a section for each MasterHub and a tile for each Module, built when the Modules change, drawn in place ----------

/** What a tile is drawn in, besides its Module's entry: whether Module names are shown, whether Operate is on, and whether the link is up. */
interface TileView { names: boolean; operate: boolean; up: boolean }

/** One Module's tile, kept for as long as the Service lists the Module. */
interface Tile {
  name: ModuleName;
  kind: Kind;
  box: HTMLElement;
  /** Operate's button that pulls the Module out or plugs it in. */
  plug: HTMLButtonElement;
  /** The Controls Operate works, each with what a screen reader calls it. */
  controls: [HTMLElement, string][];
  /** Draws its Module as the Mirror has it. */
  draw(e: ModuleEntry, v: TileView): void;
  /** What it was last drawn from: it is drawn again only when one of these is another (see drawDesk). */
  drawn?: unknown[];
  /** Its Screen's picture, on a Key module or a Dial module. */
  picture?: NewestPicture;
  /** It is in the window or near it: only then is its Screen's picture fetched. */
  near: boolean;
  /** How it is turned as drawn: its turn on its Base and the drawing's together, on a board; 0 drawn kind by kind (see lay). */
  turn: Turn;
  /** Lays its Controls out for a turn (see layOut); none on a Dial module, whose one Control stands in the middle, a Base, or a Key module, which draws its canvas turned (see keyTile). */
  layControls?: (turn: Turn) => void;
  /** The dot of each LED of a Module with Lighting, made when its entry first says its LEDs (see ensureDots): none from a Service from before every LED its own. */
  dots?: LedDot[];
  /** Its dots that play a Timeline that moves, as it was last drawn: the only ones the animation loop recolours (see tick). */
  moving: LedDot[];
  /** A Base's rim: the element its twenty-two dots sit round. On a board it lies over the face; drawn kind by kind it is in the tile (see seatRim). */
  rim?: HTMLElement;
  /** Puts a Base's rim over the face of its board, turned as the board is drawn, or with no board back in its tile, the right way up. */
  seatRim?: (board?: { box: HTMLElement; face: Cells; turn: Turn }) => void;
}

/** One LED's dot: its element, its Place, its Light on the Module and its number there; and, as last drawn, its Light's brightness and the colour it shows of a Timeline. */
interface LedDot { e: HTMLElement; place: PlaceName; light: number; led: number; brightness: number; shown?: string }
/** Every dot on the desk, by its LED's Place. */
const ledEls = new Map<PlaceName, HTMLElement>();

const tiles = new Map<ModuleName, Tile>();
/** When the desk's sections were last worked out, as a count of hellos and `module` messages (see `seats`), and what they were. */
let deskBuilt: number | undefined, deskSig: string | undefined;
/** Counts every hello and `module` message: only they change which Modules there are, and where each is. */
let seats = 0;
/** The name each Control goes by, for a screen reader; a desk element with none is no Control. */
const controlNames = new WeakMap<HTMLElement, string>();

/** The label of one Place (see drawHolders): the holder (`who`: pin mark, name, word), the blocked Placements apart, and the element of the Place whose title says why something on it is not running. */
interface HolderMarks { box: HTMLElement; who: HTMLElement; pin: HTMLElement; name: HTMLElement; word: HTMLElement; blocked: HTMLElement; target: HTMLElement; title: string }
const holders = new Map<PlaceName, HolderMarks>();

function selectable<T extends HTMLElement>(e: T, key: string): T {
  e.dataset.sel = key;
  return e;
}

/** The label of `place`, hidden until a Placement lists it; `target` is the Place's element, `title` its own title. */
function holderMarks(place: PlaceName, target: HTMLElement, title = ""): HTMLElement {
  const pin = el("span", { class: "pin", hidden: true });
  const name = el("span", { class: "name" });
  const word = el("span", { class: "word", hidden: true });
  const who = el("span", { class: "who", hidden: true }, pin, name, word);
  const blocked = el("span", { class: "blocked", hidden: true });
  const box = el("span", { class: "holder", hidden: true }, who, blocked);
  target.title = title;
  holders.set(place, { box, who, pin, name, word, blocked, target, title });
  return box;
}

/**
 * Tiles in the window, or within a few hundred pixels of it. Only their Screens' pictures are fetched and painted, so a desk of
 * sixty Modules costs what the few in sight cost; a tile that comes near is drawn with its newest picture then. Where the
 * browser cannot say, every tile counts as near.
 */
const watcher = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver((seen) => {
  for (const s of seen) {
    const t = tiles.get((s.target as HTMLElement).dataset.module ?? "");
    if (t?.box === s.target) t.near = s.isIntersecting;
  }
  schedule();
}, { rootMargin: "400px" });

/**
 * What one Screen shows, from `/shown/<module>`: one Image for the whole Screen, painted onto that Screen's canvases, and asked
 * for as newestPicture orders it: one load at a time, the newest picture told, a failed one tried once more, all forgotten at a hello.
 */
function screenPicture(module: ModuleName, paint: (img: HTMLImageElement) => void): NewestPicture {
  const img = new Image();
  let done: ((ok: boolean) => void) | undefined;
  img.onload = () => { paint(img); done?.(true); };
  img.onerror = () => done?.(false); // a 404 before the Screen's first picture: its canvases stay as they are
  return newestPicture((r, finish) => { done = finish; img.src = `/shown/${module}?r=${r}`; });
}

/** A Module's name as a small tag, set apart from the words beside it: `key2`. */
const nameTag = (name: ModuleName) => el("span", { class: "mname", textContent: name });

/**
 * Fills a tile's title: what kind of Module it is, its name as a tag once Module names are shown, then what else the tile
 * says of it. `keep` are nodes of the title that stay after those (the Base's label of who holds it).
 */
function setTitle(title: HTMLElement, name: ModuleName, kind: Kind, names: boolean, rest = "", ...keep: Node[]): void {
  // with no name it is one piece of text, as it always was: text in two pieces is spaced a hair differently
  title.replaceChildren(...(names ? [`${moduleTitle(kind)} `, nameTag(name), rest] : [moduleTitle(kind) + rest]), ...keep);
}

/** The frame every tile shares: Operate's plug, the title, then the tile's own parts. */
function tileOf(name: ModuleName, kind: Kind, title: HTMLElement, parts: Node[], draw: Tile["draw"]): Tile {
  const plug = el("button", { class: "plug", hidden: true });
  plug.addEventListener("click", () => plugOrUnplug(name));
  const box = el("div", { class: kind === "base" ? "tile base" : `tile of-${kind}` }, plug, title, ...parts);
  box.dataset.module = name;
  return { name, kind, box, plug, controls: [], draw, near: watcher === undefined, turn: 0, moving: [] };
}

/**
 * Gives a tile its dots the first time its Module's entry says its LEDs: one for each LED, in the layer of its Light (`layers`,
 * by the Light's number on the Module), each selectable by its LED's Place. A Service from before every LED its own says
 * nothing of LEDs, and its tiles get none.
 */
function ensureDots(t: Tile, e: ModuleEntry, kind: LightKind, layers: HTMLElement[], turn: Turn): void {
  if (t.dots || !("leds" in e) || !e.leds) return;
  t.dots = layers.flatMap((layer, light) => range(LEDS[kind].perLight).map((led) => {
    const place = ledPlace(t.name, light, led);
    const dot = selectable(el("i", { class: "led" }), place);
    ledEls.set(place, dot);
    layer.append(dot);
    return { e: dot, place, light, led, brightness: 100 };
  }));
  layDots(t, kind, turn);
  marksDrawn = undefined; // the new dots take their marks at this draw
}

/** Puts each dot of a tile where its LED sits in its Light's element drawn with that turn (leds.ts, dotAt: the Service's own table of seats). */
function layDots(t: Tile, kind: LightKind, turn: Turn): void {
  for (const d of t.dots ?? []) {
    const at = dotAt(kind, d.light, d.led, turn);
    d.e.style.left = `${at.left}%`;
    d.e.style.top = `${at.top}%`;
  }
}

/** The Service's shared clock now, by this page's own count of the time since the last hello; undefined with a Service that tells none. */
const clockT = () => clockNow(mirror.clock, heardAt, performance.now());

/**
 * A played dot's colour at its Light's brightness, which is the master dimmer over all its LEDs, and never under the floor a
 * lit dot has on the page (leds.ts, dotShade); written only when it is another colour.
 */
function paintDot(d: LedDot, colour: string): void {
  if (colour === d.shown) return;
  d.shown = colour;
  d.e.style.background = dotShade(colour, d.brightness);
}

/**
 * The Modules whose dots the pointer brings into sight, faint, in Set up: the one whose tile it is over, and a Base while it
 * is over the band of its rim on a board, where its dots lie (the Base's own tile stands beside the board).
 */
let over: ModuleName[] = [];
/** How far either side of a rim's edge on a board, in px, the pointer brings the Base's dots into sight. */
const RIM_BAND = 14;

/** Notes where the pointer is over the desk (`ev`), or that it left it (null); the desk is drawn again only when `over` is another. */
function pointerOver(ev: PointerEvent | null): void {
  const names: ModuleName[] = [];
  const target = ev?.target instanceof Element ? ev.target : undefined;
  if (ev && target && mode === "setup") {
    const tile = target.closest<HTMLElement>(".tile")?.dataset.module;
    if (tile !== undefined) names.push(tile);
    const rim = target.closest(".board")?.querySelector<HTMLElement>(":scope > .rim");
    const base = rim?.dataset.module;
    if (rim && base !== undefined && base !== tile) {
      const r = rim.getBoundingClientRect(), x = ev.clientX, y = ev.clientY, b = RIM_BAND;
      const within = (grow: number) => x >= r.left - grow && x <= r.right + grow && y >= r.top - grow && y <= r.bottom + grow;
      if (within(b) && !within(-b)) names.push(base);
    }
  }
  if (names.join() === over.join()) return;
  over = names;
  schedule();
}
$("desk").addEventListener("pointermove", pointerOver);
$("desk").addEventListener("pointerleave", () => pointerOver(null));

/** What brings the idle dots of the Module `name` into sight just now (leds.ts, Watching): the selection and the pointer count in Set up only. */
function watchingOf(name: ModuleName): Watching {
  const setup = mode === "setup";
  return { pick: picking?.applet.places.leds !== undefined, selected: setup && parsePlace(selected)?.module === name ? selected : undefined, over: setup && over.includes(name) };
}

/**
 * Draws the dots of one Light of a tile (leds.ts, dotLook and dotOf). A dot that is simply its Light's is not drawn on an idle
 * desk (dotLook says when it is). A played LED shows its Timeline's colour at the shared clock, exactly, with no Effect (its
 * Light's ring or track has none then either: see lightWhole); any other is drawn as its Light is, colour and Effect: on a Module that lights whole Lights that is the one steady colour the
 * Service tells for the Light. A dot an Applet set alone is marked `set` on either firmware. Gives back how many are drawn.
 */
function drawDots(t: Tile, n: number, light: Light, T: number | undefined): number {
  const w = watchingOf(t.name);
  // where the Light is drawn LED by LED its dots are all there is of it: each is drawn large, and one that is the Light's as a lit dot is
  const parts = !lightWhole(mirror, t.kind === "base" ? t.name : `${t.name}:${n}`);
  let drawn = 0;
  for (const d of t.dots ?? []) {
    if (d.light !== n) continue;
    const look = dotLook(mirror, d.place, w);
    d.e.hidden = look === "hidden";
    d.e.classList.toggle("faint", look === "faint");
    if (look !== "hidden") drawn++;
    const dot = dotOf(mirror, d.place, T);
    d.brightness = light.brightness;
    d.shown = undefined;
    if (dot.colour !== undefined) { paintDot(d, dot.colour); setEffect(d.e, "static"); }
    else {
      d.e.style.background = parts && light.effect !== "off" ? dotShade(light.colour, light.brightness) : lightColour(light);
      // A dot in a ring or track that has the Light's Effect breathes or turns its hue with it, being inside it: it takes for
      // itself only the Effects that are a colour of the element's own (strobe, spring). A Base's dots are not in its bar.
      const within = !parts && t.kind !== "base" && light.effect !== "strobe" && light.effect !== "spring";
      setEffect(d.e, within ? "static" : light.effect);
    }
    d.e.classList.toggle("set", dot.set);
    d.e.classList.toggle("on", dot.set || parts);
    if (dot.moves) t.moving.push(d);
  }
  return drawn;
}

/** The animation's next frame, while it runs; and the stretch of FRAME_MS, counted on the page's own time, in which it last recoloured. */
let frame: number | undefined, painted = -1;

/**
 * Starts the animation when there is something to animate: an LED of a present Module that lights each LED plays a Timeline
 * that moves, and the page can be seen. Called at every draw and when the page is shown again.
 */
function animate(): void {
  if (frame === undefined && !document.hidden && anyMoves(mirror)) frame = requestAnimationFrame(tick);
}

/**
 * One frame: recolours only the dots that move, each from the shared clock as it is now, never from a count of frames, and no
 * more often than a Module draws (once in each stretch of FRAME_MS). It asks for no further frame once nothing moves or the page is hidden, and
 * never draws the page.
 */
function tick(now: number): void {
  frame = undefined;
  if (document.hidden || !anyMoves(mirror)) return;
  const stretch = Math.floor(now / FRAME_MS);
  if (stretch !== painted) {
    painted = stretch;
    const T = clockT();
    for (const t of tiles.values()) for (const d of t.moving) {
      const colour = dotOf(mirror, d.place, T).colour;
      if (colour !== undefined) paintDot(d, colour);
    }
  }
  frame = requestAnimationFrame(tick);
}
document.addEventListener("visibilitychange", animate);

/**
 * Lays a tile's Controls out as they are on its Module drawn with that turn (board.ts, controlCells): each Control's cells
 * on the grid of the tile's Controls, as custom properties on `grid` and on `items` (the elements that hold one Control
 * each, by index). Only a tile on a board reads them (bench.css), so a tile drawn kind by kind is drawn as it always was.
 */
function layOut(grid: HTMLElement, items: HTMLElement[], kind: "fader" | "knob" | "roller", turn: Turn): void {
  items.forEach((e, i) => {
    const d = controlCells(kind, i, turn);
    grid.style.setProperty("--grid-columns", String(d.columns));
    grid.style.setProperty("--grid-rows", String(d.rows));
    e.style.setProperty("--grid-column", `${d.cells.column + 1} / span ${d.cells.columns}`);
    e.style.setProperty("--grid-row", `${d.cells.row + 1} / span ${d.cells.rows}`);
  });
}

/**
 * Draws a tile turned as its Module is drawn: its Controls where they are on the device, and its Screen's picture turned (a
 * Dial's by `--turn`, bench.css; a Key module's canvas by keyTile), as the device shows a picture on a Module that lies
 * turned on its Base. Its words stay upright: the title, the labels of its Places and its numbers are not turned. A tile
 * drawn kind by kind is laid at 0.
 */
function lay(t: Tile, turn: Turn): void {
  t.turn = turn;
  t.box.dataset.turn = String(turn);
  t.box.style.setProperty("--turn", `${turn}deg`);
  t.layControls?.(turn);
}

/** One Key's window of the Key Screen's picture, drawn into that Key's canvas turned as the tile is: a pixel of the window is a pixel of the canvas. */
function drawWindow(canvas: HTMLCanvasElement, img: HTMLImageElement, w: Rect, turn: Turn): void {
  const c = canvas.getContext("2d")!;
  c.save();
  c.translate(canvas.width / 2, canvas.height / 2);
  c.rotate((turn * Math.PI) / 180);
  c.drawImage(img, w.x, w.y, w.width, w.height, -w.width / 2, -w.height / 2, w.width, w.height);
  c.restore();
}

/**
 * A Key module, drawn as its canvas: the Key Screen's 480 x 272 pixels to one scale, each Key at its Key window (as its
 * entry says it; the table's from a Service that says none) showing exactly that window of what the Key Screen shows,
 * hand-set pictures and Applets' together. Between the Keys is the void: the tile's own background, never black, so a black
 * pixel and a void pixel differ. On a board the whole canvas is drawn turned as the Module lies (turnedRect), each Key's
 * picture with it.
 */
function keyTile(name: ModuleName): Tile {
  const title = selectable(el("span", { class: "title" }), moduleSel(name));
  const keyEls: HTMLElement[] = [], canvases: HTMLCanvasElement[] = [];
  const canvasBox = el("div", { class: "keycanvas" }, ...range(15).map((i) => {
    const k = selectable(el("div", { class: "key" }), `${name}:${i}`);
    const canvas = el("canvas"); // sized when the Keys are placed, by the Module's windows
    k.append(canvas, holderMarks(`${name}:${i}`, k, `Key ${i}`));
    keyEls.push(k);
    canvases.push(canvas);
    return k;
  }));
  const keys = el("div", { class: "keys" }, canvasBox);
  let windows: Rect[] = []; // the Module's, as its entry says them: none until the Keys are first placed
  let laid: string | undefined; // the windows and the turn the Keys were last placed for
  let shown: HTMLImageElement | undefined; // the Key Screen's newest picture
  const paint = () => { if (shown && windows.length > 0) canvases.forEach((canvas, i) => drawWindow(canvas, shown!, windows[i], t.turn)); };
  /** Puts each Key at its window on the canvas as it is drawn, in hundredths of the canvas, so the tile may be any size. */
  const place = (e: KeyEntry) => {
    windows = range(15).map((i) => keyPixels(e, i).window);
    const sig = JSON.stringify([windows, t.turn]);
    if (sig === laid) return;
    laid = sig;
    const [w, h] = t.turn % 180 === 0 ? SIZES.panel : [SIZES.panel[1], SIZES.panel[0]];
    canvasBox.style.setProperty("--cw", String(w));
    canvasBox.style.setProperty("--ch", String(h));
    windows.forEach((win, i) => {
      const r = turnedRect(win, t.turn), k = keyEls[i].style;
      k.left = `${(r.x / w) * 100}%`;
      k.top = `${(r.y / h) * 100}%`;
      k.width = `${(r.width / w) * 100}%`;
      k.height = `${(r.height / h) * 100}%`;
      canvases[i].width = r.width; // sizing a canvas clears it: it is painted again below
      canvases[i].height = r.height;
    });
    paint();
  };
  const t = tileOf(name, "key", title, [keys], (e, v) => {
    if (e.kind !== "key") return;
    setTitle(title, name, "key", v.names, ` · Screen ${e.screen.brightness}${e.screen.panel ? " · whole-panel image" : ""}`);
    place(e);
    e.keys.forEach((key, i) => {
      keyEls[i].classList.toggle("down", key.down);
      canvases[i].style.filter = screenFilter(e.screen.brightness);
    });
  });
  t.controls = keyEls.map((e, i) => [e, `Key ${i}`]);
  t.picture = screenPicture(name, (img) => { shown = img; paint(); });
  return t;
}

function dialTile(name: ModuleName): Tile {
  const title = selectable(el("span", { class: "title" }), name);
  const canvas = el("canvas", { width: SIZES.dial[0], height: SIZES.dial[1] });
  const dial = selectable(el("div", { class: "dial" }, canvas), name);
  const count = el("div", { class: "count" });
  const t = tileOf(name, "dial", title, [dial, holderMarks(name, dial), count], (e, v) => {
    if (e.kind !== "dial") return;
    setTitle(title, name, "dial", v.names, ` · Screen ${e.screen.brightness}`);
    canvas.style.filter = screenFilter(e.screen.brightness);
    dial.classList.toggle("down", e.down);
    count.textContent = `${clicksOf(mirror, name)} clicks${e.down ? " · down" : ""}`;
  });
  t.controls = [[dial, "Dial"]];
  t.picture = screenPicture(name, (img) => canvas.getContext("2d")!.drawImage(img, 0, 0));
  return t;
}

/** A Knob module, Knob 2 above Knobs 0 and 1: each Light as it shows, an Applet's over the hand-set one. */
function knobTile(name: ModuleName): Tile {
  const title = selectable(el("span", { class: "title" }), moduleSel(name));
  // The ring is its Light, colour and Effect, as it always was; its three dots lie in a layer in it. The ring has an Effect only
  // while the Light is drawn as a whole, when every dot of it is simply the Light's and takes the Effect with the ring.
  const knobEls: { ring: HTMLElement; leds: HTMLElement; label: HTMLElement; spot: HTMLElement }[] = [];
  const knobs = el("div", { class: "knobs" }, ...[2, 0, 1].map((n) => {
    const leds = el("span", { class: "leds" });
    const ring = selectable(el("div", { class: "knob" }, leds), `${name}:${n}`);
    const label = el("div", { class: "label" });
    const spot = el("div", { class: `k${n}` }, ring, label, holderMarks(`${name}:${n}`, ring));
    knobEls[n] = { ring, leds, label, spot };
    return spot;
  }));
  const t = tileOf(name, "knob", title, [knobs], (e, v) => {
    if (e.kind !== "knob") return;
    setTitle(title, name, "knob", v.names);
    ensureDots(t, e, "knob", knobEls.map((k) => k.leds), t.turn);
    t.moving = [];
    const T = clockT();
    e.knobs.forEach((knob, n) => {
      const { ring, label } = knobEls[n];
      const light = lightShown(mirror, `${name}:${n}`);
      // the ring is the Light as a whole, as the Module shows it: with an LED set alone it shows none of the Light (leds.ts, lightWhole)
      const whole = lightWhole(mirror, `${name}:${n}`);
      ring.style.borderColor = whole ? lightColour(light) : "";
      setEffect(ring, whole ? light.effect : "static");
      drawDots(t, n, light, T);
      ring.classList.toggle("down", knob.down);
      label.textContent = `${n}: ${clicksOf(mirror, name, n)} clicks${knob.down ? " · down" : ""}`;
    });
  });
  t.controls = knobEls.map(({ ring }, n) => [ring, `Knob ${n}`]);
  t.layControls = (turn) => { layOut(knobs, knobEls.map((k) => k.spot), "knob", turn); layDots(t, "knob", turn); };
  return t;
}

function faderTile(name: ModuleName): Tile {
  const title = selectable(el("span", { class: "title" }), moduleSel(name));
  // The track is its Light, colour and Effect, as it always was, with the fill in it (cut to the track's corners by a box of its
  // own, so that a dot's outline is not cut) and its eight dots in a layer over that. As for a Knob, the track has an Effect only
  // while the Light is drawn as a whole.
  const faderEls: { track: HTMLElement; leds: HTMLElement; fill: HTMLElement; value: HTMLElement; spot: HTMLElement }[] = [];
  const faders = el("div", { class: "faders" }, ...range(5).map((n) => {
    const fill = el("u");
    const leds = el("span", { class: "leds" });
    const track = selectable(el("div", { class: "fbar" }, el("b", { class: "clip" }, fill), leds), `${name}:${n}`);
    const value = el("div");
    const spot = el("div", {}, track, value, holderMarks(`${name}:${n}`, track));
    faderEls[n] = { track, leds, fill, value, spot };
    return spot;
  }));
  const t = tileOf(name, "fader", title, [faders], (e, v) => {
    if (e.kind !== "fader") return;
    setTitle(title, name, "fader", v.names);
    ensureDots(t, e, "fader", faderEls.map((f) => f.leds), t.turn);
    t.moving = [];
    const T = clockT();
    e.faders.forEach((f, n) => {
      const { track, fill, value } = faderEls[n];
      const light = lightShown(mirror, `${name}:${n}`);
      // the track is the Light as a whole; with an LED set alone it shows none of the Light, and the fill stays as the mark of the Fader's position
      const whole = lightWhole(mirror, `${name}:${n}`);
      track.style.background = whole ? lightColour(light) : "";
      setEffect(track, whole ? light.effect : "static");
      drawDots(t, n, light, T);
      fill.style.setProperty("--at", `${f.at}%`); // its height, or on a Fader drawn on its side its width (bench.css)
      value.textContent = String(f.at);
      if (v.operate) {
        track.setAttribute("aria-valuenow", String(f.at)); track.setAttribute("aria-valuemin", "0"); track.setAttribute("aria-valuemax", "100");
        track.setAttribute("aria-orientation", t.turn % 180 === 0 ? "vertical" : "horizontal");
      } else for (const a of ["aria-valuenow", "aria-valuemin", "aria-valuemax", "aria-orientation"]) track.removeAttribute(a);
    });
  });
  t.controls = faderEls.map(({ track }, n) => [track, `Fader ${n}`]);
  t.layControls = (turn) => { layOut(faders, faderEls.map((f) => f.spot), "fader", turn); layDots(t, "fader", turn); };
  return t;
}

/**
 * A Roller module: its two rollers, each a long rounded bar with fine grooves across it and the Clicks heard from it beside it,
 * down and up apart. The Service never writes to a Roller module: it has no Light and no Screen, so there is no ring and nothing
 * to set, and a roller has no press. The drawing keeps the order the device has them (roller 1 at the left of the Module right
 * way up, board.ts), so the elements are laid in that order and a tile drawn kind by kind shows the same.
 */
function rollerTile(name: ModuleName): Tile {
  const title = selectable(el("span", { class: "title" }), moduleSel(name));
  const rollerEls: { bar: HTMLElement; count: HTMLElement; spot: HTMLElement }[] = [];
  const rollers = el("div", { class: "rollers" }, ...[1, 0].map((n) => {
    const bar = selectable(el("div", { class: "roller" }), `${name}:${n}`);
    const count = el("div", { class: "count" });
    const spot = el("div", { class: `r${n}` }, bar, count, holderMarks(`${name}:${n}`, bar));
    rollerEls[n] = { bar, count, spot };
    return spot;
  }));
  const t = tileOf(name, "roller", title, [rollers], (e, v) => {
    if (e.kind !== "roller") return;
    setTitle(title, name, "roller", v.names);
    rollerEls.forEach(({ count }, n) => {
      const { down, up } = rollerClicksOf(mirror, name, n);
      count.replaceChildren(el("span", { textContent: `${down} down` }), el("span", { class: "sep", textContent: " · " }), el("span", { textContent: `${up} up` }));
    });
  });
  t.controls = rollerEls.map(({ bar }, n) => [bar, `Roller ${n}`]);
  t.layControls = (turn) => layOut(rollers, rollerEls.map((r) => r.spot), "roller", turn);
  return t;
}

/**
 * A Base: its bar is its Light as a whole, and its rim holds the dots of its twenty-two LEDs, round the edge as they are round
 * the board inside it. On a board the rim lies over the Base's face, turned as the drawing is and by BASE_TURN, which lays the
 * table's long edges along the face's; drawn kind by kind it is a box in the tile, above the bar, the table the right way up.
 */
function baseTile(name: ModuleName): Tile {
  const title = el("span", { class: "title" });
  const bar = el("div", { class: "basebar" });
  const rim = el("div", { class: "rim", hidden: true }); // shown once its entry says its LEDs
  let holder: HTMLElement;
  let rimTurn: Turn = 0;
  const t = tileOf(name, "base", title, [rim, bar], (e, v) => {
    if (e.kind !== "base") return;
    setTitle(title, name, "base", v.names, "", holder);
    const light = lightShown(mirror, name);
    const whole = lightWhole(mirror, name); // with an LED set alone the bar shows none of the Light: its other LEDs' dots do
    bar.style.background = whole ? lightColour(light) : "";
    setEffect(bar, whole ? light.effect : "static");
    ensureDots(t, e, "base", [rim], rimTurn);
    rim.classList.toggle("absent", !e.present);
    t.moving = [];
    const drawn = drawDots(t, 0, light, clockT());
    // on a board the rim is no more than its dots; in the tile it is a box, there only while a dot of it is drawn
    rim.hidden = !t.dots || (drawn === 0 && !rim.classList.contains("lies"));
  });
  selectable(t.box, name);
  holder = holderMarks(name, t.box);
  t.rim = rim;
  rim.dataset.module = name;
  t.seatRim = (board) => {
    rimTurn = board?.turn ?? 0;
    rim.classList.toggle("lies", board !== undefined);
    rim.style.gridColumn = board ? `${board.face.column + 1} / span ${board.face.columns}` : "";
    rim.style.gridRow = board ? `${board.face.row + 1} / span ${board.face.rows}` : "";
    if (board) board.box.append(rim); // after the tiles: over the face's cells and above the Modules
    else t.box.insertBefore(rim, bar);
    layDots(t, "base", rimTurn);
    t.drawn = undefined; // whether the rim shows depends on where it is
  };
  return t;
}

const TILE_MAKERS: Record<Kind, (name: ModuleName) => Tile> = { key: keyTile, dial: dialTile, knob: knobTile, fader: faderTile, base: baseTile, roller: rollerTile };

/** The tile of the Module `name`, made the first time it is asked for. A press on one of its Controls is let go when its pointer leaves it. */
function tileFor(name: ModuleName, kind: Kind): Tile {
  let t = tiles.get(name);
  if (t) return t;
  t = TILE_MAKERS[kind](name);
  tiles.set(name, t);
  for (const [e, label] of t.controls) {
    controlNames.set(e, label);
    e.addEventListener("pointerleave", (ev) => operateAll(holds.release(ev.pointerId)));
  }
  watcher?.observe(t.box);
  return t;
}

/** Where this browser keeps how far each MasterHub's drawing is turned, after the Base's Module name: `masterhub.bench.turn.base2`. */
const TURN_KEY = "masterhub.bench.turn.";
/** The quarter turns clockwise of each MasterHub's drawing, 0 to 3, by its Base's Module name: read once, set by its Turn button. */
const quarters = new Map<ModuleName, number>();
/** Each board's Turn button, by its Base's Module name, made once and moved as the tiles are, so it keeps the focus. */
const turnButtons = new Map<ModuleName, HTMLButtonElement>();
/**
 * The board each MasterHub was last drawn on, by its Base's Module name; null when it was last drawn kind by kind. boardOf is
 * given it, so that of two Modules out whose last cells overlap, the one on the board stays there (board.ts).
 */
const drawnBoards = new Map<ModuleName, Board | null>();

/** How far the drawing of the MasterHub on `base` is turned: as this browser last kept it, or not at all when it kept nothing or refuses storage. */
function quartersOf(base: ModuleName): number {
  let q = quarters.get(base);
  if (q === undefined) {
    try { q = Number(localStorage.getItem(TURN_KEY + base) ?? 0); } catch { q = 0; }
    q = Number.isInteger(q) ? ((q % 4) + 4) % 4 : 0;
    quarters.set(base, q);
  }
  return q;
}

/**
 * Turns the drawing of the MasterHub on `base` a quarter turn clockwise, for a Base that lies another way round on the desk.
 * It is kept in this browser, by the Base's Module name, and changes nothing in the Service; storage that refuses keeps it
 * for this page only.
 */
function turnDrawing(base: ModuleName): void {
  const q = (quartersOf(base) + 1) % 4;
  quarters.set(base, q);
  try { localStorage.setItem(TURN_KEY + base, String(q)); } catch { /* turned until the page is reloaded */ }
  deskBuilt = undefined; // the board is laid out again at the next draw
  schedule();
}

/** The Turn button of the board of the MasterHub on `base`. */
function turnButton(base: ModuleName, names: boolean): HTMLButtonElement {
  let b = turnButtons.get(base);
  if (!b) {
    b = el("button", { class: "turn", textContent: "Turn" });
    b.addEventListener("click", () => turnDrawing(base));
    turnButtons.set(base, b);
  }
  b.title = "Turn this drawing a quarter turn clockwise, to match how the Base lies on your desk. Only this browser keeps it.";
  b.setAttribute("aria-label", `Turn the drawing${names ? ` of ${sectionTitle(base)}` : ""} a quarter turn clockwise`);
  return b;
}

/**
 * A tile put where it is drawn: on a board over the cells of `piece` and turned as it is drawn there; with no piece, where a
 * tile drawn kind by kind goes (bench.css), the right way up.
 */
function placed(t: Tile, piece?: Piece): HTMLElement {
  t.box.style.gridColumn = piece ? `${piece.column + 1} / span ${piece.columns}` : "";
  t.box.style.gridRow = piece ? `${piece.row + 1} / span ${piece.rows}` : "";
  lay(t, piece?.turn ?? 0);
  return t.box;
}

/**
 * A MasterHub drawn as it lies (board.ts): its Base's face, 4 cells by 6, with each Module's tile over the cells it covers,
 * every cell one size, so a Module that hangs over an edge of the Base is drawn hanging over it. The Base's own tile (its
 * Light, its title, its plug in Operate) stands beside the board with the Turn button, since the Base is under everything. A
 * Module that is not on the board (not plugged in, its last cells taken or unknown) goes in a row under it, drawn as a tile
 * drawn kind by kind is; so does any Module of the section the board does not name, so nothing listed is ever left off. A
 * section takes no more room across than the desk drawn kind by kind (bench.css, --room): with no room beside a wide board
 * the Base's column goes under it, and a board wider still is drawn with smaller cells, for which it is told its columns.
 */
function boardSection(m: Modules, s: Section, b: Board, heading: HTMLElement, names: boolean): HTMLElement {
  const face = el("div", { class: "face" });
  face.style.gridColumn = `${b.face.column + 1} / span ${b.face.columns}`;
  face.style.gridRow = `${b.face.row + 1} / span ${b.face.rows}`;
  const board = el("div", { class: "board" }, face, ...b.pieces.map((p) => placed(tileFor(p.name, m[p.name].kind), p)));
  board.style.gridTemplateColumns = `repeat(${b.columns}, var(--cell))`;
  board.style.gridTemplateRows = `repeat(${b.rows}, var(--cell))`;
  const drawn = new Set([b.base, ...b.pieces.map((p) => p.name), ...b.under]);
  const under = [...b.under, ...s.modules.filter((n) => !drawn.has(n))];
  const section = el("section", { class: "hub lies" }, heading,
    el("div", { class: "lie" }, board, el("div", { class: "beside" }, placed(tileFor(b.base, m[b.base].kind)), turnButton(b.base, names))),
    ...(under.length > 0 ? [el("div", { class: "under" }, ...under.map((n) => placed(tileFor(n, m[n].kind))))] : []));
  section.style.setProperty("--columns", String(b.columns));
  // the Base's rim, with its LEDs' dots, lies over the face, turned as the drawing is
  tileFor(b.base, m[b.base].kind).seatRim?.({ box: board, face: b.face, turn: ((BASE_TURN + 90 * quartersOf(b.base)) % 360) as Turn });
  return section;
}

/**
 * Builds the desk's sections whenever the Modules listed, or where they are, may have changed, or a drawing was turned: one
 * section for each MasterHub (see sections), under its heading once Module names are shown. A MasterHub the table of pads
 * fits is drawn as it lies, on its board (boardSection); any other kind by kind, exactly as it always was. A tile already
 * made is moved, never made again, so it keeps its Screen's picture; the tile of a Module the Service no longer lists goes,
 * with the labels of its Places.
 */
function buildDesk(m: Modules): void {
  if (deskBuilt === seats) return;
  deskBuilt = seats;
  const parts = sections(m), names = named(m);
  for (const [name, t] of tiles) {
    if (m[name] && !neverSeen(m, name)) continue;
    watcher?.unobserve(t.box);
    tiles.delete(name);
    plugging.delete(name);
    for (const place of placesOf(name)) holders.delete(place);
    for (const place of ledPlacesOf(name)) ledEls.delete(place);
    t.rim?.remove(); // on a board it is not in its tile
  }
  for (const base of turnButtons.keys()) if (!m[base]) turnButtons.delete(base);
  for (const base of drawnBoards.keys()) if (!m[base]) drawnBoards.delete(base);
  const boards = parts.map((s) => (s.hub === null ? null : boardOf(m, s, quartersOf(s.hub), drawnBoards.get(s.hub))));
  parts.forEach((s, i) => { if (s.hub !== null) drawnBoards.set(s.hub, boards[i]); });
  // The sections are put in place only when they are others than those drawn: a tile that is moved loses any press on it.
  // Whether a Module on a board is plugged in moves nothing (its tile draws itself dimmed), so it is not part of what is drawn.
  const laid = boards.map((b) => b && { ...b, pieces: b.pieces.map(({ present: _, ...p }) => p) });
  const sig = JSON.stringify([parts, names, laid, parts.map((s) => s.hub !== null && quarters.get(s.hub))]);
  if (sig !== deskSig) {
    deskSig = sig;
    const focused = document.activeElement;
    const built = parts.map((s, i) => {
      const heading = el("h2", { class: "hubtitle", textContent: sectionTitle(s.hub), hidden: !names });
      const b = boards[i];
      if (b) return boardSection(m, s, b, heading, names);
      for (const n of s.modules) tileFor(n, m[n].kind).seatRim?.(); // drawn kind by kind, a Base's rim is in its own tile
      return el("section", { class: "hub" }, heading, ...s.modules.map((n) => placed(tileFor(n, m[n].kind))));
    });
    $("desk").replaceChildren(...built);
    // what had the focus and is still on the desk (a Turn button pressed, a Control) has it again: being moved took it away
    if (focused instanceof HTMLElement && focused !== document.activeElement && $("desk").contains(focused)) focused.focus({ preventScroll: true });
    // past two MasterHubs the desk is several windows tall: a row of jumps, one to each, stays in sight beside it
    const nav = $("hubnav");
    nav.hidden = parts.length < 3;
    nav.replaceChildren("MasterHub", ...parts.map((s, i) => {
      const jump = el("button", { textContent: s.hub === null ? "none" : String(numberOf(s.hub)), title: `Show ${s.hub === null ? "the Modules on no Base" : sectionTitle(s.hub)}` });
      jump.addEventListener("click", () => built[i].scrollIntoView({ block: "start", behavior: "smooth" }));
      return jump;
    }));
    marksDrawn = undefined;
  }
  document.querySelector(".layout")!.classList.toggle("many", parts.length > 1);
}

/**
 * Labels each Place as placeMarks says: the holder by its Applet's name, with a pin mark when Pinned and its own word when it is
 * `missing` or `failed`; below it, quieter, the `blocked` Placements that list the Place ("Drift blocked"). The Place's element
 * takes why something on it is not running as its title. A Key is too small for two lines over its picture: with a holder and
 * blocked ones both, its label is one line, the blocked part cut to `+n` (their names in its title).
 */
function drawHolders(): void {
  for (const [place, h] of holders) {
    const { holder, blocked, why } = placeMarks(mirror, place);
    h.box.hidden = !holder && !blocked;
    h.who.hidden = !holder;
    if (holder) {
      h.name.textContent = holder.name;
      h.pin.hidden = !holder.pinned;
      h.word.hidden = !holder.word;
      h.word.textContent = holder.word ?? "";
      h.word.className = `word ${holder.word ?? ""}`;
      h.who.title = holder.title;
    }
    const short = !!holder && !!blocked && parsePlace(place)?.kind === "key";
    h.box.classList.toggle("both", short);
    h.blocked.hidden = !blocked;
    if (blocked) {
      const n = mirror.placements.filter((p) => p.state === "blocked" && p.places.includes(place)).length;
      h.blocked.textContent = short ? `+${n}` : blocked.text;
      h.blocked.title = blocked.title;
    }
    h.target.title = why ?? h.title;
  }
}

/**
 * The desk during a pick: each Place the pick can take outlined, each picked one marked, the rest dimmed. Outside a pick, the
 * Places of the Placement open in the inspector are marked.
 */
function drawPick(): void {
  $("desk").classList.toggle("picking", picking !== undefined);
  const open = picking ? undefined : mirror.placements.find((p) => p.placement === inspecting);
  // The dots first: an LED of a Pinned Light can be had only while the pick is itself to be Pinned (the bar's box).
  const dots = [...ledEls].map(([place, e]) => {
    const picked = picking?.picked.includes(place) ?? false;
    return { place, e, picked, take: picking !== undefined && !picked && canTake(mirror, picking, place, pinNew), light: lightPlaceOf(place) };
  });
  const wanted = new Set(dots.filter((d) => d.picked || d.take).map((d) => d.light)); // the Lights with a dot to pick or picked
  for (const [place, h] of holders) {
    const picked = picking?.picked.includes(place) ?? false;
    const take = picking !== undefined && !picked && canTake(mirror, picking, place);
    h.target.classList.toggle("picked", picked);
    h.target.classList.toggle("take", take);
    // a Light's element is not dimmed over a dot the pick can have: what dims it would dim the dot in it
    h.target.classList.toggle("dim", picking !== undefined && !picked && !take && !wanted.has(place));
    h.target.classList.toggle("inspected", open?.places.includes(place) ?? false);
  }
  for (const d of dots) {
    const on = d.light === undefined ? undefined : holders.get(d.light)?.target;
    const dimmed = on !== undefined && on.contains(d.e) && on.classList.contains("dim"); // dimmed with what it lies in
    d.e.classList.toggle("picked", d.picked);
    d.e.classList.toggle("take", d.take);
    d.e.classList.toggle("dim", picking !== undefined && !d.picked && !d.take && !dimmed);
    d.e.classList.toggle("inspected", open?.places.includes(d.place) ?? false);
  }
}

/**
 * What each dot says of the Placements on its own Place: its title is its LED in words, then the Placement that holds the
 * LED's Place (its Applet, its id, whether Pinned) and a line for each `blocked` one that lists it, as a Place's title has;
 * and a dot whose own Place a Placement holds is ringed (`held`). A Placement on the Light's Place is the Light's label's.
 */
function drawDotHolders(): void {
  for (const [place, e] of ledEls) {
    const { holder, blocked } = placeMarks(mirror, place);
    e.classList.toggle("held", holder !== undefined);
    e.title = `${ledWords(place)}${holder ? ` · ${holder.title}` : ""}${blocked ? `\n${blocked.title}` : ""}`;
  }
}

/** What the labels, the pick's marks and the selection were last drawn from (see drawMarks). */
let marksDrawn: unknown[] | undefined;

/** The labels of the Places, the dots' titles, the marks of a pick and the selection: drawn again only when a Placement, the pick or its Pinned box, the open Placement, the selection or the desk itself is another, never for a Control event. */
function drawMarks(): void {
  const from = [mirror.placements, mirror.applets, picking, inspecting, selected, pinNew];
  if (marksDrawn && from.every((x, i) => x === marksDrawn![i])) return;
  marksDrawn = from;
  drawHolders();
  drawDotHolders();
  drawPick();
  for (const e of $("desk").querySelectorAll<HTMLElement>("[data-sel]")) e.classList.toggle("sel", e.dataset.sel === selected);
}

/**
 * Draws the desk from the Mirror. A tile is drawn again only when what it shows is another: its Module's entry (the Mirror
 * keeps every other Module's entry as it was), a Light an Applet shows, what an LED plays, its count of Clicks, the mode, or
 * how it is turned as drawn. So a Control event draws one tile, however many Modules there are. A dot that plays a Timeline
 * that moves is recoloured between draws by the animation (tick), which draws nothing else.
 */
function drawDesk(m: Modules): void {
  buildDesk(m);
  const v: TileView = { names: named(m), operate: mode === "operate", up: linked() };
  for (const t of tiles.values()) {
    const e = m[t.name];
    if (!e) continue;
    const w = isLightKind(t.kind) ? watchingOf(t.name) : undefined; // which of its idle dots are drawn
    const from = [e, v.names, v.operate, v.up, plugging.get(t.name), isLightKind(t.kind) ? mirror.shown.lights : undefined, mirror.clicks[t.name], t.turn, isLightKind(t.kind) ? mirror.leds : undefined, w?.pick, w?.selected, w?.over];
    if (!t.drawn || from.some((x, i) => x !== t.drawn![i])) {
      t.drawn = from;
      t.box.classList.toggle("absent", !e.present);
      t.draw(e, v);
      drawOperable(t, e, v);
    }
    const r = mirror.shown[t.name];
    if (t.picture && t.near && typeof r === "number" && r > 0) t.picture.told(r); // 0: none told yet
  }
  drawMarks();
}

/**
 * A click on the desk: during a pick it picks a Place, or lets one go; otherwise it selects, and a Place opens its Placement.
 * An LED's dot is a Place as any other: outside a pick a click on it selects the LED and opens the Placement that lists the
 * LED's own Place, or with none the one on its Light. A dot takes a click only where it is drawn, and during a pick only
 * where the pick can have it or has it (bench.css): any other click goes to what lies under the dot, so a Knob or a Fader is
 * still picked by a click anywhere on it, and a Key under a dot of the Base's rim by a click on the Key.
 */
$("desk").addEventListener("click", (ev) => {
  if (mode === "operate") return; // the pointer works the Controls (see Operate below)
  const target = (ev.target as HTMLElement).closest<HTMLElement>("[data-sel]");
  if (!target) return;
  const place = parsePlace(target.dataset.sel)?.name;
  if (picking) {
    if (place && canTake(mirror, picking, place, pinNew)) picking = toggle(picking, place);
    schedule();
    return;
  }
  selected = target.dataset.sel!;
  // the holder, or where nothing holds the Place, the first blocked Placement that lists it: the others are listed in the inspector
  const listing = (at: PlaceName) => holderOf(mirror, at) ?? mirror.placements.find((p) => p.places.includes(at));
  const light = place === undefined ? undefined : lightPlaceOf(place);
  const on = place && (listing(place) ?? (light === undefined ? undefined : listing(light)));
  if (on) openPlacement(on.placement);
  else closePlacement();
  buildInspector();
  schedule();
});

// ---------- Operate: on a simulated MasterHub the pointer and the keys work the Controls ----------

/** Set up: a click selects a part for the inspector, as on a real MasterHub. Operate (a simulated one only): the pointer works the Controls. */
let mode: "setup" | "operate" = "setup";
const SETUP_INTRO = "The page looks like the MasterHub and draws only what the Service sends. Click any part to set what it shows, or choose an Applet to place.";
const OPERATE_INTRO = "Operate: press a Key, Knob or the Dial (or Space), drag a Fader, turn a Knob, the Dial or a roller with the wheel (down is clockwise, and down on a roller), turn a Knob or the Dial with the arrow keys, roll a roller with the Up and Down keys, and plug Modules in and out from their tiles. What moves is what the Service reports back.";
/** A plug or unplug sent and not yet answered, by Module, with its `id`: its button waits for the `module` message, or the error. */
const plugging = new Map<ModuleName, string>();
const holds = new Holds();
/** Fader drags under way, by pointer: the Fader, its track, how its Module is turned as drawn, and the position last sent. */
const drags = new Map<number, { part: Part & { control: "fader" }; track: HTMLElement; turn: Turn; at: number }>();
/** Each Fader's position as its arrow keys last set it, by its Place, while it keeps the focus: keys pressed faster than the Service answers build on it. */
const keyedAt = new Map<string, number>();
let wheelOn: string | undefined, wheelCarry = 0;
/** When this page last asked the simulation for a new MasterHub or Module, and how long after it a Module first seen is brought into sight. */
let addedAt = -Infinity;
const REVEAL_MS = 5000;
/** A Module first seen just after this page added one: its MasterHub is scrolled into sight at the next draw. */
let reveal: ModuleName | undefined;

const operating = () => mode === "operate" && mirror.simulated && linked();

/** Sends an operation to the simulated MasterHub; while the link is down it is only logged. */
function operateOn(op: Operation): void {
  once(() => send({ type: "simulate", ...op } as SimulateWrite));
}
function operateAll(ops: Operation[]): void {
  for (const op of ops) operateOn(op);
}

function setMode(m: typeof mode): void {
  if (m === mode) return;
  operateAll(holds.releaseAll());
  drags.clear();
  keyedAt.clear();
  mode = m;
  if (m === "operate" && picking) endPick();
  schedule();
}
$("mode-setup").addEventListener("click", () => setMode("setup"));
$("mode-operate").addEventListener("click", () => setMode("operate"));

function plugOrUnplug(name: ModuleName): void {
  const e = mirror.modules?.[name];
  if (!operating() || !e || plugging.has(name)) return;
  const id = nextId();
  plugging.set(name, id);
  setTimeout(() => { if (plugging.get(name) === id) { plugging.delete(name); schedule(); } }, 10_000); // a join that never ends frees the button
  try { send({ type: "simulate", module: name, present: !e.present, id }); } catch (err) {
    plugging.delete(name);
    if (!(err instanceof NotSent)) throw err;
  }
}

/** Adds to the simulation what was never there: a whole MasterHub, or one Module on the MasterHub chosen. What joins is told by `module` messages, and drawn from them. */
function addToSimulation(what: "masterhub" | Kind): void {
  if (!operating()) return;
  const hub = $<HTMLSelectElement>("add-to").value;
  addedAt = performance.now();
  operateOn(what === "masterhub" ? { add: what } : { add: what, ...(hub ? { hub } : {}) });
}
$("add-hub").addEventListener("click", () => addToSimulation("masterhub"));
$<HTMLSelectElement>("add-module").addEventListener("change", (ev) => {
  const select = ev.target as HTMLSelectElement, kind = kindOf(select.value);
  select.value = ""; // it is a menu: it shows its name again
  if (kind) addToSimulation(kind);
});

/** In Operate, a tile's plug and what the keyboard can reach on it: each Control named for a screen reader. */
function drawOperable(t: Tile, e: ModuleEntry, v: TileView): void {
  const what = spoken(t.name);
  t.plug.hidden = !v.operate;
  t.plug.textContent = e.present ? "Unplug" : "Plug in";
  t.plug.title = e.present ? `Pull ${what} out` : `Plug ${what} in`;
  t.plug.setAttribute("aria-label", t.plug.title);
  t.plug.disabled = !v.up || plugging.has(t.name);
  for (const [c, label] of t.controls) {
    if (v.operate) {
      c.tabIndex = 0;
      c.setAttribute("aria-label", v.names ? `${label} of ${t.name}` : label);
      c.setAttribute("role", t.kind === "fader" ? "slider" : t.kind === "roller" ? "group" : "button"); // a roller is turned, not pressed
    } else for (const a of ["tabindex", "aria-label", "role"]) c.removeAttribute(a);
  }
}

/** What the simulation's bar was last drawn from. */
let simDrawn: string | undefined;

/** The notice, the switch, the hint under the header, and in Operate what adds a MasterHub or a Module (each tile draws its own plug: see drawOperable). */
function drawSimulated(): void {
  if (!mirror.simulated && mode === "operate") setMode("setup"); // the page now talks to a Service on a real MasterHub
  const hubs = mirror.modules ? sections(mirror.modules).flatMap((s) => (s.hub === null ? [] : [s.hub])) : [];
  const key = JSON.stringify([mirror.simulated, mode, linked(), hubs]);
  if (key === simDrawn) return;
  simDrawn = key;
  $("simbar").hidden = !mirror.simulated;
  $("simnote").textContent = `Simulated MasterHub${hubs.length > 1 ? "s" : ""}: no device is attached`;
  $("mode-setup").setAttribute("aria-pressed", String(mode === "setup"));
  $("mode-operate").setAttribute("aria-pressed", String(mode === "operate"));
  $("intro").textContent = mode === "operate" ? OPERATE_INTRO : SETUP_INTRO;
  $("desk").classList.toggle("operate", mode === "operate");
  $("simadd").hidden = mode !== "operate";
  $<HTMLButtonElement>("add-hub").disabled = $<HTMLSelectElement>("add-module").disabled = !linked();
  // which MasterHub a new Module goes on: asked only when there is more than one
  const to = $<HTMLSelectElement>("add-to"), was = to.value;
  to.replaceChildren(...hubs.map((h) => el("option", { value: h, textContent: `on ${sectionTitle(h)}` })));
  if (hubs.includes(was)) to.value = was;
  to.hidden = hubs.length < 2;
  to.disabled = !linked();
}

/** The Control a desk event is on: its element and what it is; undefined off the Controls (a Dial module's title names the Dial too, and is not it). */
function controlAt(target: EventTarget | null): { e: HTMLElement; part: Part } | undefined {
  const e = (target as HTMLElement | null)?.closest?.<HTMLElement>("[data-sel]");
  const part = partOf(e?.dataset.sel);
  return e && part && controlNames.has(e) ? { e, part } : undefined;
}

/** How a Control's Module is turned as drawn: 0 drawn kind by kind, or on a board as it lies there (see lay). */
const drawnTurn = (part: Part): Turn => tiles.get(moduleOf(part))?.turn ?? 0;

/**
 * A Fader drag: where the pointer is along the track as it is drawn, 100 at its drawn top and 0 at its drawn bottom however
 * its Module is turned (upFraction), sent when it differs from what was last sent.
 */
function drag(ev: PointerEvent): void {
  const d = drags.get(ev.pointerId);
  if (!d) return;
  const at = Math.round(upFraction(d.turn, d.track.getBoundingClientRect(), ev.clientX, ev.clientY) * 100);
  if (at === d.at) return;
  d.at = at;
  operateOn(moveTo(d.part, at));
}

$("desk").addEventListener("pointerdown", (ev) => {
  const c = controlAt(ev.target);
  if (!operating() || !c || ev.button !== 0) return;
  ev.preventDefault(); // no text selection, no scrolling under a finger
  c.e.focus({ preventScroll: true });
  if (c.part.control === "fader") {
    keyedAt.delete(c.e.dataset.sel!);
    c.e.setPointerCapture(ev.pointerId); // the drag follows the pointer off the track
    drags.set(ev.pointerId, { part: c.part as Part & { control: "fader" }, track: c.e, turn: drawnTurn(c.part), at: -1 });
    drag(ev);
    return;
  }
  operateAll(holds.hold(ev.pointerId, c.part));
});
$("desk").addEventListener("pointermove", drag);
const letGo = (ev: PointerEvent) => { drags.delete(ev.pointerId); operateAll(holds.release(ev.pointerId)); };
$("desk").addEventListener("pointerup", letGo);
$("desk").addEventListener("pointercancel", letGo);
window.addEventListener("blur", () => { drags.clear(); operateAll(holds.releaseAll()); }); // a press is never left down

$("desk").addEventListener("wheel", (ev) => {
  const c = controlAt(ev.target);
  if (!operating() || !c || (c.part.control !== "knob" && c.part.control !== "dial" && c.part.control !== "roller")) return;
  ev.preventDefault(); // the wheel turns it, and the page stays where it is
  if (c.e.dataset.sel !== wheelOn) { wheelOn = c.e.dataset.sel; wheelCarry = 0; }
  const r = wheelClicks(ev.deltaY, ev.deltaMode, wheelCarry);
  wheelCarry = r.carry;
  const op = turn(c.part, r.clicks);
  if (op) operateOn(op);
}, { passive: false });

/**
 * Space presses a focused Key, Knob or Dial until it comes up; the arrow keys turn a Knob or a Dial and move a Fader, and Up and Down roll a roller up and down. On a
 * Fader they are a slider's however it is drawn, on its side or upside down: up and right raise it, down and left lower it
 * (keyOperation), as a screen reader tells a person of any slider.
 */
$("desk").addEventListener("keydown", (ev) => {
  const c = controlAt(ev.target);
  if (!operating() || !c || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const sel = c.e.dataset.sel!;
  if (ev.key === " ") {
    if (c.part.control === "fader" || c.part.control === "roller") return; // moved or turned, not pressed
    ev.preventDefault();
    if (!ev.repeat) operateAll(holds.hold(`key ${sel}`, c.part));
    return;
  }
  if (!STEP_KEYS.has(ev.key) || c.part.control === "key") return;
  ev.preventDefault(); // the page does not scroll, even at a Fader's end
  const on = mirror.modules?.[moduleOf(c.part)];
  const at = c.part.control === "fader" ? (keyedAt.get(sel) ?? (on?.kind === "fader" ? on.faders[c.part.index].at : 0)) : 0;
  const op = keyOperation(c.part, ev.key, at);
  if (op && "at" in op) keyedAt.set(sel, op.at);
  if (op) operateOn(op);
});
$("desk").addEventListener("keyup", (ev) => {
  const c = controlAt(ev.target);
  if (c && ev.key === " ") operateAll(holds.release(`key ${c.e.dataset.sel}`));
});
$("desk").addEventListener("focusout", (ev) => {
  const c = controlAt(ev.target);
  if (!c) return;
  operateAll(holds.release(`key ${c.e.dataset.sel}`));
  if (c.part.control === "fader") keyedAt.delete(c.e.dataset.sel!);
});

// ---------- the inspector: built when the selection changes, its inputs refreshed from the Mirror ----------

let refreshers: ((m: Modules) => void)[] = [];

function drawInspector(): void {
  if (!mirror.modules) return;
  if (!inspectorBuilt) buildInspector();
  for (const r of refreshers) r(mirror.modules);
}
let inspectorBuilt = false;

/** Inputs the person is in the middle of changing: a drag, a list open. Only these are left alone when the Mirror changes. (The colour picker keeps its own.) */
const midEdit = new WeakSet<Element>();

/** Marks `input` mid-edit from its first `input` event (or a pointer press, for a slider) until the edit ends: `change`, or it loses focus. The input then follows the Mirror again, so a write the Service refused snaps back and another Client's change shows. */
function trackEdit(input: HTMLInputElement | HTMLSelectElement): void {
  const begin = () => midEdit.add(input), end = () => midEdit.delete(input);
  input.addEventListener("input", begin);
  input.addEventListener("change", end);
  input.addEventListener("blur", end);
  if (input.type === "range") {
    input.addEventListener("pointerdown", begin);
    input.addEventListener("pointerup", end);
    input.addEventListener("pointercancel", end);
  }
}

/** Keys that step a slider's value. */
const STEP_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]);

/**
 * Sends `input` while the person changes it, through a liveSender: at most one write per 50 ms, and one gesture (one undo step)
 * per edit. Call it after `trackEdit`.
 * - A drag: its `input` events, then `change` sends the final value and ends the edit.
 * - A slider moved from the keyboard: every step (an `input`, then a `change`) goes on the same edit, which ends 400 ms after the
 *   last step or when the slider loses focus, so a held key is one undo step. The slider stays mid-edit until then.
 * - An edit that gets no `change` (a drag let go where it began) ends one tick after `pointerup` or `blur`.
 * However an edit ends, the input follows the Mirror again.
 */
function sendLive(input: HTMLInputElement, write: (value: string, gesture: string) => void): void {
  const live = liveSender(write, { ended: () => { midEdit.delete(input); schedule(); } });
  let keyed = false; // the values come from the keyboard
  if (input.type === "range") input.addEventListener("keydown", (ev) => { if (STEP_KEYS.has(ev.key)) keyed = true; });
  input.addEventListener("pointerdown", () => { keyed = false; });
  input.addEventListener("input", () => (keyed ? live.step(input.value) : live.input(input.value)));
  input.addEventListener("change", () => {
    if (keyed) midEdit.add(input); // trackEdit has just ended the edit; a keyboard edit goes on until it is quiet
    else live.commit(input.value);
  });
  const endSoon = () => setTimeout(() => live.end(), 0); // after the `change` that may come with it
  input.addEventListener("pointerup", endSoon);
  input.addEventListener("blur", () => { keyed = false; endSoon(); });
}

/** Sets an input's value from the Mirror unless the person is mid-edit on it. */
function setValue(input: HTMLInputElement | HTMLSelectElement, value: string): void {
  if (!midEdit.has(input) && input.value !== value) input.value = value;
}

function buildInspector(): void {
  inspectorBuilt = true;
  refreshers = [];
  nudger = undefined;
  const { module, kind, index: i, led } = selection(selected) ?? { module: "key", kind: "key" as Kind, index: 0, led: undefined };
  const box = $("inspector");
  const parts: Node[] = [];

  const imageParts = (header: ImageHeader, what: string): Node[] => {
    const file = el("input", { type: "file", accept: "image/png,image/jpeg" });
    file.addEventListener("change", async () => {
      const f = file.files?.[0];
      file.value = ""; // the same file can be chosen again
      if (f) { const bytes = new Uint8Array(await f.arrayBuffer()); once(() => sendFrame(header, bytes)); }
    });
    const clear = el("button", { textContent: "Clear" });
    clear.addEventListener("click", () => once(() => sendFrame(header)));
    return [el("label", { textContent: `${what} (any size; the Service fits it)` }), file, el("div", { class: "row" }, clear)];
  };

  /**
   * The nudge of Key `index`'s hand-set image: where it is, in canvas pixels; an arrow for each way, one pixel a press, greyed
   * where the next would pass 5; and Reset, to 0, 0. An arrow moves the picture the way it points on the page, so on a tile
   * drawn turned it is turned into canvas x, y first. While the pointer is in the box the arrow keys are the arrows.
   */
  const nudgeParts = (index: number): Node[] => {
    const WORDS: Record<Arrow, [string, string]> = { up: ["↑", "up"], left: ["←", "left"], right: ["→", "right"], down: ["↓", "down"] };
    const value = el("span", { class: "nudge-value" });
    const arrows = Object.fromEntries((Object.keys(WORDS) as Arrow[]).map((a) => {
      const b = el("button", { class: `nudge-${a}`, textContent: WORDS[a][0], title: `Move this Key's image one pixel ${WORDS[a][1]}` });
      b.setAttribute("aria-label", `Nudge ${WORDS[a][1]}`);
      b.addEventListener("click", () => nudgePress(module, index, a));
      return [a, b];
    })) as Record<Arrow, HTMLButtonElement>;
    const reset = el("button", { textContent: "Reset", title: "Back to 0, 0: the image on its Key slot" });
    reset.addEventListener("click", () => sendNudge(module, index, { x: 0, y: 0 }));
    const box = el("div", { class: "nudge" }, el("div", { class: "nudge-pad" }, ...Object.values(arrows)), el("div", { class: "nudge-side" }, value, reset));
    nudger = { box, press: (a) => nudgePress(module, index, a) };
    refreshers.push((m) => {
      const e = m[module];
      if (e?.kind !== "key") return;
      const shown = keyPixels(e, index).nudge, now = nudgeNow(e, module, index), up = linked(), turn = tiles.get(module)?.turn ?? 0;
      value.textContent = `${shown.x}, ${shown.y}`;
      for (const a of Object.keys(arrows) as Arrow[]) arrows[a].disabled = !up || nudgedBy(now, nudgeStep(a, turn)) === null;
      reset.disabled = !up || (now.x === 0 && now.y === 0);
    });
    return [el("label", { textContent: "Nudge (x, y in canvas pixels, up to 5 each way)" }), box,
      el("p", { class: "hint", textContent: "Moves this Key's own image and nothing else. With the pointer in this box, the arrow keys do the same." })];
  };

  /** The brightness of the selected Module's Screen. */
  const screenPart = (): Node[] => {
    const label = el("label");
    const slider = el("input", { type: "range", min: "1", max: "100" });
    trackEdit(slider); // before the handlers below, so the edit has ended when the final write goes out
    slider.addEventListener("input", () => { label.textContent = `Screen brightness (${slider.value})`; });
    sendLive(slider, (value, gesture) => send({ type: "screen", module, brightness: Number(value), gesture }));
    refreshers.push((m) => {
      const e = m[module];
      if ((e?.kind !== "key" && e?.kind !== "dial") || midEdit.has(slider)) return;
      label.textContent = `Screen brightness (${e.screen.brightness})`;
      setValue(slider, String(e.screen.brightness));
    });
    return [label, slider];
  };

  /** Whether the selected Key module's void pixels are sent as they were written; off, the Service sends them black. */
  const voidPart = (): Node[] => {
    const box = el("input", { type: "checkbox" });
    box.addEventListener("change", () => {
      const show = box.checked;
      try { send(voidWrite(module, show)); } catch (e) {
        if (!(e instanceof NotSent)) throw e;
        box.checked = !show; // the link is down: the box says what the Service holds
      }
    });
    refreshers.push((m) => {
      const e = m[module];
      if (e?.kind === "key") box.checked = voidOf(e) === "shown";
    });
    return [el("label", { class: "check" }, box, VOID_LABEL), el("p", { class: "hint", textContent: VOID_HINT })];
  };

  /** Colour, brightness and effect of one Light of the selected Module, or of every Light on a Fader or Knob module (`index` absent); it shows the first Light's values. */
  const lightParts = (index: number | undefined): Node[] => {
    const read = (m: Modules): Light | undefined => {
      const e = m[module];
      return e?.kind === "base" ? e.light : e?.kind === "fader" ? e.faders[index ?? 0].light : e?.kind === "knob" ? e.knobs[index ?? 0].light : undefined;
    };
    const write = (props: Partial<LightWrite>) => send({ type: "light", module, ...(index === undefined ? {} : { index }), ...props });
    // one drag on the disc, or one run of its arrow keys, is one edit: live writes and one undo step, as for a slider
    const picker: Picker = colourPicker(liveSender((value, gesture) => write({ colour: value, gesture }), { ended: () => { picker.ended(); schedule(); } }));
    const label = el("label");
    const level = el("input", { type: "range", min: "1", max: "100" });
    trackEdit(level);
    level.addEventListener("input", () => { label.textContent = `Lighting brightness (${level.value})`; });
    sendLive(level, (value, gesture) => write({ brightness: Number(value), gesture }));
    const effect = el("select", {}, ...EFFECTS.map((e) => el("option", { value: e, textContent: e })));
    trackEdit(effect);
    effect.addEventListener("change", () => once(() => write({ effect: effect.value as Effect }))); // one write, no gesture
    refreshers.push((m) => {
      const l = read(m);
      if (!l) return;
      picker.show(l.colour);
      if (!midEdit.has(level)) { label.textContent = `Lighting brightness (${l.brightness})`; setValue(level, String(l.brightness)); }
      setValue(effect, l.effect);
    });
    return [el("label", { textContent: "Lighting colour" }), picker.node, label, level, el("label", { textContent: "Lighting effect" }), effect];
  };

  /** The heading: what is selected, and on which Module once Module names are shown. */
  const title = (text = moduleTitle(kind)) => {
    const h = el("h1");
    let tagged: boolean | undefined;
    refreshers.push((m) => {
      if (named(m) === tagged) return;
      tagged = named(m);
      h.replaceChildren(text, ...(tagged ? [" ", nameTag(module)] : []));
    });
    return h;
  };
  const sub = (text: (m: Modules) => string) => {
    const p = el("p", { class: "sub" });
    refreshers.push((m) => { p.textContent = text(m); });
    return p;
  };
  const section = (text: string) => el("h3", { textContent: text });
  const allHint = (what: string) => el("p", { class: "hint", textContent: `A change here sets every ${what}. It shows the first one's values.` });
  const pressed = (down: boolean | undefined) => (down ? "down" : "up");

  /** A block of lines that follows the Mirror, built again only when they are other lines; hidden while there is none. */
  const lines = (cls: string, say: () => string[], heading?: string) => {
    const box = el("div", { class: cls });
    let drawn: string | undefined;
    refreshers.push(() => {
      const now = say(), key = now.join("\n");
      if (key === drawn) return;
      drawn = key;
      box.hidden = now.length === 0;
      box.replaceChildren(...(heading === undefined ? [] : [section(heading)]), ...now.map((text, n) => el("p", { class: heading !== undefined && n === 0 ? "sub" : "hint", textContent: text })));
    });
    return box;
  };
  /** A selected LED: what it is, what it plays and who set it (leds.ts, ledFacts), above what the inspector shows for its Light. */
  const ledPart = () => lines("ledfacts", () => ledFacts(mirror, selected), "LED");
  /** On a Module that lights whole Lights, the one line that says so; a selected LED's own lines end with it already. */
  const wholePart = () => lines("wholelights", () => { const line = wholeLightsLine(mirror, module); return line === undefined ? [] : [line]; });

  /** The Pixel view may be a long way down a desk of several MasterHubs: a button brings it into sight. */
  const showPixels = () => {
    const show = el("button", { textContent: "Show the Pixel view" });
    show.addEventListener("click", () => $("pixelview").scrollIntoView({ block: "nearest", behavior: "smooth" }));
    return el("div", { class: "row actions" }, show);
  };

  /** A Light with LEDs set alone, on a Module that lights each LED: how many, by which Placements, and where its own colour still shows (leds.ts, aloneLine). */
  const alonePart = (light: PlaceName) => lines("alone", () => { const line = aloneLine(mirror, light); return line === undefined ? [] : [line]; });

  if (led !== undefined) parts.push(ledPart());
  if (kind === "key" && i !== undefined) {
    parts.push(title(`Key ${i}`), sub((m) => { const e = m[module]; return pressed(e?.kind === "key" && e.keys[i].down); }), ...imageParts({ type: "image", module, index: i }, "Key image"), ...nudgeParts(i));
  } else if (kind === "key") {
    parts.push(title(), ...imageParts({ type: "image", module, panel: true }, "Whole-panel image, one picture across all 15 Keys"), section("Screen"), ...screenPart(), ...voidPart(),
      section("Pixel view"), el("p", { class: "hint", textContent: "Under the desk while this Key module is selected: its canvas pixel for pixel, the ruler picture and the Probe." }), showPixels());
  } else if (kind === "dial") {
    parts.push(title("Dial"), sub((m) => { const e = m[module]; return `${pressed(e?.kind === "dial" && e.down)}, ${clicksOf(mirror, module)} clicks`; }), ...imageParts({ type: "image", module }, "Dial Screen image"), section("Screen"), ...screenPart());
  } else if (kind === "knob" && i !== undefined) {
    parts.push(title(`Knob ${i}`), sub((m) => { const e = m[module]; return `${pressed(e?.kind === "knob" && e.knobs[i].down)}, ${clicksOf(mirror, module, i)} clicks`; }), alonePart(`${module}:${i}`), ...lightParts(i));
  } else if (kind === "knob") {
    parts.push(title(), allHint("Knob Light"), ...lightParts(undefined));
  } else if (kind === "fader" && i !== undefined) {
    parts.push(title(`Fader ${i}`), sub((m) => { const e = m[module]; return `at ${e?.kind === "fader" ? e.faders[i].at : 0}`; }), alonePart(`${module}:${i}`), ...lightParts(i));
  } else if (kind === "fader") {
    parts.push(title(), allHint("Fader Light"), ...lightParts(undefined));
  } else if (kind === "roller" && i !== undefined) {
    // The Service never writes to a Roller module: no Light, no Screen, nothing to set. Only what was heard of it.
    parts.push(title(`Roller ${i}`), sub(() => rollerLine(mirror, module, i)));
  } else if (kind === "roller") {
    parts.push(title(), el("p", { class: "hint", textContent: "The Service does not write to a Roller module: it has no Light and no Screen. Its rollers count the Clicks heard from them since this page last connected to the Service." }));
  } else {
    parts.push(title(), alonePart(module), ...lightParts(undefined));
  }
  if (isLightKind(kind) && led === undefined) parts.push(wholePart());
  parts.push(namePart(module));
  box.replaceChildren(...parts);
  if (mirror.modules) for (const r of refreshers) r(mirror.modules);
}

// ---------- the nudge of a Key's hand-set image: the inspector's arrows, and the arrow keys while the pointer is in its box ----------

const ARROW_KEYS: Record<string, Arrow> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
/** The newest nudge this page sent and has not had echoed: the next press builds on it, so presses made faster than the Service answers each move a pixel. */
let nudgeSent: { module: ModuleName; index: number; nudge: Nudge; id: string } | undefined;
/** The run of arrow presses under way, and the Key it is on: presses within a second of each other on one Key share a gesture, so they are one undo step. */
let nudgeRunOn: { sel: string; gesture: (now: number) => string } | undefined;
/** The nudge box of the inspector as built now, and what a press of an arrow does there. */
let nudger: { box: HTMLElement; press: (arrow: Arrow) => void } | undefined;

/** The nudge a press builds on: the one this page sent last, while its echo is on its way; else the Mirror's. */
function nudgeNow(e: KeyEntry, module: ModuleName, index: number): Nudge {
  return nudgeSent?.module === module && nudgeSent.index === index ? nudgeSent.nudge : keyPixels(e, index).nudge;
}

/** Sends a Key's nudge: `x` and `y` are the new nudge, not a step. With a `gesture`, writes that share it are one undo step. */
function sendNudge(module: ModuleName, index: number, nudge: Nudge, gesture?: string): void {
  const id = nextId();
  once(() => {
    send({ type: "nudge", module, index, x: nudge.x, y: nudge.y, id, ...(gesture === undefined ? {} : { gesture }) });
    nudgeSent = { module, index, nudge, id };
  });
}

/**
 * One press of a nudge arrow: the Key's image moves one pixel the way the arrow points on the page, however its tile is
 * drawn turned (nudgeStep), and no further than 5 either way (nudgedBy).
 */
function nudgePress(module: ModuleName, index: number, arrow: Arrow): void {
  const e = mirror.modules?.[module];
  if (e?.kind !== "key" || !linked()) return;
  const next = nudgedBy(nudgeNow(e, module, index), nudgeStep(arrow, tiles.get(module)?.turn ?? 0));
  if (!next) return;
  const sel = `${module}:${index}`;
  if (nudgeRunOn?.sel !== sel) nudgeRunOn = { sel, gesture: nudgeRun(nextGesture) };
  sendNudge(module, index, next, nudgeRunOn.gesture(performance.now()));
}

/** A field that takes the arrow keys or typing for itself: a text field, a slider, a list, the colour disc. It keeps its keys. */
const takesKeys = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(t.tagName) || t.classList.contains("disc"));

// While a step of Map the windows is on, Enter and the arrow keys are the walk's and nothing else on the page hears them.
// While the pointer is in the nudge box the four arrow keys are its arrows, and nothing else on the page hears them. While the
// Pixel view shows a probe line, the arrow keys along it step it. None takes a key from a field that has the focus and takes
// keys itself, and the Probe takes none from one of Operate's Controls.
document.addEventListener("keydown", (ev) => {
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const arrow = ARROW_KEYS[ev.key];
  const module = pixelModule(), line = module ? lineOf(probeNow(module)) : null;
  const to = keyGoesTo({
    field: takesKeys(ev.target), walking: walking !== undefined && walking.module === module, inNudgeBox: arrow !== undefined && nudger?.box.isConnected === true && nudger.box.matches(":hover"),
    probeLine: line !== null, onControl: operating() && controlAt(ev.target) !== undefined,
  });
  if (to === "walk") {
    if (!arrow && ev.key !== "Enter") return;
    ev.preventDefault(); // the page does not scroll, and a button that has the focus is not pressed
    ev.stopPropagation();
    if (arrow) walkArrow(arrow, ev.shiftKey);
    else if (!ev.repeat) walkEnter();
    return;
  }
  if (arrow && to === "nudge") {
    ev.preventDefault();
    ev.stopPropagation();
    nudger!.press(arrow);
    return;
  }
  if (to !== "probe" || !module || !line) return;
  if (arrow) {
    const next = probeStep(line, arrow, ev.shiftKey);
    if (!next) return;
    ev.preventDefault(); // the page does not scroll
    ev.stopPropagation();
    askProbe(module, pictureOf(next));
  }
}, true);

// ---------- the Pixel view: a selected Key module's canvas pixel for pixel, the ruler picture, and the Probe ----------

/**
 * What Map the windows recorded, and which walks ended on this page: kept by the Module's serial, in this browser too, until
 * that Module's next walk starts. The name on another Module (after a swap, or a forget and a rejoin) is offered none of it.
 */
const walks = walkKeeper((() => { try { return localStorage; } catch { return undefined; } })());
/** The walk under way: the Module and the step of WALK it is on. */
let walking: { module: ModuleName; step: number } | undefined;
/** The Module under that name now, as a walk is kept: by the serial its entry says. */
const walkedOn = (module: ModuleName): Walked => ({ module, serial: mirror.modules?.[module]?.serial ?? null });
/** That Module's walk ended on this page, at its last step or at Stop. */
const walkEnded = (module: ModuleName): void => walks.end(walkedOn(module));
/** Where the Probe's column and row were last seen on each Module (as the Service echoed them), for this page: where each line starts when it is turned on again. */
const probeLines = new Map<ModuleName, Record<Probe["axis"], number>>();

/** The table of Key windows in force on that Module, as the Service last said; the default for a name the Mirror does not hold as a Key module. */
function tableOf(module: ModuleName): WindowTable {
  const e = mirror.modules?.[module];
  return e?.kind === "key" ? windowsOf(e).table : DEFAULT_WINDOWS;
}
/** The step of the walk that is on, by the table in force on its Module: its line starts outside that table's edge. */
function stepOn(): Readonly<WalkStep> | undefined {
  return walking ? walkSteps(tableOf(walking.module))[walking.step] : undefined;
}

/** `windows` writes sent and not yet answered, by `id`, with the Module each named. */
const windowsSent = new Map<string, ModuleName>();
/** The Service's newest refusal of a `windows` write, for the Pixel view to show beside the button that asked. */
let windowsRefused: { module: ModuleName; text: string } | undefined;

/** Sets that Module's table of Key windows (Use these windows), or with null puts the default back (Back to default). */
function sendWindows(module: ModuleName, table: WindowTable | null): void {
  const id = nextId();
  windowsRefused = undefined;
  once(() => { send({ ...windowsWrite(module, table), id }); windowsSent.set(id, module); });
}

/** A `windows` echo, after the Mirror took it: this page's write is answered, and a refusal shown for that Module is of the past. */
function windowsHeard(msg: WindowsEcho): void {
  if (msg.id !== undefined) windowsSent.delete(msg.id);
  if (windowsRefused?.module === msg.module) windowsRefused = undefined;
}

/** A new connection: no answer comes to a write sent over the old one. */
function windowsLinked(): void {
  windowsSent.clear();
  windowsRefused = undefined;
}

/** What the walk recorded on the Module now under that name. */
const walkOf = (module: ModuleName): WalkResult => walks.of(walkedOn(module));

function keepWalk(module: ModuleName, result: WalkResult): void {
  walks.keep(walkedOn(module), result);
  schedule();
}

/**
 * The probe as this page drives it on one Key module: `probe` writes, no faster than their echoes come back (echoPaced), so a
 * held arrow key ends where the person stopped. What the page shows of the probe (the line's coordinate, which button is
 * pressed) is always the Mirror's, that is, what the Service last echoed: the coordinate shown is the line shown.
 *
 * `asked`: the newest picture this page asked for while an echo of its own is still to come (undefined when none is), which
 * the next arrow press builds on, so presses made faster than the Service answers each move a pixel. `mine`: the probe now
 * set there was written last by this page, so it is this page's to end when the selection moves on; another Client's write
 * (an echo with no `id`) makes it theirs.
 */
interface Probing { module: ModuleName; asked: ProbePicture | null | undefined; waiting: string | undefined; mine: boolean; paced: EchoPaced<ProbePicture | null> }
let probing: Probing | undefined;

/** The probe set on `module`, as the Service last said. */
function probeShown(module: ModuleName): ProbePicture | null {
  const e = mirror.modules?.[module];
  return e?.kind === "key" ? probeOf(e) : null;
}

/** The probe a step builds on: the one this page asked for last, while its echo is on its way; else the Mirror's. */
function probeNow(module: ModuleName): ProbePicture | null {
  return probing?.module === module && probing.asked !== undefined ? probing.asked : probeShown(module);
}

/** Asks the Service to show `picture` over everything on `module`'s Screen (null: to end the probe), when the echo of the write before it is back. */
function askProbe(module: ModuleName, picture: ProbePicture | null): void {
  if (mirror.modules?.[module]?.kind !== "key" || !linked()) return;
  if (probing?.module !== module) {
    leaveProbe();
    const p: Probing = {
      module, asked: undefined, waiting: undefined, mine: false,
      paced: echoPaced<ProbePicture | null>((want) => {
        const id = nextId();
        send({ type: "probe", module, ...(want ?? { show: null }), id }); // throws NotSent while the link is down: not waited for
        p.waiting = id;
      }),
    };
    probing = p;
  }
  probing.asked = picture;
  probing.paced.offer(picture);
  if (!probing.paced.busy) probing.asked = undefined; // it could not be sent
  schedule();
}

/** One of this page's probe writes is answered (echoed, or refused): the newest one waiting is sent, and with none the Mirror's is the probe again. */
function probeAnswered(p: Probing): void {
  p.waiting = undefined;
  p.paced.echoed();
  if (!p.paced.busy) p.asked = undefined;
}

/** A `probe` echo, after the Mirror took it: where a line is, is where that line starts next time; and whose the probe is now. */
function probeHeard(msg: ProbeEcho): void {
  if (msg.show === "column" || msg.show === "row") {
    const at = probeLines.get(msg.module) ?? probeStart(tableOf(msg.module));
    at[msg.show] = msg.at ?? at[msg.show];
    probeLines.set(msg.module, at);
  }
  const p = probing;
  if (!p || p.module !== msg.module) return;
  if (msg.id !== undefined && msg.id === p.waiting) { p.mine = msg.show !== null; probeAnswered(p); }
  else if (msg.id === undefined) p.mine = false; // another Client wrote it, or the Service ended it
}

/** The refusal of the write with this `id`: when it is this page's probe write that is out, the newest one waiting is sent. */
function probeRefused(id: string): void {
  if (probing && probing.waiting === id) probeAnswered(probing);
}

/** A new connection: the Service ended this page's probe when the old one closed, and no echo of a write sent over it comes. */
function probeLinked(): void {
  probing?.paced.drop();
  probing = undefined;
  if (walking) { walkEnded(walking.module); walking = undefined; } // its line is gone with the old connection: what was recorded stays
}

/**
 * The page leaves the probe it set (the selection moved on, or the page is closing): it is ended, with any write still waiting
 * dropped. A probe another Client wrote last is left as it is, and so is one on a Module that has been forgotten (the Service
 * ended that one). The Service ends it too when this page's connection closes.
 */
function leaveProbe(): void {
  const p = probing;
  if (!p) return;
  probing = undefined;
  p.paced.drop();
  const ours = p.mine || (p.asked !== undefined && p.asked !== null); // set, or on its way
  if (ours && mirror.modules?.[p.module]) once(() => send({ type: "probe", module: p.module, show: null }));
  schedule();
}

/** The walk goes to that step: its line is put where the step starts. Past the last step it ends. */
function walkGo(module: ModuleName, step: number): void {
  if (step >= WALK.length) { walkEnd(); return; }
  walking = { module, step: Math.max(0, step) };
  const s = stepOn()!;
  askProbe(module, pictureOf({ axis: s.axis, at: s.start }));
  schedule();
}

/** A new walk: what the last one recorded is dropped. */
function walkStart(module: ModuleName): void {
  if (!linked()) return;
  walks.end(walkedOn(module), false);
  keepWalk(module, emptyWalk());
  walkGo(module, 0);
  $("pixelview").scrollIntoView({ block: "start" }); // the step's words, and the picture under them, in sight
}

/** The walk ends, at its last step or at Stop: the probe ends, and what was recorded stays to be copied. */
function walkEnd(): void {
  const w = walking;
  if (!w) return;
  walking = undefined;
  walkEnded(w.module);
  askProbe(w.module, null);
  schedule();
}

/** The line of the step that is on: the one this page asked for last, else the Service's; undefined when the Screen shows no line of the step's axis. */
function walkAt(): number | undefined {
  if (!walking) return undefined;
  const line = lineOf(probeNow(walking.module));
  return line && line.axis === WALK[walking.step].axis ? line.at : undefined; // a step's axis is the same whatever the table
}

/** An arrow key during a step: along the step's axis it moves the line; across it, nothing. */
function walkArrow(arrow: Arrow, shift: boolean): void {
  if (!walking) return;
  const s = stepOn()!, next = walkMove(s, walkAt() ?? s.start, arrow, shift);
  if (next !== null) askProbe(walking.module, pictureOf({ axis: s.axis, at: next }));
}

/** Enter during a step: the line where it is, is that edge, and the next step begins. With no line of the step's on the Screen, the step begins again. */
function walkEnter(): void {
  if (!walking || !linked()) return;
  const { module, step } = walking, at = walkAt();
  if (at === undefined) { walkGo(module, step); return; }
  keepWalk(module, walkRecorded(walkOf(module), step, at));
  walkGo(module, step + 1);
}

window.addEventListener("pagehide", leaveProbe); // a page closed with its probe on ends it, if the link takes it; the Service ends it all the same

/** The Pixel view as built for one Key module. */
interface PixelView {
  module: ModuleName;
  picture: NewestPicture;
  /** The Key Screen's newest picture, once one has loaded. */
  img: HTMLImageElement | undefined;
  scale: 0 | 1 | 2; // 0: not yet sized
  /** The windows the outlines and the hatch were last drawn for, with the scale. */
  overDrawn: string | undefined;
  stage: HTMLElement; pic: HTMLCanvasElement; over: HTMLCanvasElement; words: HTMLElement; tag: HTMLElement;
  ruler: HTMLButtonElement; modes: Record<"off" | Probe["axis"], HTMLButtonElement>;
  /** The free Probe's part: the line's coordinate, and the button that starts the walk. */
  free: HTMLElement; line: HTMLElement; map: HTMLButtonElement;
  /** A step of the walk, alone: which step, what is marked, the one action, the line's coordinate. */
  step: HTMLElement; count: HTMLElement; what: HTMLElement; first: HTMLElement; action: HTMLElement; at: HTMLElement; back: HTMLButtonElement;
  /** What the walk recorded: the words, the text to copy, and the table. */
  done: HTMLElement; said: HTMLElement; text: HTMLElement; copied: HTMLElement; table: HTMLElement;
  /** Use these windows, beside Copy, and the line under it: why it cannot be pressed, the Service's refusal, or that these are in use. */
  use: HTMLButtonElement; useSaid: HTMLElement;
  /** Which table of Key windows is in force on the Module, and, beside "your own", Back to default. */
  windows: HTMLElement; toDefault: HTMLButtonElement;
}
let pixel: PixelView | undefined;

const WINDOW_LINE = "rgba(184, 161, 255, .95)";
/** The Keys a step of the walk is about, and the edges the walk has recorded. */
const WALK_KEYS = "#ffd60a", WALK_EDGE = "#35e08a";

/** The Key module whose title is selected and which the Service lists: the one the Pixel view shows. */
function pixelModule(): ModuleName | undefined {
  const sel = selection(selected);
  return sel && sel.kind === "key" && sel.index === undefined && mirror.modules?.[sel.module]?.kind === "key" ? sel.module : undefined;
}

function buildPixelView(module: ModuleName): PixelView {
  const pic = el("canvas", { class: "pic" }), over = el("canvas", { class: "over" });
  const stage = el("div", { class: "pix-stage" }, pic, over);
  const words = el("span", { class: "pix-words" });
  const tag = el("span");
  const ruler = el("button", { textContent: "Ruler", title: "Show the ruler picture over everything on this Screen: a tick every pixel and a number every 10, across and down every Key. Press again to take it away. It changes nothing of the look." });
  ruler.setAttribute("aria-pressed", "false");
  ruler.addEventListener("click", () => askProbe(module, probeNow(module)?.show === "ruler" ? null : { show: "ruler" }));
  /** The line of that axis where it was last seen on this Module. */
  const lineAt = (axis: Probe["axis"]): ProbePicture => pictureOf({ axis, at: (probeLines.get(module) ?? probeStart(tableOf(module)))[axis] });
  const mode = (text: string, title: string, act: () => void) => {
    const b = el("button", { textContent: text, title });
    b.addEventListener("click", act);
    return b;
  };
  const modes = {
    off: mode("Off", "End the probe: the Screen shows what lay beneath again", () => askProbe(module, null)),
    column: mode("Column", "One white column on a black canvas, over everything on the Screen; the left and right arrow keys move it", () => askProbe(module, lineAt("column"))),
    row: mode("Row", "One white row on a black canvas, over everything on the Screen; the up and down arrow keys move it", () => askProbe(module, lineAt("row"))),
  };
  const group = el("span", { class: "mode", role: "group" }, modes.off, modes.column, modes.row);
  group.setAttribute("aria-label", "Probe");
  const line = el("div", { class: "pix-line" });
  /** A button of the walk: it gives the focus back, so Enter and the arrows stay the walk's and Space presses nothing. */
  const walkButton = (textContent: string, title: string, act: () => void) => {
    const b = el("button", { textContent, title });
    b.addEventListener("click", () => { b.blur(); act(); });
    return b;
  };
  const map = walkButton("Map the windows", "A walk of 16 steps: the left and right edge of each column of Keys, then the top and bottom edge of each row. Each step says the one thing to do.", () => walkStart(module));
  map.classList.add("pix-map");
  const count = el("div", { class: "pix-count" }), what = el("div", { class: "pix-what" }), first = el("p", { class: "pix-action" }), action = el("p", { class: "pix-action" }), coord = el("div", { class: "pix-at" });
  const back = walkButton("Back", "To the step before, to do it again", () => { if (walking) walkGo(module, walking.step - 1); });
  const skip = walkButton("Skip", "To the next step, with nothing recorded for this one", () => { if (walking) walkGo(module, walking.step + 1); });
  const stop = walkButton("Stop", "End the walk here: what is recorded so far stays", walkEnd);
  const step = el("div", { class: "pix-step" }, count, what, first, action, coord, el("div", { class: "row" }, back, skip, stop));
  step.setAttribute("aria-live", "polite");
  const said = el("p", { class: "pix-said" });
  const table = el("table", { class: "pix-table" });
  const text = el("pre", { class: "pix-marks" });
  const copied = el("span", { class: "hint" });
  const copy = el("button", { textContent: "Copy" });
  copy.addEventListener("click", () => {
    const said = (t: string) => { copied.textContent = t; };
    // where the browser gives a page no clipboard, the text is selected, ready for Ctrl+C
    const select = () => { getSelection()?.selectAllChildren(text); said("Selected: press Ctrl+C to copy it"); };
    if (!navigator.clipboard) { select(); return; }
    navigator.clipboard.writeText(text.textContent ?? "").then(() => said("Copied"), select);
  });
  // The walk's result becomes the Module's own table of Key windows: one write, which the Service checks by the same rules.
  const use = walkButton(USE_WINDOWS, "Set what the walk recorded as this Key module's own Key windows. The Service keeps them for this Module; its Screen, its Keys and every Applet on them follow at once. It is no part of the look: no undo step. Back to default puts the built-in windows back.", () => {
    const r = walkWindows(walkOf(module));
    if ("table" in r) sendWindows(module, r.table);
  });
  use.classList.add("pix-use");
  const useSaid = el("p", { class: "hint pix-usesaid" });
  useSaid.setAttribute("aria-live", "polite");
  const windowsLine = el("span");
  const toDefault = walkButton(BACK_TO_DEFAULT, "Put the built-in Key windows back on this Key module. What the walk recorded stays, and can be used again.", () => sendWindows(module, null));
  const windowsRow = el("div", { class: "row pix-windows" }, windowsLine, toDefault);
  const free = el("div", {},
    line, el("div", { class: "row" }, map),
    el("p", { class: "hint", textContent: "Column or Row shows one white line; the arrow keys move it one pixel, ten with Shift. The line and the ruler lie over everything on the Screen and change nothing of the look: no undo step, nothing saved. They end when turned off, when something else is selected, or when this page closes." }));
  const done = el("div", { class: "pix-done" }, said, text, el("div", { class: "row" }, copy, use, copied), useSaid);
  const probe = el("div", { class: "pix-probe" }, windowsRow, done, table, free);
  const head = el("div", { class: "pix-head" }, el("h2", {}, "Pixel view ", tag), ruler, el("span", { class: "pix-label", textContent: "Probe" }), group, words);
  $("pixelview").replaceChildren(head, el("div", { class: "pix-body" }, step, stage, probe)); // a step lies alone across the top, over the picture
  const view: PixelView = {
    module, img: undefined, scale: 0, overDrawn: undefined, stage, pic, over, words, tag, ruler, modes, free, line, map, step, count, what, first, action, at: coord, back, done, said, text, copied, table, use, useSaid, windows: windowsLine, toDefault,
    picture: screenPicture(module, (img) => { view.img = img; paintPixels(view); }),
  };
  const at = (ev: PointerEvent) => {
    const box = pic.getBoundingClientRect(), [w, h] = SIZES.panel;
    const x = Math.floor(((ev.clientX - box.left) / box.width) * w), y = Math.floor(((ev.clientY - box.top) / box.height) * h);
    words.textContent = x >= 0 && x < w && y >= 0 && y < h ? pixelWords(x, y, tableOf(module)) : "";
  };
  stage.addEventListener("pointermove", at);
  stage.addEventListener("pointerdown", at);
  stage.addEventListener("pointerleave", () => { words.textContent = ""; });
  return view;
}

/** The Key Screen's picture at the view's scale, every pixel a square of it: no smoothing. */
function paintPixels(v: PixelView): void {
  if (!v.img || v.scale === 0) return;
  const c = v.pic.getContext("2d")!;
  c.imageSmoothingEnabled = false;
  c.drawImage(v.img, 0, 0, v.pic.width, v.pic.height);
}

/**
 * What lies over the picture: each Key window outlined, on the pixels just outside it, and the void hatched, thinly, so what
 * is written there still shows (the ruler picture runs through the void), and fainter while the Module's void is shown. It is one pixel larger than the picture all
 * round, for the outlines of the windows at the Screen's edges. Over those, of the walk: each edge it has recorded as a thin
 * line across the canvas, and the Keys its step is about outlined brightly.
 */
function paintOver(v: PixelView, windows: Rect[], edges: Probe[], keys: number[], look: VoidLook): void {
  const s = v.scale, [w, h] = SIZES.panel;
  const c = v.over.getContext("2d")!;
  c.clearRect(0, 0, v.over.width, v.over.height);
  c.save();
  c.beginPath();
  c.rect(1, 1, w * s, h * s);
  for (const r of windows) c.rect(1 + r.x * s, 1 + r.y * s, r.width * s, r.height * s);
  c.clip("evenodd"); // the canvas but for the windows: the void
  c.strokeStyle = voidHatch(look);
  c.lineWidth = 1;
  c.beginPath();
  for (let d = -h * s; d < w * s; d += 6) { c.moveTo(1 + d, 1 + h * s); c.lineTo(1 + d + h * s, 1); }
  c.stroke();
  c.restore();
  c.strokeStyle = WINDOW_LINE;
  c.lineWidth = 1;
  for (const r of windows) c.strokeRect(0.5 + r.x * s, 0.5 + r.y * s, r.width * s + 1, r.height * s + 1);
  c.fillStyle = WALK_EDGE;
  for (const l of edges) { // one page pixel wide, at the middle of its canvas pixel
    const at = 1 + l.at * s + Math.floor((s - 1) / 2);
    if (l.axis === "column") c.fillRect(at, 1, 1, h * s);
    else c.fillRect(1, at, w * s, 1);
  }
  c.strokeStyle = WALK_KEYS;
  c.lineWidth = 3;
  for (const k of keys) { const r = windows[k]; c.strokeRect(r.x * s - 0.5, r.y * s - 0.5, r.width * s + 3, r.height * s + 3); }
}

/**
 * The Pixel view, under the desk while a Key module's title is selected: what its Key Screen shows (`/shown/<module>`, as the
 * tile follows it), the right way up at a whole-number scale (pixelScale of the room it has), with the pointer's canvas
 * pixel and its Key, or "void", beside it. It writes nothing of the look: the Ruler button and the Probe set a probe, which
 * the Service shows over everything on that Screen and which is no part of any state. What is shown of the probe here is what
 * the Service last echoed, whoever wrote it.
 */
function drawPixelView(): void {
  const module = pixelModule(), box = $("pixelview");
  if (walking && walking.module !== module) { walkEnded(walking.module); walking = undefined; } // the walk ends with its Pixel view
  if (probing && probing.module !== module) leaveProbe(); // the selection moved on, or its Module was forgotten
  box.hidden = module === undefined;
  document.querySelector(".layout")!.classList.toggle("pixels", module !== undefined);
  if (module === undefined) { pixel = undefined; return; }
  const e = mirror.modules![module] as KeyEntry;
  if (pixel?.module !== module) pixel = buildPixelView(module);
  const v = pixel, [w, h] = SIZES.panel;
  const scale = pixelScale(box.clientWidth - 30); // the room inside its padding
  const windows = range(15).map((i) => keyPixels(e, i).window);
  if (scale !== v.scale) {
    v.scale = scale;
    v.pic.width = w * scale; v.pic.height = h * scale;
    v.over.width = w * scale + 2; v.over.height = h * scale + 2;
    v.stage.style.width = `${w * scale}px`; v.stage.style.height = `${h * scale}px`;
    v.overDrawn = undefined;
    paintPixels(v);
  }
  const result = walkOf(module), step = stepOn();
  const { table: inForce, custom } = windowsOf(e);
  const edges = walkLines(result), stepKeys = step ? step.keys : [];
  const look = voidOf(e);
  const over = JSON.stringify([scale, windows, edges, stepKeys, look]);
  if (over !== v.overDrawn) { v.overDrawn = over; paintOver(v, windows, edges, stepKeys, look); }
  v.stage.dataset.void = look;
  const r = mirror.shown[module];
  if (typeof r === "number" && r > 0) v.picture.told(r);

  // Everything said of the probe is the Service's echo of it: the coordinate shown is the line shown.
  const up = linked(), shown = probeOf(e), on = lineOf(shown);
  v.tag.replaceChildren(...(named(mirror.modules!) ? [nameTag(module)] : []));
  v.ruler.disabled = !up || step !== undefined; // during the walk the Screen is the walk's
  v.ruler.setAttribute("aria-pressed", String(shown?.show === "ruler"));
  v.modes.off.setAttribute("aria-pressed", String(!shown));
  v.modes.column.setAttribute("aria-pressed", String(on?.axis === "column"));
  v.modes.row.setAttribute("aria-pressed", String(on?.axis === "row"));
  v.modes.off.disabled = v.modes.column.disabled = v.modes.row.disabled = !up || step !== undefined;
  v.step.hidden = !step;
  v.free.hidden = step !== undefined;
  v.map.disabled = !up;
  if (step) {
    // A step, alone: which it is, what is marked, the one action, and the line as the Service shows it.
    const at = on && on.axis === step.axis ? on.at : undefined;
    v.count.textContent = `Step ${walking!.step + 1} of ${WALK.length}`;
    v.what.textContent = step.what;
    v.first.textContent = step.first; // up front: what to do when the line can be seen already
    v.first.hidden = step.first === "";
    v.action.textContent = step.action;
    v.at.textContent = `${step.axis} ${at ?? "…"}`;
    v.back.disabled = walking!.step === 0;
  } else {
    v.line.hidden = !on;
    if (on) v.line.replaceChildren(el("b", { textContent: `${on.axis} ${on.at}` }), el("span", { textContent: probeWords(on, inForce).split(" · ")[1] }));
  }
  // What the walk recorded: while it is on, the table only; after it, the words, the text to copy, and the table.
  const any = walkAny(result), ended = walks.ended(walkedOn(module));
  v.done.hidden = step !== undefined || !(any || ended);
  v.table.hidden = !(any || step || ended);
  v.said.textContent = `${ended ? "Done" : "Mapped earlier"}. ${USE_WINDOWS} sets them on this Key module; Copy takes them as text.`;
  // Which table is in force, as the Service says; Back to default only beside the Module's own, and not while a step is on.
  v.windows.textContent = windowsWords(custom);
  v.toDefault.hidden = !custom;
  v.toDefault.disabled = !up || step !== undefined;
  // Use these windows: enabled when all 16 edges are recorded and they make a table by the Service's rules; else the line says why.
  const mapped = walkWindows(result);
  v.use.disabled = !up || !("table" in mapped);
  const refusal = windowsRefused?.module === module ? windowsRefused.text : undefined;
  v.useSaid.textContent = refusal !== undefined ? `The Service refused: ${refusal}`
    : "why" in mapped ? mapped.why
    : sameWindows(mapped.table, inForce) ? (custom ? "These are the windows in use on this Key module." : "These are the default windows, which are in use.")
    : "";
  v.useSaid.hidden = v.useSaid.textContent === "";
  v.useSaid.classList.toggle("refused", refusal !== undefined);
  const text = walkText(result);
  if (v.text.textContent !== text) {
    v.text.textContent = text;
    v.copied.textContent = "";
    v.table.replaceChildren(...walkTable(result).map((r) => el("tr", {}, el("th", { textContent: r.name }), el("td", { textContent: walkSpan(r.from, r.to) }))));
  }
}
window.addEventListener("resize", schedule);

// ---------- a Module's name: swapped with another Module's, or forgotten (the inspector's last part) ----------

/** `module` writes sent and not yet answered, by `id`, with the Module each named. */
const renaming = new Map<string, ModuleName>();
/** The Service's newest refusal of a `module` write, for the inspector to show beside the button that asked: the header's notice may be far up the page. */
let nameRefused: { module: ModuleName; text: string } | undefined;
/** The Module whose Forget was pressed: the inspector asks in the page first, since no undo brings back what a forgotten name held. */
let confirmingForget: ModuleName | undefined;

function sendRename(module: ModuleName, what: { swap: ModuleName } | { forget: true }): void {
  const id = nextId();
  nameRefused = undefined;
  confirmingForget = undefined;
  try {
    send({ type: "module", module, ...what, id });
    renaming.set(id, module);
  } catch (e) {
    if (!(e instanceof NotSent)) throw e;
  }
}

/**
 * The inspector's part about the selected Module's name, shown only once Module names are (a person with one Module of each
 * kind never meets it): where the Module is, a swap of its name with another Module of its kind, and, while it is out and no
 * Placement lists one of its Places, forgetting it. It is built again only when what it says changes.
 */
function namePart(module: ModuleName): HTMLElement {
  const box = el("div", { class: "namepart" });
  let drawn: string | undefined;
  refreshers.push((m) => {
    const e = m[module];
    const show = e !== undefined && named(m), up = linked();
    const others = show ? swaps(m, module) : [];
    const why = show && !e.present ? whyNotForgotten(mirror, module) : undefined;
    const refusal = nameRefused?.module === module ? nameRefused.text : undefined;
    const asking = confirmingForget === module;
    const key = JSON.stringify([show, e?.present, e && seatLine(m, module), others.map((n) => [n, m[n].present, m[n].hub]), why, refusal, asking, up]);
    if (key === drawn) return;
    drawn = key;
    box.hidden = !show;
    if (!show) { box.replaceChildren(); return; }
    const parts: Node[] = [el("h3", { textContent: "Module name" }), el("p", { class: "hint", textContent: `${module} · ${seatLine(m, module)}` })];
    if (others.length > 0) {
      const select = el("select", {}, ...others.map((n) => el("option", { value: n, textContent: `${n}${m[n].hub === null ? "" : ` · ${sectionTitle(m[n].hub)}`}${m[n].present ? "" : " · not plugged in"}` })));
      select.setAttribute("aria-label", `The Module ${module} swaps names with`);
      const swap = el("button", { textContent: "Swap names", disabled: !up });
      swap.addEventListener("click", () => sendRename(module, { swap: select.value }));
      parts.push(el("label", { textContent: "Swap its name with" }), select, el("div", { class: "row actions" }, swap),
        el("p", { class: "hint", textContent: "The two Modules change names. What is kept under a name stays with the name: its look, and the Placements on its Places." }));
    }
    if (!e.present) {
      const forget = el("button", { textContent: "Forget", disabled: !up || why !== undefined });
      forget.addEventListener("click", () => { confirmingForget = module; schedule(); });
      const yes = el("button", { textContent: "Forget", disabled: !up });
      yes.addEventListener("click", () => sendRename(module, { forget: true }));
      const no = el("button", { textContent: "Keep" });
      no.addEventListener("click", () => { confirmingForget = undefined; schedule(); });
      const confirm = el("div", { class: "confirm" }, el("p", { textContent: `Forget ${module}? The look kept under its name goes with it, and undo cannot bring it back.` }), el("div", { class: "row" }, yes, no));
      parts.push(el("p", { class: "hint", textContent: why ?? "It is not plugged in. Forgetting it drops its name and the look kept under it." }),
        asking && why === undefined ? confirm : el("div", { class: "row actions" }, forget));
    }
    if (refusal !== undefined) parts.push(el("p", { class: "error", textContent: refusal }));
    box.replaceChildren(...parts);
  });
  return box;
}

// ---------- arranging: what waits on an answer ----------

let picking: Picking | undefined; // a new Placement being made: its Applet and the Places picked
let pinNew = false; // the pick bar's Pinned box
/** The `id` of the `place` sent for the pick, until its echo (the pick ends and its Placement opens) or its error (the pick stays). */
let placing: string | undefined;
let inspecting: string | undefined; // the Placement open in the Placement inspector
let opened = 0; // counts each Placement opened anew; one followed to a new id by a pin or unpin keeps its count, and so its form
let confirmingRemove = false; // the inspector asks in the page before a Pinned Placement is removed
/**
 * The open Placement, just removed by a write that is not this page's: kept until its batch of `placement` echoes ends, since
 * the rest of the batch may be the same Placement moved by another Client's pin or unpin (see movedByPin).
 */
let vanished: PlacementInfo | undefined;
/** Pin and unpin writes not yet answered, by `id`, with the Placement each named: the inspector follows it to its new `placement`. */
const following = new Map<string, string>();
/** Uploads not yet answered, by `id`, with the Placement and the setting the file is for. */
const uploads = new Map<string, { placement: string; key: string }>();
/** Settings writes not yet answered, by Placement: the next is built on what they sent (see nextSettings). */
let unanswered: Unanswered = {};
let writes = 0;
const nextId = () => `b${++writes}`;

/** A hello is a new connection: nothing sent over the old one is answered. */
function forgetWrites(): void {
  placing = undefined;
  vanished = undefined;
  following.clear();
  uploads.clear();
  unanswered = {};
  renaming.clear();
  nameRefused = undefined;
  confirmingForget = undefined;
  nudgeSent = undefined;
}

function openPlacement(id: string): void {
  if (id !== inspecting) { confirmingRemove = false; opened++; }
  inspecting = id;
}

function closePlacement(): void {
  inspecting = undefined;
  vanished = undefined;
  confirmingRemove = false;
}

/** A Placement moved to a new id by a pin or unpin, this page's or another Client's: the open inspector follows it with its form as it is, and uploads waiting for it go to it. */
function moved(from: string, to: string): void {
  if (inspecting === from) { inspecting = to; confirmingRemove = false; }
  for (const up of uploads.values()) if (up.placement === from) up.placement = to;
}

/** A message other than `placement` ends a batch of `placement` echoes: an open Placement that went in it and did not come back moved is gone. */
function batchEnded(): void {
  if (vanished && inspecting === vanished.placement) closePlacement();
  vanished = undefined;
}

/** A write that does not send again later; while the link is down it is only logged. */
const write = (msg: PlaceWrite | PlacementWrite) => once(() => send(msg));

/** Sends `p`'s settings with `key` set (or left out): all of them, built on what this page sent for it and has not had answered. */
function sendSetting(p: PlacementInfo, key: string, value: SettingValue | undefined): void {
  const settings = nextSettings(unanswered, p, key, value);
  const id = nextId();
  try {
    send({ type: "placement", placement: p.placement, settings, id });
    unanswered = settingsSent(unanswered, p.placement, id, settings);
  } catch (e) {
    if (!(e instanceof NotSent)) throw e;
  }
}

/**
 * A `placement` echo (`gone`: for a removal, the Placement it took away). The writer's `id` is on its own copies: the pick's
 * `place` ends the pick and opens what it placed; a settings write is answered; a pin or unpin (answered `removed` for the old
 * `placement`, then the Placement under its new one) moves the inspector to the new one. A removal of the open Placement with
 * no `id` (another Client's write, an undo, or this page's Remove, which carries none) is held to the end of its batch, in case
 * the batch is another Client's pin or unpin (see movedByPin); one carrying any other `id` of this page's closes it at once.
 */
function answered(msg: PlacementEcho, gone: PlacementInfo | undefined): void {
  if (msg.id !== undefined) unanswered = settingsAnswered(unanswered, msg.id, false);
  const from = msg.id === undefined ? undefined : following.get(msg.id);
  if ("removed" in msg) {
    if (msg.placement !== inspecting || from === msg.placement) return; // this page's pin or unpin: the new id follows
    if (msg.id === undefined && gone) vanished = gone;
    else closePlacement();
    return;
  }
  if (vanished && movedByPin(vanished, msg)) {
    moved(vanished.placement, msg.placement);
    vanished = undefined;
  }
  if (msg.id === undefined) return;
  if (msg.id === placing) {
    endPick();
    selected = msg.places[0];
    openPlacement(msg.placement);
    buildInspector();
  }
  if (from !== undefined) {
    following.delete(msg.id);
    moved(from, msg.placement);
  }
}

/** The Service refused the write with this `id`; its sentence is already in the notice, and for a `module` write the inspector shows it too. */
function refused(id: string, message: string): void {
  const module = renaming.get(id);
  if (module !== undefined) { renaming.delete(id); nameRefused = { module, text: message }; }
  const windowsOn = windowsSent.get(id);
  if (windowsOn !== undefined) { windowsSent.delete(id); windowsRefused = { module: windowsOn, text: message }; }
  if (id === placing) placing = undefined;
  if (id === nudgeSent?.id) nudgeSent = undefined;
  following.delete(id);
  uploads.delete(id);
  unanswered = settingsAnswered(unanswered, id, true);
}

/** An upload is kept: its setting is sent with the Placement's other settings (see sendSetting); a Placement gone meanwhile is said. */
function fileKept(msg: FileMessage): void {
  const up = msg.id === undefined ? undefined : uploads.get(msg.id);
  if (!up) return;
  uploads.delete(msg.id!);
  const p = mirror.placements.find((x) => x.placement === up.placement);
  if (p) sendSetting(p, up.key, { file: msg.file });
  else notice(`the file is kept, but its Placement ${up.placement} is gone, so ${up.key} was not set`);
}

// ---------- the Applets panel and a pick ----------

let listed: AppletInfo[] | undefined; // the list the panel was built from
const appletButtons = new Map<string, HTMLButtonElement>();

function startPick(applet: string): void {
  const info = mirror.applets.find((a) => a.applet === applet);
  if (!info || !linked() || picking?.applet.applet === applet) return;
  setMode("setup"); // a pick is made with clicks on the desk
  picking = { applet: info, picked: [] };
  placing = undefined;
  schedule();
}

/** Ends the pick; the next starts with its Pinned box clear. */
function endPick(): void {
  picking = undefined;
  placing = undefined;
  pinNew = false;
  if (bar) bar.pinned.checked = false;
  schedule();
}

function placePick(): void {
  if (!picking || placing !== undefined || problem(picking, mirror, pinNew) !== undefined || !linked()) return;
  const id = nextId();
  write({ type: "place", applet: picking.applet.applet, places: picking.picked, ...(pinNew ? { pinned: true } : {}), id });
  placing = id;
}

document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape") return;
  if (picking) endPick();
  else if (confirmingRemove) { confirmingRemove = false; schedule(); }
});

/**
 * The list is built when the Service lists anew: the built-ins and the person's own, then the examples under their own heading.
 * A pick follows its Applet as listed now, and ends when it is no longer listed.
 */
function drawApplets(): void {
  if (mirror.applets !== listed) {
    listed = mirror.applets;
    appletButtons.clear();
    const button = (a: AppletInfo) => {
      const b = el("button", { class: "applet", title: a.description }, el("span", { class: "name", textContent: a.name }), el("span", { class: "desc", textContent: a.description }));
      b.addEventListener("click", () => startPick(a.applet));
      appletButtons.set(a.applet, b);
      return b;
    };
    $("appletlist").replaceChildren(...(listed.length === 0
      ? [el("p", { class: "hint", textContent: "No Applets are listed yet." })]
      : appletSections(listed).flatMap((part) => [
        ...(part.heading ? [el("h3", { class: "group", textContent: part.heading.title }), el("p", { class: "hint group", textContent: part.heading.hint })] : []),
        ...part.applets.map(button),
      ])));
  }
  if (picking) {
    const now = mirror.applets.find((a) => a.applet === picking!.applet.applet);
    if (!now) endPick();
    else if (now !== picking.applet) picking = { applet: now, picked: picking.picked };
  }
  const up = linked();
  for (const [applet, b] of appletButtons) {
    b.classList.toggle("chosen", picking?.applet.applet === applet);
    b.disabled = !up;
  }
  drawPickBar();
}

let bar: { what: HTMLElement; why: HTMLElement; place: HTMLButtonElement; pinned: HTMLInputElement; hint: HTMLElement } | undefined;
const PICK_HINT = "Click the outlined Places. A dimmed one is held, or is not a kind this Applet takes: a new Placement, Pinned or not, goes only where nothing holds a Place. Esc cancels.";
/** Said as well once there are two Modules of a kind: what else dims a Place. */
const PICK_HINT_MANY = " Its Keys all go on one Key module, and it takes one Dial and one Base at most.";
/** Said as well while the Applet takes LEDs: an LED is a Place of its own, and what a Pin on its Light means for the pick. */
const PICK_HINT_LEDS = " An LED is had by itself, also where a Placement holds its Light; where that one is Pinned, only by a Pinned Placement: tick Pinned first.";
/** And while a Module with Lighting that is plugged in lights whole Lights. */
const PICK_HINT_WHOLE = " On a Module that lights whole Lights, an LED's Light shows one steady colour.";

function buildPickBar(): NonNullable<typeof bar> {
  const what = el("div", { class: "what" });
  const why = el("p", { class: "why" });
  const place = el("button", { textContent: "Place" });
  place.addEventListener("click", placePick);
  const pinned = el("input", { type: "checkbox" });
  pinned.addEventListener("change", () => { pinNew = pinned.checked; schedule(); }); // the LEDs of a Pinned Light can be had, or no longer
  const cancel = el("button", { textContent: "Cancel" });
  cancel.addEventListener("click", endPick);
  const pin = el("label", { class: "check", title: "A Pinned Placement stays through every Preset load, undo and redo." }, pinned, "Pinned");
  const hint = el("p", { class: "hint" });
  $("pickbar").replaceChildren(what, why, pin, el("div", { class: "row" }, place, cancel), hint);
  return { what, why, place, pinned, hint };
}

/** The pick bar: the Applet and its Places, then why they do not fit yet, or the Place button. */
function drawPickBar(): void {
  $("pickbar").hidden = !picking;
  if (!picking) return;
  bar ??= buildPickBar();
  const why = problem(picking, mirror, pinNew);
  bar.what.textContent = `${picking.applet.name} on ${picking.picked.join(", ") || "no Place yet"}`;
  bar.why.textContent = why ?? "";
  bar.why.hidden = why === undefined;
  bar.place.hidden = why !== undefined;
  bar.place.disabled = placing !== undefined || !linked();
  bar.place.textContent = placing === undefined ? "Place" : "Placing…";
  bar.pinned.checked = pinNew;
  const leds = picking.applet.places.leds !== undefined;
  bar.hint.textContent = PICK_HINT + (mirror.modules && named(mirror.modules) ? PICK_HINT_MANY : "") + (leds ? PICK_HINT_LEDS : "") + (leds && anyWholeLights(mirror) ? PICK_HINT_WHOLE : "");
}

// ---------- the Placement inspector: built when another Placement opens, refreshed from the Mirror ----------

let placementRefreshers: ((p: PlacementInfo) => void)[] = [];
let placementBuilt: string | undefined; // what the inspector was built for: the Placement as opened, and its Applet as listed

const hint = (text: string) => el("p", { class: "hint", textContent: text });
const heading = (text: string) => el("h3", { textContent: text });
/** The open Placement as the Mirror has it now. Every control of the inspector acts on this, so one followed to a new id keeps working. */
const openNow = () => mirror.placements.find((x) => x.placement === inspecting);

/**
 * Shown while a Placement is open; hidden, but kept, between the `removed` of a pin or unpin and the Placement under its new
 * `placement`. Built anew only when another Placement opens or its Applet is listed anew: one followed to its new id keeps its
 * form, an edit under way included.
 */
function drawPlacement(): void {
  const box = $("placement");
  const p = openNow();
  box.hidden = !p;
  if (!p) return;
  const info = mirror.applets.find((a) => a.applet === p.applet);
  const built = `${opened} ${JSON.stringify(info ?? null)}`;
  if (built !== placementBuilt) {
    placementBuilt = built;
    buildPlacement(p, info);
  }
  for (const r of placementRefreshers) r(p);
}

function buildPlacement(p0: PlacementInfo, info: AppletInfo | undefined): void {
  placementRefreshers = [];
  const name = appletName(mirror, p0.applet);

  const sub = el("p", { class: "sub" });
  const error = el("p", { class: "error" });
  const pinMark = el("span", { class: "pin" });
  placementRefreshers.push((p) => {
    pinMark.hidden = !p.pinned;
    sub.textContent = `${p.state}${p.pinned ? ", pinned" : ""} · ${p.placement} · ${p.places.join(", ")}`;
    error.textContent = p.error ?? "";
    error.hidden = p.error === null;
  });
  const parts: Node[] = [el("h1", {}, pinMark, name), sub, error];
  if (info?.description) parts.push(hint(info.description));

  parts.push(heading("Settings"));
  if (!info) parts.push(hint("Its Applet is not listed now, so its settings cannot be shown."));
  else {
    const fields = formFields(info, p0.settings);
    if (fields.length === 0) parts.push(hint("It has no settings."));
    for (const f of fields) parts.push(...settingInputs(f.key, f.spec));
  }

  // the other Placements on its Places: the blocked ones under a Pin, or the Pin in a blocked one's way
  const others = el("div", { class: "others" });
  let othersDrawn: string | undefined;
  placementRefreshers.push((p) => {
    const list = sharing(mirror, p);
    const drawn = JSON.stringify([p.pinned, list.map((x) => [x.placement, x.state, x.error, x.pinned])]);
    if (drawn === othersDrawn) return;
    othersDrawn = drawn;
    others.replaceChildren(...(list.length === 0 ? [] : [
      heading("Also on its Places"),
      ...(p.pinned ? [hint("Blocked under it: kept, not running. Remove them before it can be unpinned.")] : []),
      ...list.map(otherRow),
    ]));
  });
  parts.push(others);

  const pin = el("button");
  pin.addEventListener("click", () => {
    const p = openNow();
    if (!p) return;
    const w = nextId();
    following.set(w, p.placement);
    write({ type: "placement", placement: p.placement, pinned: !p.pinned, id: w });
  });
  const restart = el("button", { textContent: "Restart" });
  restart.addEventListener("click", () => { const p = openNow(); if (p) write({ type: "placement", placement: p.placement, restart: true }); });
  const remove = el("button", { textContent: "Remove" });
  remove.addEventListener("click", () => {
    const p = openNow();
    if (p?.pinned) { confirmingRemove = true; schedule(); } // a Pinned one is asked about first: its removal is no undo step
    else if (p) write({ type: "placement", placement: p.placement, remove: true });
  });
  const pinWhy = hint("");
  const yes = el("button", { textContent: "Remove" });
  yes.addEventListener("click", () => {
    confirmingRemove = false;
    const p = openNow();
    if (p) write({ type: "placement", placement: p.placement, remove: true });
  });
  const no = el("button", { textContent: "Keep" });
  no.addEventListener("click", () => { confirmingRemove = false; schedule(); });
  const confirm = el("div", { class: "confirm" }, el("p", { textContent: `Remove the Pinned ${name}? Undo cannot bring it back.` }), el("div", { class: "row" }, yes, no));
  placementRefreshers.push((p) => {
    pin.textContent = p.pinned ? "Unpin" : "Pin";
    pin.title = p.pinned
      ? "Unpinning puts it back with the rest, under a new id: Preset loads, undo and redo change it again."
      : "Pinning keeps it through every Preset load, undo and redo, under a new id.";
    const up = linked();
    const inWay = sharing(mirror, p);
    const why = !p.pinned && p.state === "blocked"
      ? "It cannot be pinned while a Pin holds one of its Places."
      : p.pinned && inWay.length > 0
        ? `It cannot be unpinned while ${inWay.map((x) => `${appletName(mirror, x.applet)} (${x.placement})`).join(", ")} ${inWay.length === 1 ? "lists" : "list"} one of its Places.`
        : "";
    pin.disabled = !up || why !== "";
    pinWhy.textContent = why;
    pinWhy.hidden = why === "";
    restart.disabled = remove.disabled = yes.disabled = !up;
    confirm.hidden = !confirmingRemove;
    remove.hidden = confirmingRemove;
  });
  parts.push(el("div", { class: "row actions" }, pin, restart, remove), pinWhy, confirm);

  $("placement").replaceChildren(...parts);
}

/** One other Placement on the open one's Places: its name and state, with its id and error as the title; Open, and Remove for one that is not Pinned. */
function otherRow(x: PlacementInfo): HTMLElement {
  const title = `${x.placement}${x.error === null ? "" : `: ${x.error}`}`;
  const who = el("span", { class: "who", title }, el("span", { class: "pin", hidden: !x.pinned }), appletName(mirror, x.applet), el("span", { class: "word", textContent: ` ${x.state}` }));
  const open = el("button", { textContent: "Open" });
  open.addEventListener("click", () => { openPlacement(x.placement); schedule(); });
  const row = el("div", { class: "other" }, who, open);
  if (!x.pinned) {
    const remove = el("button", { textContent: "Remove" });
    remove.addEventListener("click", () => write({ type: "placement", placement: x.placement, remove: true }));
    row.append(remove);
  }
  return row;
}

/**
 * The inputs of one setting of the open Placement. Each sends the Placement's settings, all of them, on `change`, or for a
 * colour when the picker's edit ends (never on every `input`), with this one set, or left out so the Applet's default is used
 * (see sendSetting). Unset, an input shows that default.
 */
function settingInputs(key: string, spec: SettingSpec): Node[] {
  const valueOf = (p: PlacementInfo): SettingValue | undefined => (Object.hasOwn(p.settings, key) ? p.settings[key] : undefined);
  const set = (value: SettingValue | undefined) => {
    const p = openNow();
    if (p) sendSetting(p, key, value);
  };
  const label = el("label", { textContent: spec.label });
  switch (spec.type) {
    case "text":
    case "number": {
      const input = el("input", { type: spec.type });
      if (spec.type === "number") {
        input.step = spec.step === undefined ? "any" : String(spec.step);
        if (spec.min !== undefined) input.min = String(spec.min);
        if (spec.max !== undefined) input.max = String(spec.max);
      }
      trackEdit(input);
      input.addEventListener("change", () => set(input.value === "" ? undefined : spec.type === "number" ? Number(input.value) : input.value));
      placementRefreshers.push((p) => setValue(input, String(valueOf(p) ?? spec.default ?? "")));
      return [label, input];
    }
    case "colour": {
      // the Bench's picker, but one write per edit, when it ends (a drag let go, a run of arrow keys gone quiet, a swatch):
      // never live, since each settings write restarts the Placement. An edit that ends after this form was built anew for
      // another Placement is dropped.
      const picker: Picker = colourPicker(settingEdits((colour) => { if (picker.node.isConnected) set(colour); }, { ended: () => { picker.ended(); schedule(); } }));
      const clear = el("button", { textContent: "Clear", title: spec.default === undefined ? "Leave it unset" : `Back to the default, ${spec.default}` });
      clear.addEventListener("click", () => set(undefined));
      const unset = el("span", { class: "hint", textContent: "not set" });
      placementRefreshers.push((p) => {
        const v = valueOf(p);
        picker.show(String(v ?? spec.default ?? "#000000"));
        clear.hidden = v === undefined;
        unset.hidden = v !== undefined || spec.default !== undefined;
      });
      return [label, picker.node, el("div", { class: "row" }, clear, unset)];
    }
    case "toggle": {
      const box = el("input", { type: "checkbox" });
      box.addEventListener("change", () => set(box.checked));
      placementRefreshers.push((p) => { box.checked = Boolean(valueOf(p) ?? spec.default ?? false); });
      return [el("label", { class: "check" }, box, spec.label)];
    }
    case "choice": {
      const unset = spec.default === undefined ? [el("option", { value: "", textContent: "not set" })] : [];
      const select = el("select", {}, ...unset, ...spec.options.map((o) => el("option", { value: o, textContent: o })));
      trackEdit(select);
      select.addEventListener("change", () => set(select.value === "" ? undefined : select.value));
      placementRefreshers.push((p) => setValue(select, String(valueOf(p) ?? spec.default ?? "")));
      return [label, select];
    }
    case "picture": {
      const thumb = el("img", { class: "thumb", alt: spec.label });
      const none = hint("No picture");
      const file = el("input", { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp" });
      file.addEventListener("change", () => {
        const f = file.files?.[0];
        file.value = ""; // the same file can be chosen again
        if (f && inspecting !== undefined) void upload(inspecting, key, f);
      });
      const clear = el("button", { textContent: "Clear" });
      clear.addEventListener("click", () => set(undefined));
      const busy = el("span", { class: "hint", textContent: "uploading…" });
      placementRefreshers.push((p) => {
        const v = valueOf(p);
        const sha = typeof v === "object" ? v.file : undefined;
        if (sha !== undefined && thumb.dataset.file !== sha) { thumb.dataset.file = sha; thumb.src = `/file/${encodeURIComponent(sha)}`; }
        thumb.hidden = sha === undefined;
        none.hidden = sha !== undefined;
        clear.hidden = sha === undefined;
        busy.hidden = ![...uploads.values()].some((u) => u.placement === p.placement && u.key === key);
      });
      return [label, thumb, none, file, el("div", { class: "row" }, clear, busy)];
    }
  }
}

/**
 * Uploads a file for a `picture` setting; its answer sends the setting (see fileKept). One over the Service's limit is not sent.
 * The upload is waited for from before its bytes are read, so a pin or unpin meanwhile points it at the new id (see moved).
 */
async function upload(placement: string, key: string, f: File): Promise<void> {
  if (f.size > MAX_IMAGE_BYTES) { notice(`a file is at most ${MAX_IMAGE_BYTES / 1024 / 1024} MB`); return; }
  const id = nextId();
  uploads.set(id, { placement, key });
  schedule(); // "uploading…"
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await f.arrayBuffer());
  } catch (e) { // the file went, or cannot be read, after it was chosen
    uploads.delete(id);
    schedule(); // "uploading…" goes
    notice(`could not read ${f.name}: ${(e as Error).message}`);
    return;
  }
  if (!uploads.has(id)) return; // a new connection forgot it meanwhile
  try {
    sendFrame({ type: "file", id }, bytes);
  } catch (e) {
    uploads.delete(id);
    if (!(e instanceof NotSent)) throw e;
  }
}

// ---------- the Tour: Stops that arrange Applets for the person and say what to try (see tour.ts) ----------

const LINK_LOST = "the connection to the Service was lost before it answered";
const answers = new Answers();
const tour = new Tour({
  mirror: () => mirror,
  write: (msg: TourWrite): Promise<Answer> => {
    const id = nextId();
    try {
      send({ ...msg, id } as PlaceWrite | PlacementWrite);
    } catch (e) {
      if (!(e instanceof NotSent)) throw e;
      return Promise.resolve({ ok: false, message: "not sent: this page is not connected to the Service" });
    }
    return answers.wait(id);
  },
  changed: () => { keepTour(); schedule(); },
});
/** A Tour carried on after a reload is checked against the first hello: still in force, and on a simulated MasterHub back in Operate. */
let resumed = false;

/** The Tour is kept for this tab only, so a reload carries on where it was; storage that refuses only loses that. */
function keepTour(): void {
  try {
    if (tour.state) sessionStorage.setItem(STORE_KEY, JSON.stringify(tour.state));
    else sessionStorage.removeItem(STORE_KEY);
  } catch { /* the Tour runs on, and a reload forgets it */ }
}

function resumeTour(): void {
  let kept;
  try { kept = parseState(sessionStorage.getItem(STORE_KEY)); } catch { return; }
  if (!kept) return;
  tour.resume(kept);
  resumed = true;
}

/** Starts the Tour; on a simulated MasterHub in Operate, since the Stops ask for the Controls to be worked. */
function startTour(): void {
  if (mirror.simulated) setMode("operate");
  void tour.start();
}

const tourPanel = () => $("tourpanel");
$("tour").addEventListener("click", () => {
  if (tour.running || tour.asking || tour.ended) { tourPanel().scrollIntoView({ block: "nearest" }); return; }
  if (!linked()) return;
  if (picking) endPick();
  if (mirror.placements.length > 0) void tour.begin();
  else startTour();
});

/** What the panel was last built from: it is built again only when that changes, so its scroll and focus stay. */
let tourDrawn: string | undefined;

function drawTour(): void {
  const up = linked();
  const shown = tour.running || tour.asking !== undefined || tour.ended !== undefined;
  const button = $<HTMLButtonElement>("tour");
  button.setAttribute("aria-pressed", String(tour.running));
  button.disabled = !shown && (!up || !mirror.modules);
  document.querySelector(".layout")!.classList.toggle("touring", shown);
  tourPanel().hidden = !shown;
  if (!shown) { tourDrawn = undefined; return; }
  const stop = tour.stop;
  const facts = {
    up, busy: tour.busy, sim: mirror.simulated, listed: mirror.applets, asking: tour.asking?.length, ended: tour.ended, n: tour.state?.stop, problems: tour.problems,
    absent: stop ? absent(stop, mirror) : [], presets: stop?.presets ? [mirror.presets.map((p) => p === null), tour.state!.presets] : undefined,
  };
  const key = JSON.stringify(facts);
  if (key !== tourDrawn) {
    tourDrawn = key;
    tourPanel().replaceChildren(...(tour.asking ? tourAsk(tour.asking) : tour.ended ? tourEnded() : tourStop()));
  }
  sizeTour();
}

/** Beside the desk, a Stop's panel is as tall as the desk or as the window below the panel's top, whichever is less, and at least TOUR_MIN; a question or a summary, or the panel under the desk, takes its own height. */
const TOUR_MIN = 320;
const beside = window.matchMedia("(min-width: 1040px)");
function sizeTour(): void {
  const panel = tourPanel();
  if (panel.hidden || !tour.running || !beside.matches) { panel.style.height = ""; return; }
  const top = panel.getBoundingClientRect().top + window.scrollY;
  const desk = $("desk").getBoundingClientRect().height;
  panel.style.height = `${Math.max(TOUR_MIN, Math.min(desk, window.innerHeight - top - 16))}px`;
}
window.addEventListener("resize", sizeTour);

/** Text with `code` marked by backticks, as nodes: commands, paths and names read as code. */
const rich = (text: string): Node[] => text.split("`").map((part, i) => (i % 2 === 1 ? el("code", { textContent: part }) : document.createTextNode(part)));

const tourButton = (text: string, act: () => void, o: { title?: string; disabled?: boolean; primary?: boolean } = {}) => {
  const b = el("button", { textContent: text, title: o.title ?? "", disabled: o.disabled ?? false, class: o.primary ? "primary" : "" });
  b.addEventListener("click", act);
  return b;
};

/** Names and a list: "Drift", "Drift and Ripple", "Drift, Ripple and Clock". */
const listOf = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const savedName = (s: Saved) => `${appletName(mirror, s.applet)} on ${placesText(s.places)}${s.pinned ? " (Pinned)" : ""}`;

/** Before the Tour starts with Placements in force: what will happen to them, plainly, then Start or Not now. */
function tourAsk(saved: Saved[]): Node[] {
  const n = saved.length;
  return [
    el("h2", { textContent: "Tour" }),
    el("h1", { textContent: "Start the Tour?" }),
    el("p", { textContent: `Each Stop of the Tour places Applets for you, so the ${n === 1 ? "Placement" : `${n} Placements`} in force now ${n === 1 ? "is" : "are"} removed while it runs: ${listOf(saved.map(savedName))}.` }),
    el("p", { textContent: "When you end the Tour they are put back: the same Applets on the same Places, with the same settings, and Pinned again where they were Pinned. Only their ids are new. Your pictures, Lights, Screen brightness and Presets are left as they are." }),
    el("div", { class: "tour-nav" }, tourButton("Start the Tour", startTour, { primary: true, disabled: !linked() }), tourButton("Not now", () => tour.cancel())),
  ];
}

/** After the end: what was put back, what could not be, and the Presets saved meanwhile. */
function tourEnded(): Node[] {
  const e = tour.ended!;
  const them = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const said: string[] = [];
  if (e.lost) said.push("This page was running the Tour before it was reloaded, and none of the Tour's Placements is in force now: the Service may have started afresh. So the Tour has ended.");
  if (e.of === 0) { if (!e.lost) said.push("Its Placements are removed."); }
  else if (e.back === e.of) said.push(`Your ${them(e.of, "Placement is", `${e.of} Placements are`)} back, as before the Tour.`);
  else if (e.back > 0) said.push(`${e.back} of your ${e.of} Placements ${them(e.back, "is", "are")} back.`);
  if (e.left.length > 0) said.push(`Not back: ${listOf(e.left.map(savedName))}.`);
  const parts: Node[] = [el("h2", { textContent: "Tour" }), el("h1", { textContent: "The Tour has ended" }), ...said.map((t) => el("p", { textContent: t }))];
  if (e.problems.length > 0) parts.push(el("ul", { class: "tour-problems" }, ...e.problems.map((p) => el("li", { textContent: p }))));
  if (e.left.length > 0 && !e.lost) parts.push(el("p", { class: "hint", textContent: "Remove whatever holds their Places now, then put them back again." }));
  if (e.presets.length > 0) {
    const one = e.presets.length === 1;
    parts.push(el("p", { textContent: `${them(e.presets.length, "Preset", "Presets")} ${slotList(e.presets)} ${them(e.presets.length, "was", "were")} saved during the Tour. ${one ? "It is" : "They are"} yours: keep ${one ? "it" : "them"}, or clear ${one ? "it" : "them"} at the top of the page.` }));
  }
  parts.push(el("div", { class: "tour-nav" },
    ...(e.left.length > 0 ? [tourButton(e.lost && e.back === 0 ? "Put back" : "Put back again", () => void tour.again(), { primary: true, disabled: !linked() || tour.busy })] : []),
    tourButton("Close", () => tour.close())));
  return parts;
}

/** The Stop shown: where it is in the Tour, its text, what went wrong, what to try, what each Applet shows, and the way on. */
function tourStop(): Node[] {
  const state = tour.state!, stop = STOPS[state.stop], sim = mirror.simulated, up = linked();
  const last = state.stop === STOPS.length - 1;
  const body: Node[] = [el("h1", { textContent: stop.title }), el("p", {}, ...rich(lineFor(stop.text, sim)))];
  for (const c of stop.code ?? []) body.push(el("p", { class: "tour-caption" }, ...rich(c.caption)), el("pre", { textContent: c.text }));
  if (tour.problems.length > 0) body.push(el("ul", { class: "tour-problems" }, ...tour.problems.map((p) => el("li", { textContent: p }))));
  const away = absentLine(absent(stop, mirror), sim);
  if (away) body.push(el("p", { class: "tour-note", textContent: away }));
  if (stop.presets) {
    const empty = mirror.presets.flatMap((p, slot) => (p === null ? [slot] : []));
    body.push(el("p", { class: "tour-slots", textContent: empty.length > 0 ? `Empty slots now: ${slotList(empty)}.` : "Every slot is filled: replacing one loses the Preset in it." }));
    if (state.presets.length > 0) body.push(el("p", { class: "tour-slots", textContent: `Saved during the Tour: ${slotList(state.presets)}. These are yours to keep or clear; the Tour clears none.` }));
  }
  body.push(el("h3", { textContent: "Try this" }), el("ul", {}, ...stop.tryThis.map((t) => el("li", {}, ...rich(lineFor(t, sim))))));
  if (stop.shows.length > 0) {
    body.push(el("h3", { textContent: "What this shows" }), el("dl", {}, ...stop.shows.flatMap((s) => [
      el("dt", {}, el("span", { class: "name", textContent: appletName(mirror, s.applet) }), el("code", { textContent: s.file })),
      el("dd", {}, ...rich(s.line)),
    ])));
  }
  body.push(el("p", { class: "hint", textContent: "Closing this page leaves the Tour's Placements where they are, and a reload carries on from here. Undo steps back through the Tour one Placement at a time, but a Pinned Placement of yours comes back only when you end the Tour." }));
  const busy = tour.busy;
  const end = tourButton("End the Tour", () => void tour.end(), { primary: last, disabled: busy || !up, title: "Put back what you had before the Tour" });
  end.classList.add("end");
  const nav = el("div", { class: "tour-nav" },
    tourButton("Back", () => void tour.go(state.stop - 1), { disabled: busy || !up || state.stop === 0, title: state.stop > 0 ? STOPS[state.stop - 1].title : "" }),
    ...(last ? [] : [tourButton("Next", () => void tour.go(state.stop + 1), { primary: true, disabled: busy || !up, title: STOPS[state.stop + 1].title })]),
    ...(tour.problems.length > 0 && !busy ? [tourButton("Try again", () => void tour.go(state.stop), { disabled: !up, title: "Place what this Stop is missing" })] : []),
    ...(busy ? [el("span", { class: "hint", textContent: "Arranging…" })] : []),
    end,
  );
  return [el("h2", { textContent: `Tour · Stop ${state.stop + 1} of ${STOPS.length}` }), el("div", { class: "tour-body" }, ...body), nav];
}

buildPresets();
resumeTour();
connect();
draw();

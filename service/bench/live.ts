// The Bench's logic over time, pure so it is tested without a browser: live writes (a slider or colour input sends while the
// person moves it, not only when they let go, and one edit is one undo step), the keys for undo and redo, and the order a
// Screen's pictures are fetched in.

/**
 * One edit of one input at a time. Every send of one edit carries the same gesture id; the next edit gets a new one. Within an
 * edit the first value goes out at once and later ones at most every `everyMs` (50), the newest held back until its turn.
 */
export interface LiveSender {
  /** A value from a drag or a colour picker. */
  input(value: string): void;
  /** A value from a keyboard step (an arrow key, Page Up, Home and the like). Sent like input(); the edit stays open across further steps, so a held key is one undo step, and ends `quietMs` (400) after the last step, or at end(). */
  step(value: string): void;
  /** The edit's final value: sent now unless it is the one last sent. Ends the edit. */
  commit(value: string): void;
  /** Ends the edit under way, if any, when no final value comes (a drag let go where it began, a picker dismissed, the input left): a value still held back is sent first. */
  end(): void;
}

/** Made once per page load, so no two pages, and no page and its reload, ever name a gesture alike; the counter tells this page's edits apart. */
const PAGE = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("");
let edits = 0;
/** A gesture id no other edit of this page, and no other page, has: every write of one edit carries the same one, and the Service makes them one undo step. */
export const nextGesture = () => `${PAGE}-${++edits}`;

/** setTimeout drops the fraction of a ms, so a wait of 33.4 ms would end at 33: rounded up, a send never comes early. */
const timeout = (fn: () => void, ms: number) => {
  const t = setTimeout(fn, Math.ceil(ms));
  return () => clearTimeout(t);
};

/**
 * A held-back value that is the one last sent is not sent again. A `send` that throws (the link dropped mid-drag) counts as not
 * sent and is not passed on, so the edit goes on, a commit of that value tries it again, and the next edit starts clean.
 * `ended` is called each time an edit ends, however it ends.
 */
export function liveSender(
  send: (value: string, gesture: string) => void,
  o: { everyMs?: number; quietMs?: number; now?: () => number; later?: (fn: () => void, ms: number) => () => void; ended?: () => void } = {},
): LiveSender {
  const everyMs = o.everyMs ?? 50;
  const quietMs = o.quietMs ?? 400;
  const now = o.now ?? (() => performance.now());
  const later = o.later ?? timeout;
  let gesture: string | undefined; // the edit under way
  let last: string | undefined; // the value last sent in it
  let lastAt = -Infinity; // when a send was last tried in it
  let held: string | undefined; // the newest value the spacing is holding back
  let cancelHeld: (() => void) | undefined; // the timer that sends it
  let cancelQuiet: (() => void) | undefined; // the timer that ends a keyboard edit

  const go = (value: string) => {
    lastAt = now();
    try {
      send(value, gesture!);
      last = value;
    } catch {
      // not sent: see above
    }
  };
  /** Takes the held-back value out, stopping its timer. */
  const takeHeld = () => {
    const value = held;
    cancelHeld?.();
    cancelHeld = undefined;
    held = undefined;
    return value;
  };
  const stopQuiet = () => {
    cancelQuiet?.();
    cancelQuiet = undefined;
  };
  const sendHeld = () => {
    const value = takeHeld();
    if (gesture !== undefined && value !== undefined && value !== last) go(value);
  };
  /** A value of the edit under way, or the first of a new one: out now, or held until `everyMs` after the last send. */
  const offer = (value: string) => {
    gesture ??= nextGesture();
    const wait = lastAt + everyMs - now();
    if (wait <= 0) {
      takeHeld();
      go(value);
      return;
    }
    held = value;
    cancelHeld ??= later(sendHeld, wait);
  };
  const finish = () => {
    stopQuiet();
    takeHeld();
    gesture = undefined;
    last = undefined;
    lastAt = -Infinity;
    o.ended?.();
  };
  const end = () => {
    if (gesture === undefined) return;
    sendHeld();
    finish();
  };

  return {
    input(value) {
      stopQuiet(); // a drag ends with commit(), not with quiet
      offer(value);
    },
    step(value) {
      offer(value);
      stopQuiet();
      cancelQuiet = later(end, quietMs);
    },
    commit(value) {
      gesture ??= nextGesture();
      takeHeld();
      if (value !== last) go(value);
      finish();
    },
    end,
  };
}

/** What the page's send throws when the link is down: the value was not sent. */
export class NotSent extends Error {}

/**
 * The page's send: `write()` when the link is open. When it is not, `unsent()` (the page logs the value as not sent) and a
 * NotSent, so a liveSender counts the value as not sent and a commit of it after the link returns sends it.
 */
export function sendOver(open: boolean, write: () => void, unsent: () => void): void {
  if (!open) {
    unsent();
    throw new NotSent("not sent: the link is down");
  }
  write();
}

/** What has the focus, as far as the keys care: a field that takes typing keeps Ctrl+Z and the rest for itself. */
export interface Focus { tagName: string; type?: string; isContentEditable?: boolean }

/** Input types that take no typing, so the undo and redo keys still work while one has the focus. */
const UNTYPED = new Set(["range", "color", "checkbox", "radio", "button", "submit", "reset", "file", "image"]);

const typing = (f: Focus | null) =>
  f !== null && (f.tagName === "TEXTAREA" || f.isContentEditable === true || (f.tagName === "INPUT" && !UNTYPED.has(f.type ?? "text")));

/** What a key press asks of the history: Ctrl+Z undo, Ctrl+Shift+Z or Ctrl+Y redo. Nothing with Alt or Meta held, and nothing while a field that takes typing has the focus. */
export function historyKey(e: { key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }, focus: Focus | null): "undo" | "redo" | undefined {
  if (!e.ctrlKey || e.altKey || e.metaKey || typing(focus)) return undefined;
  const k = e.key.toLowerCase();
  if (k === "z") return e.shiftKey ? "redo" : "undo";
  if (k === "y" && !e.shiftKey) return "redo";
  return undefined;
}

/** Fetches one Screen's newest picture (`/shown/<kind>`), one load at a time. */
export interface NewestPicture {
  /** The Service has told of picture `r` (its `shown`, or the hello's). An `r` already asked for since the last reset is not asked for again: the page tells the newest `r` at every draw. */
  told(r: number): void;
  /** A new connection's hello: everything told and asked is forgotten, so the first picture told after it is fetched, even one asked for before. */
  reset(): void;
}

/**
 * Asks `load` for the newest picture told, never two at once: a picture told while one loads is asked for when that load ends,
 * the newest only. `load` reports with `done(ok)`. A load that fails is asked for once more `retryMs` (1000) later, unless a newer
 * picture is told first, which is asked for at once; a picture that fails twice waits for the next one told or a reset. (A
 * Screen with no picture yet answers 404, and its first picture comes with a `shown`.)
 */
export function newestPicture(
  load: (r: number, done: (ok: boolean) => void) => void,
  o: { retryMs?: number; later?: (fn: () => void, ms: number) => () => void } = {},
): NewestPicture {
  const retryMs = o.retryMs ?? 1000;
  const later = o.later ?? timeout;
  let loading = false;
  let newest: number | undefined; // the newest r told since the last reset
  let asked: number | undefined; // the r last asked for since the last reset
  let retried: number | undefined; // the r asked for again after it failed, so it is not asked a third time
  let cancelRetry: (() => void) | undefined;

  const stopRetry = () => { cancelRetry?.(); cancelRetry = undefined; };
  const ask = (r: number) => {
    stopRetry();
    loading = true;
    asked = r;
    load(r, (ok) => {
      loading = false;
      // a newer picture told during the load is asked for now, and so is the first picture told after a reset during it
      if (ok || newest !== r || asked !== r) { next(); return; }
      if (retried === r) return;
      retried = r;
      cancelRetry = later(() => { cancelRetry = undefined; ask(r); }, retryMs);
    });
  };
  const next = () => { if (!loading && newest !== undefined && newest !== asked) ask(newest); };
  return {
    told(r) { newest = r; next(); },
    reset() { stopRetry(); newest = asked = retried = undefined; },
  };
}

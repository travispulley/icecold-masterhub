// Every constant of the Service lives here. Tests shorten timings through startService({ timings }), never by editing these.
import type { Kind, Light } from "./messages";

export const PORT = 2516, HOST = "127.0.0.1", PROTOCOL = 1;
/** Where `bun run sim` serves by default: beside a real Service's port, never on it. */
export const SIM_PORT = 2517;
export const MAX_IMAGE_BYTES = 16 * 1024 * 1024, MAX_FRAME_BYTES = 32 * 1024 * 1024;
/** The most pixels a picture may declare before it is decoded (8192 x 8192; a 50 MP phone photo passes). A small PNG can declare a canvas that exhausts memory. */
export const MAX_IMAGE_PIXELS = 8192 * 8192;

/** How many undo steps the Service keeps, and the longest `gesture` a write may carry. */
export const UNDO_STEPS = 100, MAX_GESTURE_LENGTH = 64;

/** The most Clicks one `simulate` message turns a Knob or the Dial by, either way: each Click is one input report. */
export const SIMULATE_CLICKS_MAX = 100;

/** How many Preset slots the Service keeps: 0 to 5 in messages, 1 to 6 where a person sees them. */
export const PRESET_SLOTS = 6;

/** The longest Preset name, counted after trimming. */
export const MAX_PRESET_NAME = 40;

/**
 * A Preset name as it is kept: trimmed. Undefined when it is not 1 to 40 characters after trimming. The one rule for a name, both
 * from a Client (parseWrite) and before the Store writes one, so no Preset is written that would not read back.
 */
export function presetName(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const name = v.trim();
  return name.length >= 1 && name.length <= MAX_PRESET_NAME ? name : undefined;
}

/** Screen sizes: a Key image, the whole-panel image, the Dial image. */
export const SIZES = { key: [72, 72], panel: [480, 272], dial: [240, 240] } as const;

/** Where a Key image lands on the Key Screen (Key slots): the Module's own table, by column and by row. */
export const KEY_SLOT_X = [5, 104, 203, 303, 402], KEY_SLOT_Y = [1, 101, 199];

/** The furthest a Key's hand-set image is nudged from its Key slot, each way, in canvas pixels. */
export const NUDGE_MAX = 5;

export const DEFAULTS: { screenBrightness: 40; base: Light; fader: Light; knob: Light } = {
  screenBrightness: 40,
  base: { colour: "#ffffff", brightness: 10, effect: "static" },
  fader: { colour: "#ffffff", brightness: 10, effect: "static" },
  knob: { colour: "#ffffff", brightness: 4, effect: "off" },
};

export interface Timings {
  softwareModeWaitMs: number; // wait after software mode before the first image or GET
  lightIntervalMs: number; // at least this between Lighting reports to one Module
  inputPollMs: number;
  rescanMs: number;
  /** A node that refuses access (EACCES) is retried on every rescan; that is logged once it has lasted this long, since the udev ACL may land a moment after the node. */
  accessQuietMs: number;
  /** A node closed after a failure while still in sysfs is reopened rescanMs later, then twice as long after each further failure, up to this. */
  reopenMaxMs: number;
  handBackWaitMs: number;
  /** The state is saved this long after the last change to it (and at once on stop). */
  saveDelayMs: number;
  /**
   * After a sleep, no software-mode SET goes out until this long after the last sleep the lifecycle saw (awake() in
   * lifecycle.ts, its only user). The firmware's fall to hardware mode on a wake runs the same path as a hand-back, so this is
   * the project's wait before taking a Module after a hand-back (RestartSec=6 in masterhub.service). It far outlasts the
   * firmware's own clear of software mode, about 200 ms after the wake (what the vendor firmware does).
   */
  resumeSettleMs: number;
  /** A re-join after a resume that fails is tried once more this long after, if the Module is still attached. */
  rejoinRetryMs: number;
  /** The least time between two composes of one Screen (at most 30 a second), and the frame tick. */
  frameMs: number;
  /** The least time between two `shown` messages for one Screen. */
  shownTellMs: number;
  /** What a stopping Applet's onStop functions get before its Worker is terminated. */
  appletStopMs: number;
  /** A crashed Applet starts again this long after its first crash in appletFailWindowMs, twice as long after each further one. */
  appletBackoffMs: number;
  /** The longest wait before a crashed Applet starts again. */
  appletBackoffMaxMs: number;
  /** APPLET_FAIL_COUNT crashes within this long and a Placement is `failed`: it stays stopped until its files change or a person restarts it. */
  appletFailWindowMs: number;
  /** How often a running Applet is pinged. */
  appletPingMs: number;
  /**
   * An Applet that has not answered a ping for this long, or has not started this long after its Worker was made, is stuck: its
   * Worker is terminated, and that counts as a crash. Reading an Applet's definition gets as long.
   */
  appletStuckMs: number;
  /** Changes to a watched Applet folder this close together count as one: the folder is read again this long after the last. */
  appletWatchMs: number;
  /**
   * How long a minute is, for going dark: `dark.minutes` of these with no touch and the MasterHubs go dark, and one of them
   * after a touch that woke them while the displays are still off. Tests shorten it, so none waits minutes.
   */
  minuteMs: number;
  /** While the MasterHubs follow the displays, their power state is read this often. */
  displayReadMs: number;
  /** A turn or a Fader's move that woke the MasterHubs has ended once this long passes without a Click or a move of it. */
  touchQuietMs: number;
  /** The least time between two reports 82 to 85 to one Module on the open firmware: its units take one output report every 3 ms. */
  ledReportMs: number;
  /** A change to LEDs is committed at a bus time at least this far ahead, so every Module it touches has it by then. */
  ledLeadMs: number;
  /** When a Module needs many reports for one change, the commit lies this far past the last of them (what a report costs it, the wait and the write, x reports, and this). */
  ledMarginMs: number;
  /**
   * How often the link asks a Module of each MasterHub its bus time (`82` ask), to keep its own reckoning of it right: the
   * computer's clock and a MasterHub's USB clock do not run at one rate. At 50 parts in a million they part by half a
   * millisecond in this time.
   */
  ledAskMs: number;
}

/** protocol.md rule 7: at most this many Lighting reports to a Module in any window. The pacing (lightIntervalMs, 110) leaves margin under it. */
export const LIGHT_RATE_MAX = 10, LIGHT_RATE_WINDOW_MS = 1000;

export const TIMINGS: Timings = {
  softwareModeWaitMs: 600, lightIntervalMs: 110, inputPollMs: 3,
  rescanMs: 1000, accessQuietMs: 3000, reopenMaxMs: 30_000, handBackWaitMs: 500, saveDelayMs: 500,
  resumeSettleMs: 6000, rejoinRetryMs: 5000, frameMs: 33, shownTellMs: 100,
  appletStopMs: 200, appletBackoffMs: 1000, appletBackoffMaxMs: 60_000, appletFailWindowMs: 300_000, appletPingMs: 2000, appletStuckMs: 5000, appletWatchMs: 200,
  minuteMs: 60_000, displayReadMs: 2000, touchQuietMs: 300,
  ledReportMs: 3, ledLeadMs: 50, ledMarginMs: 30, ledAskMs: 10_000,
};

/**
 * The resume watch reads the kernel's time slept this often. The machine has slept when that time has grown by
 * SLEPT_MIN_MS or more since the last look. It grows only across a suspend; 50 ms sits far above the few µs by which two
 * reads of it wobble.
 */
export const RESUME_TICK_MS = 1000, SLEPT_MIN_MS = 50;

/** How long the Transport's feature Worker may take to load before the Service gives up starting. */
export const FEATURE_WORKER_START_MS = 5000;

/** This many crashes within appletFailWindowMs and a Placement is `failed`. */
export const APPLET_FAIL_COUNT = 5;

/**
 * More messages than this from one run of a Placement within appletPingMs is flooding: the run is ended at once, as a crash.
 * An Applet that shows on every frame tick sends a few hundred in the real 2 s; a loop that posts sends this many in a few ms.
 */
export const APPLET_MESSAGES_MAX = 2000;

/** An Applet's log lines: each is cut to APPLET_LOG_LINE_MAX characters, and past APPLET_LOG_LINES in one second the rest of that second are dropped and counted. */
export const APPLET_LOG_LINE_MAX = 500, APPLET_LOG_LINES = 20;

/** How many Lights each Module with Lighting has. */
export const LIGHT_COUNT = { base: 1, fader: 5, knob: 3 } as const;

/**
 * The most a Service stop waits for what waking sends when it stops while dark, beyond what any stop waits (handBackWaitMs):
 * a Lighting report goes to a Module once per lightIntervalMs, and at most every property of every Light of one Module has
 * to go again (a Fader module that joined in the dark: 5 Lights, 3 properties each), after one interval's wait for the first.
 * 2260 ms with the Service's own timings; the stop goes on as soon as everything has gone, mostly after one report.
 */
export const wakeAtStopMs = (t: Timings) => t.handBackWaitMs + t.lightIntervalMs * (1 + 3 * Math.max(...Object.values(LIGHT_COUNT)));

/** USB vendor id of every Module, and the product ids the Service drives (protocol.md, "Finding the Modules"). */
export const VENDOR_ID = 0x2516;
export const PRODUCT_KIND: Record<number, Kind> = { 0x01f6: "base", 0x01fe: "key", 0x0200: "fader", 0x0202: "knob", 0x0204: "roller", 0x0206: "dial" };

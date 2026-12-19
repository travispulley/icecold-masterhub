import { join } from "node:path";
import type { Timings } from "../src/constants";
import type { Effect, Hello, ServerMessage } from "../src/messages";
import type { ModuleName } from "../src/modules";
import type { Output } from "../src/output";
import type { LightProp } from "../src/protocol/reports";
import type { ResumeWatch } from "../src/resume";
import { startService, type RunningService, type ServiceOptions } from "../src/service";
import { FakeMasterHub, type FakeOptions } from "../src/simulated/fake-masterhub";
import { Hand } from "../src/simulated/hand";

/** The fixture Applets (`solid`, `count`, `flood`, `crash`, `stuck`, `echo`): the built-ins of every Service the harness boots, unless a test says otherwise. */
export const FIXTURE_APPLETS = join(import.meta.dir, "fixtures/applets");

/** Short timings for tests; the real ones are in src/constants.ts. */
export const FAST: Timings = {
  softwareModeWaitMs: 20, lightIntervalMs: 10, inputPollMs: 2, rescanMs: 50, accessQuietMs: 100, reopenMaxMs: 400, handBackWaitMs: 100, saveDelayMs: 20, resumeSettleMs: 10, rejoinRetryMs: 30, frameMs: 5, shownTellMs: 10,
  appletStopMs: 20, appletBackoffMs: 10, appletBackoffMaxMs: 80, appletFailWindowMs: 2000, appletPingMs: 20, appletStuckMs: 300, appletWatchMs: 10,
  minuteMs: 100, displayReadMs: 10, touchQuietMs: 30,
  ledReportMs: 1, ledLeadMs: 15, ledMarginMs: 5, ledAskMs: 200,
};

/** The fake firmware's clear of software mode after a wake, for tests: under FAST.resumeSettleMs, as the device's (about 200 ms) is under the real 6000. */
export const WAKE_CLEAR_MS = 5;

/** Polls every 5 ms until `cond` holds; throws on timeout. */
export async function until(cond: () => boolean, ms = 1000): Promise<void> {
  const end = performance.now() + ms;
  while (!cond()) {
    if (performance.now() > end) throw new Error(`until: condition not met within ${ms} ms`);
    await Bun.sleep(5);
  }
}

export interface Harness {
  fake: FakeMasterHub;
  /** A hand on the fake, in Controls rather than reports. The Service is told of it only when booted with `simulated`. */
  hand: Hand;
  service: RunningService;
  logs: string[];
  stop(): Promise<void>;
  /** Until n "joined " log lines (default 5: one MasterHub with a Module of each kind). */
  joined(n?: number): Promise<void>;
  /** Until the fake has received nothing for ms (default 40). */
  quiet(ms?: number): Promise<void>;
  /** Opens a WebSocket to /ws and resolves after `hello`; rejects if the Service refuses the upgrade. */
  client(o?: { origin?: string }): Promise<TestClient>;
  http(path: string): Promise<Response>;
}

/**
 * Starts the real Service on port 0 over a fake MasterHub. The same timings go to both, so the referee judges by the waits the Service uses.
 * `stateDir`: where the Service keeps its state; none (the default) keeps it in memory only. `resume`: how it hears of a resume; none (the default) never hears of one. `sleptMs`: the kernel's time slept, as its joins read it; none (the default) never grows, so no Service test reads the real clock.
 * `applets`: its Applet folders (default: the fixtures as built-ins), and no examples unless they name a folder of them. It resolves once the Service has listed its Applets (the
 * `applets listed:` log line), so the first list reaches no Client after its hello (a change to a watched folder sends another);
 * with `listed: false`, as soon as it has started. `configDir`: every Applet's ctx.configDir (default: none). `simulated`: the
 * Service is told the MasterHub is simulated, and acts on `simulate` through the harness's hand (default: it drives it as a
 * real one, and refuses `simulate`). `displays`: the folder it reads the displays' power state from (default: none, so their
 * state is unknown and no test reads the real one).
 */
export async function boot(o: { fake?: FakeOptions; timings?: Partial<Timings>; stateDir?: string; resume?: ResumeWatch; sleptMs?: () => number; applets?: ServiceOptions["applets"]; listed?: boolean; configDir?: string; simulated?: boolean; displays?: string } = {}): Promise<Harness> {
  const timings: Timings = { ...FAST, ...o.timings };
  const fake = new FakeMasterHub({ wakeClearMs: WAKE_CLEAR_MS, ...o.fake, timings });
  const hand = new Hand(fake);
  const logs: string[] = [];
  const clients: TestClient[] = [];
  const service = await startService({
    transport: fake, port: 0, timings, log: (l) => logs.push(l), stateDir: o.stateDir, resume: o.resume, sleptMs: o.sleptMs ?? (() => 0),
    applets: { examples: false, ...(o.applets ?? { builtin: FIXTURE_APPLETS }) }, configDir: o.configDir, ...(o.simulated ? { simulated: hand } : {}), ...(o.displays === undefined ? {} : { displays: o.displays }),
  });
  if (o.listed !== false) {
    try { await until(() => logs.some((l) => l.startsWith("applets listed: ")), 5000); } catch (e) { await service.stop(); throw e; }
  }
  return {
    fake, hand, service, logs,
    stop: async () => { for (const c of clients) await c.close(); await service.stop(); },
    client: async (co = {}) => { const c = await connect(service.port, co.origin); clients.push(c); return c; },
    http: (path) => fetch(`http://127.0.0.1:${service.port}${path}`),
    joined: (n = 5) => until(() => logs.filter((l) => l.startsWith("joined ")).length >= n),
    quiet: (ms = 40) => until(() => {
      let last = 0;
      for (const m of fake.receivedAll()) for (const r of m.log) last = Math.max(last, r.at);
      return performance.now() - last >= ms;
    }),
  };
}

/** A stand-in for the Output queue that records what it is given, for testing what is sent to it without a Transport. */
export interface RecordingOutput extends Output {
  lights: { kind: ModuleName; index: number; prop: LightProp; value: Effect | string | number }[]; // `kind`: the Module's name, which is its kind for the first of a kind
  pictures: { kind: ModuleName; jpeg: Uint8Array; at: number }[]; // `at`: performance.now() when it was queued
  levels: { kind: ModuleName; level: number }[];
  /** Each call of `reports`, which resolves true. */
  ledReports: { kind: ModuleName; reports: Uint8Array[] }[];
  /** The Modules `attached` answers true for: the first of every kind until a test changes it. */
  present: Set<ModuleName>;
}

export function recordingOutput(): RecordingOutput {
  const o: RecordingOutput = {
    lights: [], pictures: [], levels: [], ledReports: [],
    present: new Set<ModuleName>(["base", "key", "fader", "knob", "dial"]),
    attach: (kind) => { o.present.add(kind); },
    detach: (kind) => { o.present.delete(kind); },
    attached: (kind) => o.present.has(kind),
    light: (kind, index, prop, value) => { o.lights.push({ kind, index, prop, value }); },
    picture: (kind, jpeg) => { o.pictures.push({ kind, jpeg, at: performance.now() }); },
    brightness: (kind, level) => { o.levels.push({ kind, level }); },
    reports: async (kind, reports) => { o.ledReports.push({ kind, reports }); return true; },
    reportMs: () => FAST.ledReportMs,
    drained: async () => {},
    quiet: async () => {},
    stop: async () => {},
  };
  return o;
}

export interface TestClient {
  hello: Hello;
  /** Messages not yet taken by `next` or `collect`, oldest first (the hello is not in it). */
  inbox: ServerMessage[];
  /**
   * The first unconsumed message matching `pred`; throws on timeout. With no `pred`, the first that is not `shown`: those
   * follow each compose of a Screen at times of their own, so a test that reads the echoes in order looks past them, as a
   * Client from before `shown` does. A test that wants them asks for them.
   */
  next(pred?: (m: any) => boolean, ms?: number): Promise<any>;
  /** performance.now() when that message arrived. */
  when(m: ServerMessage): number;
  /** Everything until `quietMs` pass with nothing new, leaving out `shown` messages (see `next`). */
  collect(quietMs: number): Promise<any[]>;
  send(m: object | string): void;
  /** A binary image frame: the JSON header, one 0x0A byte, then the picture bytes. */
  image(header: object, bytes: Uint8Array): void;
  /** Uploads a file (a binary frame with header `{"type":"file"}`) and resolves to the answer: the `file` message, or the error. With no `id`, the first answer without one. */
  file(bytes: Uint8Array, id?: string): Promise<any>;
  /** A binary frame as given. */
  raw(frame: Uint8Array): void;
  close(): Promise<void>;
}

const notShown = (m: ServerMessage) => m.type !== "shown";

function connect(port: number, origin?: string): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const ws = origin === undefined ? new WebSocket(`ws://127.0.0.1:${port}/ws`) : new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: origin } } as any);
    const inbox: ServerMessage[] = [];
    const arrived = new WeakMap<object, number>();
    let hello: Hello | undefined;
    let lastArrival = performance.now();
    ws.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data)) as ServerMessage;
      arrived.set(m, performance.now());
      lastArrival = performance.now();
      if (!hello && m.type === "hello") { hello = m; resolve(client); } else inbox.push(m);
    };
    ws.onerror = () => reject(new Error("WebSocket refused or failed"));
    ws.onclose = () => { if (!hello) reject(new Error("WebSocket closed before hello")); };

    const client: TestClient = {
      get hello() { return hello!; },
      inbox,
      async next(pred = notShown, ms = 1000) {
        const end = performance.now() + ms;
        for (;;) {
          const i = inbox.findIndex(pred);
          if (i >= 0) return inbox.splice(i, 1)[0];
          if (performance.now() > end) throw new Error(`next: no matching message within ${ms} ms; inbox: ${JSON.stringify(inbox)}`);
          await Bun.sleep(2);
        }
      },
      when: (m) => arrived.get(m) ?? NaN,
      async collect(quietMs) {
        lastArrival = performance.now();
        while (performance.now() - lastArrival < quietMs) await Bun.sleep(2);
        return inbox.splice(0).filter(notShown);
      },
      send: (m) => ws.send(typeof m === "string" ? m : JSON.stringify(m)),
      image(header, bytes) {
        const head = new TextEncoder().encode(JSON.stringify(header));
        const frame = new Uint8Array(head.length + 1 + bytes.length);
        frame.set(head); frame[head.length] = 0x0a; frame.set(bytes, head.length + 1);
        ws.send(frame);
      },
      file(bytes, id) {
        client.image({ type: "file", ...(id === undefined ? {} : { id }) }, bytes);
        return client.next((m) => (m.type === "file" || m.type === "error") && m.id === id, 3000);
      },
      raw: (frame) => ws.send(frame as Uint8Array<ArrayBuffer>),
      close: () => new Promise<void>((done) => {
        if (ws.readyState === WebSocket.CLOSED) return done();
        ws.onclose = () => done();
        ws.close();
      }),
    };
  });
}

/** The status line of a raw HTTP/1.1 request with the given Host (fetch will not let a script choose it). */
export async function statusWith(port: number, host: string, path: string, upgrade = false): Promise<string> {
  return (await headWith(port, host, path, upgrade)).split("\r\n")[0];
}

/** The status line and headers of that request, as text. */
export async function headWith(port: number, host: string, path: string, upgrade = false): Promise<string> {
  let text = "";
  const done = Promise.withResolvers<void>();
  const socket = await Bun.connect({
    hostname: "127.0.0.1", port,
    socket: {
      open(s) {
        s.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: ${upgrade ? "Upgrade" : "close"}\r\n${upgrade ? "Upgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" : ""}\r\n`); // the sample key of RFC 6455, no secret: gitleaks:allow
      },
      data(s, d) { text += Buffer.from(d).toString("latin1"); if (text.includes("\r\n\r\n")) { s.end(); done.resolve(); } },
      close() { done.resolve(); },
      error() { done.resolve(); },
    },
  });
  await Promise.race([done.promise, Bun.sleep(2000)]);
  socket.end();
  return text.split("\r\n\r\n")[0];
}

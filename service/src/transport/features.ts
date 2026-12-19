// The feature ioctls, off the event loop. A Module that stops answering holds HIDIOCSFEATURE or HIDIOCGFEATURE for up
// to the 5 s USB control timeout, so each one runs in a Bun Worker: file descriptors are process-wide, so the Worker
// makes the call on the main thread's fd and posts the reply (bytes or errno) back. One Worker serves every Module.
// Nothing here checks what is sent: the Transport's guard has passed each request before it is posted.
import { FEATURE_WORKER_START_MS } from "../constants";
import { errno as libcErrno } from "./libc";

/** ioctl(fd, request, buf): the return value, or -1 with errno set. */
export type Ioctl = (fd: number, request: number, buf: Uint8Array) => number;

export interface FeatureReply { n: number; errno: number; buf: Uint8Array }

export interface FeatureCalls {
  /** One ioctl; `buf` is copied to the Worker and the reply carries the buffer as the kernel left it. */
  ioctl(fd: number, request: number, buf: Uint8Array): Promise<FeatureReply>;
  /** Ends the Worker; calls not yet answered reject. */
  stop(): void;
}

interface Request { seq: number; fd: number; request: number; buf: Uint8Array }
type Reply = { ready: true } | ({ seq: number } & FeatureReply);

/**
 * Starts the Worker and resolves once it has loaded libc. Rejects if it fails to load or does not start in time,
 * so the Service fails at start rather than running with no way to send a feature report.
 */
export function startFeatureWorker(log: (l: string) => void, url = new URL("./feature-worker.ts", import.meta.url)): Promise<FeatureCalls> {
  const worker = new Worker(url.href);
  const waiting = new Map<number, { resolve: (r: FeatureReply) => void; reject: (e: Error) => void }>();
  let seq = 0;
  let failed: Error | undefined;
  const fail = (e: Error) => {
    failed ??= e;
    for (const w of waiting.values()) w.reject(e);
    waiting.clear();
  };

  const calls: FeatureCalls = {
    ioctl(fd, request, buf) {
      if (failed) return Promise.reject(failed);
      return new Promise((resolve, reject) => {
        const s = ++seq;
        waiting.set(s, { resolve, reject });
        worker.postMessage({ seq: s, fd, request, buf } satisfies Request);
      });
    },
    stop() {
      worker.terminate();
      fail(new Error("the feature Worker has stopped"));
    },
  };

  return new Promise((resolve, reject) => {
    let started = false;
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error(`the feature Worker did not start within ${FEATURE_WORKER_START_MS} ms`));
    }, FEATURE_WORKER_START_MS);
    worker.onerror = (ev) => {
      const e = new Error(`the feature Worker failed: ${ev.message}`);
      if (!started) { clearTimeout(timer); worker.terminate(); reject(e); return; }
      if (!failed) log(e.message);
      fail(e);
    };
    worker.onmessage = (ev: MessageEvent<Reply>) => {
      const r = ev.data;
      if ("ready" in r) { started = true; clearTimeout(timer); resolve(calls); return; }
      const w = waiting.get(r.seq);
      waiting.delete(r.seq);
      w?.resolve({ n: r.n, errno: r.errno, buf: r.buf });
    };
  });
}

/** Test-only: runs `ioctl` on the main thread, in place of the Worker. */
export function inlineFeatures(ioctl: Ioctl): FeatureCalls {
  return {
    async ioctl(fd, request, buf) {
      const n = ioctl(fd, request, buf);
      return { n, errno: n < 0 ? libcErrno() : 0, buf };
    },
    stop() {},
  };
}

/** The Worker's side: answers each request in arrival order, one at a time. Called once from the Worker's entry file. */
export function serveFeatures(ioctl: Ioctl, errno: () => number): void {
  const scope = self as unknown as { onmessage: ((ev: MessageEvent<Request>) => void) | null; postMessage(m: Reply): void };
  scope.onmessage = (ev) => {
    const { seq, fd, request, buf } = ev.data;
    const n = ioctl(fd, request, buf);
    scope.postMessage({ seq, n, errno: n < 0 ? errno() : 0, buf });
  };
  scope.postMessage({ ready: true });
}

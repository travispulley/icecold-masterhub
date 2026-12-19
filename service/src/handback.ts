// The crash hand-back: after an exit the Service could not catch (SIGKILL, OOM, a native crash), main.ts never handed
// back, and the firmware has no watchdog, so the Screens would keep their last picture. The unit runs this after any
// abnormal exit (ExecStopPost=). It sends each Key and Dial module only the hand-back SET (mode 0: 03 3a 00, 03 49 00),
// through a fresh guard, and exits. A hand-back SET to a Module already in hardware mode is harmless.
//   bun src/handback.ts
import { closeSync, constants, openSync } from "node:fs";
import { HOST, PORT } from "./constants";
import { modeReport } from "./protocol/reports";
import type { Ioctl } from "./transport/features";
import { createGuard } from "./transport/guard";
import { errno, HIDIOCSFEATURE, ioctl as libcIoctl } from "./transport/libc";
import { findModules } from "./transport/sysfs";

const FEATURE_LEN = 32;

/** Whether a Service holds the port: then it owns the Modules (a hand-run one, say, while the unit failed to start beside it), and nothing is sent. */
export async function serviceRunning(port = PORT): Promise<boolean> {
  try {
    const socket = await Bun.connect({ hostname: HOST, port, socket: { data() {} } });
    socket.end();
    return true;
  } catch {
    return false;
  }
}

/** Sends the hand-back SET to every Key and Dial module found; true unless one of them could not be sent. `root`, `dev` and `ioctl` are for tests. */
export function handBackAll(o: { log: (l: string) => void; root?: string; dev?: string; ioctl?: Ioctl }): boolean {
  const ioctl = o.ioctl ?? libcIoctl;
  let ok = true, found = false;
  for (const f of findModules(o.root, o.dev)) {
    if (f.kind !== "key" && f.kind !== "dial") continue;
    found = true;
    const report = modeReport(f.kind, false);
    const why = createGuard().set(f.kind, report);
    if (why !== null) { o.log(`refused ${f.kind} set: ${why}`); ok = false; continue; }
    let fd: number;
    try { fd = openSync(f.node, constants.O_RDWR | constants.O_NONBLOCK); } catch (e) {
      o.log(`could not hand back ${f.kind} ${f.node}: ${(e as NodeJS.ErrnoException).code ?? String(e)}`);
      ok = false;
      continue;
    }
    try {
      const buf = new Uint8Array(FEATURE_LEN); // zero padded, report id in byte 0
      buf.set(report.subarray(0, FEATURE_LEN));
      // A blocking call is fine here: this process has nothing else to do.
      if (ioctl(fd, HIDIOCSFEATURE(FEATURE_LEN), buf) < 0) { o.log(`could not hand back ${f.kind} ${f.node}: errno ${errno()}`); ok = false; }
      else o.log(`handed back ${f.kind} serial=${f.serial}`);
    } finally {
      closeSync(fd);
    }
  }
  if (!found) o.log("no Key or Dial module found");
  return ok;
}

if (import.meta.main) {
  if (await serviceRunning()) {
    console.log(`a Service holds port ${PORT}: it owns the Modules, so nothing is sent`);
    process.exit(0);
  }
  process.exit(handBackAll({ log: console.log }) ? 0 : 1);
}

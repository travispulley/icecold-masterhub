import type { Kind } from "../messages";

/**
 * A Module found on a MasterHub. `id` is the Transport's handle for this attachment. `port` is the USB port it is on, as its
 * sysfs device name (`3-4.1.1.3`), which says which Base it is on and where; null when the Transport cannot tell.
 */
export interface Attached { id: string; kind: Kind; serial: string; port: string | null }

export interface TransportListener {
  joined(m: Attached): void;
  left(id: string): void;
  input(id: string, report: Uint8Array): void;
}

/** The only thing that touches the OS. The Service talks to Modules through this, so tests can swap in the fake. */
export interface Transport {
  /** May finish asynchronously (the hidraw Transport starts its feature Worker first); a rejection means it cannot run. */
  start(listener: TransportListener): void | Promise<void>;
  stop(): Promise<void>;
  /**
   * Output reports, in order; rejects if the Module is gone. A report the Transport itself refuses to send is dropped and
   * logged, and the write resolves; but a refused report of every LED its own (`80` to `85`) rejects the write with
   * Refused, and nothing after it in the call is written: whoever sent it keeps count of what the Module holds, and a
   * report that never went must not count.
   */
  write(id: string, reports: Uint8Array[]): Promise<void>;
  /** A 32-byte feature SET. */
  setFeature(id: string, report: Uint8Array): Promise<void>;
  /** A 32-byte feature GET; the reply is 32 bytes. */
  getFeature(id: string, reportId: number): Promise<Uint8Array>;
}

/** What a write rejects with when the Transport refused to send a report of every LED its own: the Module is there, and was sent nothing. */
export class Refused extends Error {
  constructor(why: string) {
    super(why);
    this.name = "Refused";
  }
}

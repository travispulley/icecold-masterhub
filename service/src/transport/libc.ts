// The libc calls the Transport makes, with the bun:ffi details proven in probes/bun-hidraw.ts:
// the ioctl request is declared u64 (the feature requests are above 2^31), `read` returns a BigInt,
// and errno comes from __errno_location. Nothing here is called outside the real Transport.
import { dlopen, FFIType, ptr, read as peek } from "bun:ffi";

const libc = dlopen("libc.so.6", {
  // ioctl is variadic; on x86-64 and aarch64 Linux a fixed (int, unsigned long, void*) call matches.
  ioctl: { args: [FFIType.i32, FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
  read: { args: [FFIType.i32, FFIType.ptr, FFIType.u64], returns: FFIType.i64 },
  poll: { args: [FFIType.ptr, FFIType.u64, FFIType.i32], returns: FFIType.i32 },
  __errno_location: { args: [], returns: FFIType.ptr },
}).symbols;

export const errno = (): number => peek.i32(libc.__errno_location()!, 0);

export const EINTR = 4, EAGAIN = 11;
export const POLLIN = 0x0001, POLLERR = 0x0008, POLLHUP = 0x0010, POLLNVAL = 0x0020;

/** _IOC(_IOC_READ|_IOC_WRITE, 'H', nr, len). */
const hidioc = (nr: number, len: number) => ((3 << 30) | (len << 16) | (0x48 << 8) | nr) >>> 0;
export const HIDIOCSFEATURE = (len: number) => hidioc(0x06, len); // 32: 0xC0204806
export const HIDIOCGFEATURE = (len: number) => hidioc(0x07, len); // 32: 0xC0204807

/** ioctl(fd, request, buf): the return value, or -1 with errno() set. */
export const ioctl = (fd: number, request: number, buf: Uint8Array): number => libc.ioctl(fd, request, ptr(buf));

/** One non-blocking read into `buf`: bytes read, or -1 with errno() set (EAGAIN when nothing is waiting). */
export const readInto = (fd: number, buf: Uint8Array): number => Number(libc.read(fd, ptr(buf), buf.length));

/**
 * poll(2) with a zero timeout over `count` struct pollfd entries (`{ int fd; short events; short revents; }`, 8 bytes each)
 * in `fds`: the number of fds with events, or -1 with errno() set. Never blocks.
 */
export const pollNow = (fds: Uint8Array, count: number): number => libc.poll(ptr(fds), count, 0);

// The Worker that makes the feature ioctls (see features.ts). Loading libc here, before it reports ready, proves
// bun:ffi works in this thread before the Transport opens any node.
import { serveFeatures } from "./features";
import { errno, ioctl } from "./libc";

serveFeatures(ioctl, errno);

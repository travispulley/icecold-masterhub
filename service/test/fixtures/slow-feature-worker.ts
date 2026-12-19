// A feature Worker whose ioctl holds its thread for 300 ms and then succeeds, as a Module near its USB timeout would.
import { serveFeatures } from "../../src/transport/features";

serveFeatures(() => { const end = performance.now() + 300; while (performance.now() < end); return 32; }, () => 0);

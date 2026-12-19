// The HTTP and WebSocket server: /ws for Clients, /image/... for the hand-set pictures, /shown/<module> for what each Screen shows,
// /file/<sha256> for uploaded files, / and its bundled files for the Bench. It only moves messages; the Service decides what
// they mean.
import bench from "../bench/index.html";
import { HOST, MAX_FRAME_BYTES } from "./constants";
import { fileType } from "./file-type";
import type { ServerMessage } from "./messages";

export interface Client { send(m: ServerMessage): void }

export interface ServerHooks {
  open(c: Client): void;
  close(c: Client): void;
  text(c: Client, s: string): void;
  binary(c: Client, b: Uint8Array): void;
  /** The JPEG behind an image URL, e.g. `/image/key/3` (the path without its `?r=`); null when that picture is black or there is no such path. */
  image(path: string): Uint8Array | null;
  /** The JPEG last composed for the Screen of the Module of that name (`/shown/key`, `/shown/dial2`); null before the first, and when there is no such Module. */
  shown(module: string): Uint8Array | null;
  /** An uploaded file's bytes, by the SHA-256 that names it; null when none of that name is kept. */
  file(sha: string): Promise<Uint8Array | null>;
}

/**
 * The Bench page with its bundled script and style, built on first use from the HTML import and answered from `fetch`.
 * Bun's `routes` for an HTML import answer before `fetch` runs, so the Host check below could never reach them (and
 * Bun's own check lets `127.0.0.1` without our port through, which ours refuses). Served from here, `/` and every
 * bundled asset pass the same check as `/ws` and `/image/...`.
 */
function benchFiles(): (path: string) => Promise<Response | null> {
  let built: Promise<Map<string, Blob>> | undefined;
  const build = async () => {
    const r = await Bun.build({ entrypoints: [bench.index], publicPath: "/" });
    if (!r.success) throw new Error(`the Bench did not bundle: ${r.logs.join("; ")}`);
    return new Map<string, Blob>(r.outputs.map((o) => [o.path === "./index.html" ? "/" : o.path.slice(1), o]));
  };
  return async (path) => {
    built ??= build();
    try {
      const file = (await built).get(path);
      return file ? new Response(file, { headers: { "cache-control": "no-cache" } }) : null;
    } catch (e) {
      built = undefined; // try again on the next request
      return new Response((e as Error).message, { status: 500 });
    }
  };
}

/** No page may frame the Bench (or anything we serve) and trick a click into a write. Every response carries both headers, errors included. */
function unframed(res: Response): Response {
  res.headers.set("x-frame-options", "DENY");
  res.headers.set("content-security-policy", "frame-ancestors 'none'");
  return res;
}

export function serve(port: number, hooks: ServerHooks): ReturnType<typeof Bun.serve> {
  const benchFile = benchFiles();
  const clients = new WeakMap<object, Client>();
  function route(req: Request, srv: Bun.Server<{ client?: Client }>): Response | Promise<Response> | undefined {
    // DNS rebinding: a page whose domain was rebound to 127.0.0.1 sends its own Host. Answer only our own names, on every path.
    const host = req.headers.get("host");
    if (host !== `127.0.0.1:${srv.port}` && host !== `localhost:${srv.port}`) return new Response("forbidden host", { status: 403 });
    const url = new URL(req.url);
    if (url.pathname === "/ws") {
      // A web page in the user's browser must not drive the MasterHub: refuse any Origin but our own. Scripts send none.
      const origin = req.headers.get("origin");
      if (origin !== null && origin !== `http://127.0.0.1:${srv.port}` && origin !== `http://localhost:${srv.port}`) {
        return new Response("forbidden origin", { status: 403 });
      }
      if (srv.upgrade(req, { data: {} })) return undefined;
      return new Response("expected a WebSocket upgrade", { status: 400 });
    }
    if (url.pathname.startsWith("/image/")) {
      const bytes = hooks.image(url.pathname);
      return bytes ? new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { "content-type": "image/jpeg" } }) : new Response("not found", { status: 404 });
    }
    if (url.pathname.startsWith("/file/")) {
      const sha = /^\/file\/([0-9a-f]{64})$/.exec(url.pathname)?.[1];
      const notFound = () => new Response("not found", { status: 404 });
      if (sha === undefined) return notFound();
      return hooks.file(sha).then((bytes) => bytes
        ? new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { "content-type": fileType(bytes), "x-content-type-options": "nosniff" } })
        : notFound()).catch((e) => new Response((e as Error).message, { status: 500 }));
    }
    if (url.pathname.startsWith("/shown/")) {
      // One path for every picture of the Screen, so it is never cached; the `shown` message says when to fetch it again.
      const bytes = hooks.shown(url.pathname.slice("/shown/".length));
      return bytes ? new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { "content-type": "image/jpeg", "cache-control": "no-store" } }) : new Response("not found", { status: 404 });
    }
    return benchFile(url.pathname).then((res) => res ?? new Response("not found", { status: 404 }));
  }
  const server = Bun.serve<{ client?: Client }>({
    hostname: HOST,
    port,
    fetch(req, srv) {
      const res = route(req, srv);
      return res === undefined ? undefined : res instanceof Promise ? res.then(unframed) : unframed(res);
    },
    websocket: {
      maxPayloadLength: MAX_FRAME_BYTES,
      open(ws) {
        const c: Client = { send: (m) => { ws.send(JSON.stringify(m)); } };
        clients.set(ws, c);
        hooks.open(c);
      },
      message(ws, m) {
        const c = clients.get(ws)!;
        if (typeof m === "string") hooks.text(c, m); else hooks.binary(c, m);
      },
      close(ws) {
        const c = clients.get(ws);
        if (c) hooks.close(c);
      },
    },
  });
  return server;
}

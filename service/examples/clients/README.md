# Example Clients

A **Client** is any program, in any language, that connects to the Service's WebSocket and reads or sets everything the
Service drives, one MasterHub or several: it hears every Key, Fader, Knob, Dial and roller, and can set every Light, picture and
Screen brightness, the Presets, undo and redo, and the Arrangement. The Bench is a Client. So is a ten-line script. The
files here are small Clients to copy from: each is one file that runs on its own, with no helper module shared between them.

## Client or Applet?

The Service has two ways in. An **Applet** is a small TypeScript program the Service runs itself, on the Places a person
gives it ([how to write one](../../applets/README.md)). A Client runs outside the Service and talks to it.

| | Client | Applet |
| --- | --- | --- |
| Who runs it | You: from a terminal, a script, a timer. It lives only while it runs. | The Service, from the moment it is placed, with no terminal open; restarted if it crashes. |
| What it can touch | Everything on every Module, and it hears every Control. Every Client can change everything: the last write wins. | Only the Places its Placement holds, and it hears only their Controls. |
| What it changes | The hand-set look itself, and the Arrangement. | Nothing beneath: it shows over the hand-set look rather than setting it. |
| Language | Any that speaks WebSocket and JSON. | TypeScript, in a Bun Worker inside the Service. |
| When it exits | What it set stays. Anything to put back, it must put back itself, and it cannot if it is killed. | What it showed goes at once, and the hand-set look shows again. |
| Its settings | Its own command line or files. | Kept with its Placement, saved with the state and carried by Presets; the Bench draws a form for them. |
| What it costs to write | Connecting, reading `hello`, matching echoes to writes, cleaning up on the way out. | One `start(ctx)` function: the Service hands it events, a drawing kit and a shared clock. |

Write an **Applet** when something should live on some Places and keep going by itself: an indicator, a meter, a Fader that
drives a Light. Write a **Client** when you act on a whole MasterHub from outside: a command you run by hand or from a
script, setting a look or an Arrangement, logging Control events, a bridge to another program, or anything not in
TypeScript. `follow.ts` below is a Client doing an Applet's job, on purpose, to show the shape and the cost.

## Connecting

- The address is `ws://127.0.0.1:2516/ws`. The Service listens on `127.0.0.1` and nowhere else, so only programs on the
  same machine can connect. The same port serves the pictures that echoes name (`/image/...`, `/shown/...`).
- It answers only requests whose `Host` is `127.0.0.1:2516` or `localhost:2516`; any WebSocket library sends that when
  you connect to one of those addresses.
- **Origin.** A browser puts the page's address in an `Origin` header, and the Service refuses every Origin but its own,
  so a page on some web site cannot drive your MasterHub. A web page can be a Client only when the Service serves it, as it
  serves the Bench. A script sends no Origin, so any program on the machine is let in.
- The Service sends `hello` at once on connect: everything it holds. Then one message per Control event, Module joining
  or leaving, and accepted write. Every write you send is echoed to every Client, you included, filled in; draw from what
  the Service sends, never from what you sent. Put an `id` on a write and it comes back on your copy of the echo, and on
  the `error` if the write is refused.
- **Say which Module.** The Service drives every Module it finds and knows each by a Module name: the kind (`key`,
  `fader`, `knob`, `dial`, `base`, `roller`) for the first of a kind it ever saw, then `key2`, `fader2` and so on. `hello.modules` is
  keyed by those names, every Control event carries `module`, and every write names one. With one MasterHub of one Module
  of each kind the names are the kinds themselves. A Client written for one Module must still look at `module`: with a second
  MasterHub attached, a `key` event with `index` 7 may be Key 7 of `key2`
  ([Module names](../../../docs/service-messages.md#module-names)).
- Text frames carry one JSON object each. A picture, and a file for a picture setting, go as a binary frame: a JSON header,
  one newline byte, then the bytes (`picture.ts` shows how).

## The smallest Client

Save this as `tiny.ts` and run `bun tiny.ts`. It prints every Control event of every Module, such as
`{ type: "key", module: "key", index: 7, down: true }`:

```ts
const ws = new WebSocket("ws://127.0.0.1:2516/ws");
ws.onmessage = (e) => {
  const m = JSON.parse(String(e.data));
  if (["key", "fader", "knob", "dial", "roller"].includes(m.type)) console.log(m);
};
```

## The examples

Run them from this folder with [Bun](https://bun.sh), and `light.py` with [uv](https://docs.astral.sh/uv/), which
fetches its one library the first time (so that run needs the network).

| File | What it shows | Try |
| --- | --- | --- |
| [`watch.ts`](watch.ts) | The `hello` (every Module by name, the Base it is on, whether it is attached, where each Fader stands), then a line per Control event and Module joining or leaving, each beginning with its Place or Module name. Changes nothing. | `bun watch.ts`, or `bun watch.ts --json` |
| [`light.py`](light.py) | A Client in Python: a `light` write, its echo, and the `error` a wrong value gets. | `uv run light.py knob:1 --colour '#ff2200' --effect breathing` |
| [`picture.ts`](picture.ts) | Sending a picture as a binary frame, onto a Key, the Whole-panel image or a Dial Screen; or clearing one. | `bun picture.ts key:7 photo.png` |
| [`arrange.ts`](arrange.ts) | The Arrangement: the Modules, Applets and Placements in `hello`, `place`, and `placement` to remove, pin or unpin, each answer matched by `id`. | `bun arrange.ts list`, `bun arrange.ts place picture key:0 key:1 picture=@photo.png` |
| [`follow.ts`](follow.ts) | A Client that reacts: a Base's Light follows a Fader and a Knob, a sweep is one undo step (`gesture`), and Ctrl-C puts the Light back. It acts only on events from the Modules it means. | `bun follow.ts --fader 0 --knob 0` |

Every one takes `--to <address>` (default `ws://127.0.0.1:2516/ws`) and `--help`, and ends with the same exit codes:
0 done, 1 the Service refused what was asked (its message is printed), 2 a wrong command line, 3 nothing answers at
`--to` or the connection was lost. **All but `watch.ts` change your MasterHub**: each header says exactly what it changes
and whether it puts it back. Lights, pictures and Placements set this way are ordinary writes, so the Bench's undo takes
them back.

**Which Module each means.** With nothing said, the first Module of the kind: `light.py knob:1` is Knob 1 of the Module
named `knob`. For another, `light.py`, `picture.ts` and `follow.ts` take `--module <name>`, and `arrange.ts` takes Places
that begin with the Module's name:

```bash
uv run light.py fader:0 --module fader2 --colour '#00ff00'    # Fader 0 of the second Fader module
bun picture.ts panel photo.png --module key2                  # the second Key module's Whole-panel image
bun follow.ts --module fader2 --module base2                  # the second Fader module on the second Base's Light
bun arrange.ts place level fader:0 fader2:0                   # one Placement on a Fader of each Fader module
```

`bun watch.ts` and `bun arrange.ts list` print the names there are. A name no Module has had is the Service's to refuse
(`there is no Module fader7`, exit 1).

To try them with no MasterHub, point them at a simulated Service: `--to ws://127.0.0.1:2517/ws`. Start it with
`bun run sim --hubs 2` in `service/` for two simulated MasterHubs, so that `key2`, `fader2` and the rest are there.

## The full reference

Every message, field and error the Service and a Client exchange is in
[service-messages.md](../../../docs/service-messages.md); the words it uses are in the
[glossary](../../../GLOSSARY.md). The message shapes as TypeScript types are in [`src/messages.ts`](../../src/messages.ts).

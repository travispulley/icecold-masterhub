# Contributing

Thanks for helping. Three things matter before anything else: where facts come from, the words used for the hardware,
and how a change reaches this repo.

## Where facts come from

What is written here about the MasterHub was learned by watching the hardware: what it says over USB, and what it does
when it is sent something. The probes in [`probes/`](probes/) are how each fact was settled.

- Do not contribute bytes from a vendor's firmware image, decompiler output, addresses inside a vendor image, or a
  vendor's artwork, in code, docs, issues, pull requests or commits. Do not paste or attach any of them.
- A new fact about the protocol comes with how it was learned, and where it can be, a probe that shows it.
- Never include a Module's full serial number. The model code at its start is public; the digits after it are one
  device's.

## Words

The hardware and the Service have fixed names, and [GLOSSARY.md](GLOSSARY.md) holds them: Base, Module, Key, Fader,
Knob, Dial, Screen, Light, Effect, Preset and the rest. Please use them as they are written there, in code, docs and
messages.

## Code

- The Service is TypeScript on [bun](https://bun.sh). Its tests must pass:

  ```
  cd service && bun install && bun run test
  ```

- Tests come first: a new behaviour gets a failing test before its code.
- Nothing in the Service may leave a Module unable to return to its built-in behaviour when the Service stops.

## How a change gets in

This repo is a published snapshot of the tree the work is done in. A pull request is welcome and is read here, but it is
not merged with the button: it is applied to the working tree with its author kept, and comes back in the next
export, whose commit names you with a `Co-authored-by` line. The pull request is then closed with a link to that
export.

## Licence

By contributing you agree your work is licensed under the Mozilla Public License 2.0, as the rest of the repo is. See
[LICENSE](LICENSE).

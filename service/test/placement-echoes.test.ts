// The `placement` echoes of one change, on their own: which Placements are told, and which copy carries the writer's id. A
// write that changes several Placements at once (the removal of a pin that unblocks another) puts its id on the echoes of
// the Placements it named and on no other, so a Client matching echoes by `id` finds its own. A pin or unpin names two: the
// id it was sent and the new id it answers with.
import { expect, test } from "bun:test";
import type { PlacementInfo } from "../src/messages";
import { placementEchoes } from "../src/service";

const info = (placement: string, o: Partial<PlacementInfo> = {}): PlacementInfo => ({
  placement, applet: "solid", places: ["key:1"], settings: {}, pinned: false, state: "running", error: null, ...o,
});

test("a write that changes two Placements: both are echoed to everyone, and only the named one carries the id, on the writer's copy", () => {
  const told = new Map<string, string>();
  placementEchoes(told, [info("aa"), info("bb", { places: ["key:2"] })]);
  const a = info("aa", { pinned: true }), b = info("bb", { places: ["key:2"], state: "blocked", error: "key:2 is held by the pinned solid (aa)" });
  const { all, writer } = placementEchoes(told, [a, b], { id: "w1", named: ["aa"] });
  expect(all).toEqual([{ type: "placement", ...a }, { type: "placement", ...b }]);
  expect(writer).toEqual([{ type: "placement", ...a, id: "w1" }, { type: "placement", ...b }]);
});

test("a write that removes one Placement and changes another: the id goes on the removal it asked for", () => {
  const told = new Map<string, string>();
  placementEchoes(told, [info("aa"), info("bb", { places: ["key:2"] })]);
  const b = info("bb", { places: ["key:2"], state: "failed", error: "it broke" });
  const { all, writer } = placementEchoes(told, [b], { id: "w2", named: ["aa"] });
  expect(all).toEqual([{ type: "placement", placement: "aa", removed: true }, { type: "placement", ...b }]);
  expect(writer).toEqual([{ type: "placement", placement: "aa", removed: true, id: "w2" }, { type: "placement", ...b }]);
  expect([...told.keys()]).toEqual(["bb"]);
});

test("a pin names the old id and the new one: the removal and the new Placement carry the id, and no other echo does", () => {
  const told = new Map<string, string>();
  placementEchoes(told, [info("aa"), info("bb", { places: ["key:2"] })]);
  const pinned = info("cc", { pinned: true }), b = info("bb", { places: ["key:2"], state: "failed", error: "it broke" });
  const { all, writer } = placementEchoes(told, [pinned, b], { id: "w4", named: ["aa", "cc"] });
  expect(all).toEqual([{ type: "placement", placement: "aa", removed: true }, { type: "placement", ...pinned }, { type: "placement", ...b }]);
  expect(writer).toEqual([{ type: "placement", placement: "aa", removed: true, id: "w4" }, { type: "placement", ...pinned, id: "w4" }, { type: "placement", ...b }]);
});

test("the named Placement is echoed even unchanged, the others only when changed; with no id, no copy carries one", () => {
  const told = new Map<string, string>();
  placementEchoes(told, [info("aa"), info("bb", { places: ["key:2"] })]);
  const now = [info("aa"), info("bb", { places: ["key:2"] })];
  expect(placementEchoes(told, now, { id: "w3", named: ["bb"] }).writer).toEqual([{ type: "placement", ...now[1], id: "w3" }]);
  expect(placementEchoes(told, now, { named: ["bb"] })).toEqual({ all: [{ type: "placement", ...now[1] }], writer: [{ type: "placement", ...now[1] }] });
  expect(placementEchoes(told, now)).toEqual({ all: [], writer: [] });
});

test("a restore (an undo, a redo, a Preset load) names no Placement: only what changed is echoed, and every echo on the writer's copy carries its id", () => {
  const told = new Map<string, string>();
  placementEchoes(told, [info("aa"), info("bb", { places: ["key:2"] })]);
  const now = [info("bb", { places: ["key:2"] }), info("cc", { places: ["key:3"] })];
  const { all, writer } = placementEchoes(told, now, { id: "u1" });
  expect(all).toEqual([{ type: "placement", placement: "aa", removed: true }, { type: "placement", ...now[1] }]);
  expect(writer).toEqual([{ type: "placement", placement: "aa", removed: true, id: "u1" }, { type: "placement", ...now[1], id: "u1" }]);
});

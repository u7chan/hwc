import { expect, test } from "bun:test";
import { modelKey } from "../shared/agents";
import {
  allowlistDraft,
  allowlistValue,
  groupModels,
  hiddenInUse,
  isAllowlistDirty,
  matchesModelQuery,
  staleKeys,
} from "./model-allowlist";

const beam = { provider: "example", id: "beam" };
const beamLarge = { provider: "example", id: "beam-large" };
const other = { provider: "other", id: "beam" };
const namespaced = { provider: "example", id: "@demo/beam" };

test("models keep the CLI order and are grouped by provider", () => {
  const groups = groupModels([beam, other, beamLarge, namespaced]);
  expect(groups.map((group) => group.provider)).toEqual(["example", "other"]);
  expect(groups[0]?.models.map(modelKey)).toEqual([
    "example/beam",
    "example/beam-large",
    "example/@demo/beam",
  ]);
});

test("search matches provider, id, and the namespaced id", () => {
  expect(matchesModelQuery(namespaced, "")).toBe(true);
  expect(matchesModelQuery(namespaced, "DEMO")).toBe(true);
  expect(matchesModelQuery(namespaced, "example/")).toBe(true);
  expect(matchesModelQuery(namespaced, "other")).toBe(false);
});

test("settings that would break are listed only while the list is restricted", () => {
  const usedBy = {
    [modelKey(beam)]: ["エージェントの既定"],
    [modelKey(other)]: ["ロール「実装」"],
  };
  expect(hiddenInUse(usedBy, new Set([modelKey(beam)]), true)).toEqual([
    { key: modelKey(other), users: ["ロール「実装」"] },
  ]);
  expect(hiddenInUse(usedBy, new Set(), false)).toEqual([]);
});

test("saved keys that the catalog no longer returns are kept and listed", () => {
  expect(staleKeys(["other/beam", "example/beam"], [beam])).toEqual(["other/beam"]);
  expect(staleKeys(null, [beam])).toEqual([]);
});

test("the saved value is null when unrestricted, and a sorted list when restricted", () => {
  expect(allowlistValue(false, new Set(["example/beam"]))).toBeNull();
  expect(allowlistValue(true, new Set(["other/beam", "example/beam"]))).toEqual([
    "example/beam",
    "other/beam",
  ]);
});

test("the draft starts unrestricted unless a list is saved", () => {
  expect(allowlistDraft(null)).toEqual({ restricted: false, picked: new Set() });
  expect(allowlistDraft(["example/beam"])).toEqual({
    restricted: true,
    picked: new Set(["example/beam"]),
  });
});

test("dirty compares the saved list regardless of order", () => {
  expect(isAllowlistDirty(null, false, new Set())).toBe(false);
  expect(isAllowlistDirty(null, true, new Set())).toBe(true);
  expect(isAllowlistDirty(["a/b"], false, new Set())).toBe(true);
  expect(
    isAllowlistDirty(["example/beam", "other/beam"], true, new Set(["other/beam", "example/beam"])),
  ).toBe(false);
  expect(isAllowlistDirty(["example/beam"], true, new Set(["other/beam"]))).toBe(true);
});

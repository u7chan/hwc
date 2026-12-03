import { expect, test } from "bun:test";
import {
  DEFAULT_USAGE_DIRECTION,
  loadUsageDirection,
  parseUsageDirection,
  saveUsageDirection,
  USAGE_DIRECTION_STORAGE_KEY,
  USAGE_DIRECTIONS,
} from "./usage-direction";

function memory() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

test("nothing saved reads what was used, as before the setting existed", () => {
  expect(DEFAULT_USAGE_DIRECTION).toBe("used");
  expect(parseUsageDirection(null)).toBe("used");
  expect(loadUsageDirection(memory())).toBe("used");
  expect(loadUsageDirection(null)).toBe("used");
});

test("both directions are offered, used first", () => {
  expect(USAGE_DIRECTIONS.map((option) => option.id)).toEqual(["used", "remaining"]);
});

test("the chosen direction is saved and read back", () => {
  const storage = memory();
  saveUsageDirection(storage, "remaining");
  expect(storage.map.get(USAGE_DIRECTION_STORAGE_KEY)).toBe("remaining");
  expect(loadUsageDirection(storage)).toBe("remaining");

  // 既定へ戻す側も、同じ key に書いて読めること。
  saveUsageDirection(storage, "used");
  expect(loadUsageDirection(storage)).toBe("used");
});

test("an unknown stored value falls back to what was used", () => {
  expect(parseUsageDirection("left")).toBe("used");
  expect(parseUsageDirection("")).toBe("used");
  expect(loadUsageDirection({ getItem: () => "left" })).toBe("used");
});

test("an unreadable store keeps the default", () => {
  const broken = {
    getItem: () => {
      throw new Error("denied");
    },
  };
  expect(loadUsageDirection(broken)).toBe("used");
});

test("a store that rejects writes, or none at all, is ignored", () => {
  const broken = {
    getItem: () => null,
    setItem: () => {
      throw new Error("quota");
    },
  };
  expect(() => saveUsageDirection(broken, "remaining")).not.toThrow();
  expect(() => saveUsageDirection(null, "remaining")).not.toThrow();
});

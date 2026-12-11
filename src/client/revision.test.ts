import { expect, test } from "bun:test";
import { isStale } from "./revision";

test("a screen is stale once the server reports a different revision", () => {
  expect(isStale("a1b2c3d", "e4f5a6b")).toBe(true);
});

test("the same revision means the bundle in the browser is current", () => {
  expect(isStale("a1b2c3d", "a1b2c3d")).toBe(false);
});

test("nothing is decided until both revisions are known", () => {
  expect(isStale(null, "a1b2c3d")).toBe(false);
  expect(isStale("a1b2c3d", null)).toBe(false);
  expect(isStale(null, null)).toBe(false);
});

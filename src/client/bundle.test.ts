import { expect, test } from "bun:test";
import { isStale } from "./bundle";

const loaded = ["/chunk-aaa.css", "/chunk-bbb.js"];

test("the same assets mean the screen is current, whatever the order", () => {
  expect(isStale(loaded, ["/chunk-aaa.css", "/chunk-bbb.js"])).toBe(false);
  expect(isStale(loaded, ["/chunk-bbb.js", "/chunk-aaa.css"])).toBe(false);
});

test("a changed script marks the screen stale", () => {
  expect(isStale(loaded, ["/chunk-aaa.css", "/chunk-ccc.js"])).toBe(true);
});

test("a changed stylesheet alone also marks the screen stale", () => {
  expect(isStale(loaded, ["/chunk-ddd.css", "/chunk-bbb.js"])).toBe(true);
});

test("an added or removed asset marks the screen stale", () => {
  expect(isStale(loaded, [...loaded, "/chunk-eee.js"])).toBe(true);
  expect(isStale(loaded, ["/chunk-bbb.js"])).toBe(true);
});

test("nothing is decided until both sides list their assets", () => {
  expect(isStale([], ["/chunk-bbb.js"])).toBe(false);
  expect(isStale(loaded, [])).toBe(false);
  expect(isStale([], [])).toBe(false);
});

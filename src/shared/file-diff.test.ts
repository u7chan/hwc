import { expect, test } from "bun:test";
import { parseFileDiff } from "./file-diff";

test("a well-formed body is read as it is", () => {
  expect(parseFileDiff({ diff: "@@ -1 +1 @@\n-a\n+b\n", truncated: false })).toEqual({
    diff: "@@ -1 +1 @@\n-a\n+b\n",
    truncated: false,
  });
});

test("a body that lacks a field or has the wrong type is rejected", () => {
  expect(parseFileDiff(null)).toBeNull();
  expect(parseFileDiff({ diff: "x" })).toBeNull();
  expect(parseFileDiff({ diff: 1, truncated: false })).toBeNull();
  expect(parseFileDiff({ diff: "x", truncated: "no" })).toBeNull();
});

import { expect, test } from "bun:test";
import type { FileTreeEntry, FileTreeListing } from "../shared/file-tree";
import { visibleExpanded } from "./file-tree-refresh";

function dir(path: string, expandable = true): FileTreeEntry {
  return { kind: "dir", name: path.split("/").at(-1) ?? path, path, expandable };
}

function file(path: string): FileTreeEntry {
  return {
    kind: "file",
    name: path.split("/").at(-1) ?? path,
    path,
    open: "text",
    version: "1",
  };
}

function listing(...entries: FileTreeEntry[]): FileTreeListing {
  return { entries, total: entries.length, truncated: false };
}

test("walks only the open directories that are reachable from the root", () => {
  const dirs = new Map([
    ["", listing(dir("docs"), dir("src"), file("README.md"))],
    ["docs", listing(dir("docs/guides"), file("docs/index.html"))],
    ["docs/guides", listing(file("docs/guides/api.md"))],
    ["src", listing(file("src/main.ts"))],
  ]);

  expect(visibleExpanded(dirs, new Set(["docs", "docs/guides"]))).toEqual(
    new Set(["docs", "docs/guides"]),
  );
});

test("does not walk under a collapsed parent even when the child is still expanded", () => {
  const dirs = new Map([
    ["", listing(dir("docs"))],
    ["docs", listing(dir("docs/guides"))],
  ]);

  // docs を畳んでも docs/guides の記憶は残る。表示されていないので更新対象にしない。
  expect(visibleExpanded(dirs, new Set(["docs/guides"]))).toEqual(new Set());
});

test("does not include a directory that its parent's listing no longer has", () => {
  const dirs = new Map([
    ["", listing(dir("src"))],
    ["docs", listing(file("docs/old.md"))],
  ]);

  expect(visibleExpanded(dirs, new Set(["docs"]))).toEqual(new Set());
});

test("does not include a directory whose parent listing has not arrived", () => {
  const dirs = new Map([["docs", listing(file("docs/index.html"))]]);

  expect(visibleExpanded(dirs, new Set(["docs"]))).toEqual(new Set());
});

test("does not include a directory that cannot be opened", () => {
  const dirs = new Map([
    ["", listing(dir("loop", false))],
    ["loop", listing(file("x"))],
  ]);

  expect(visibleExpanded(dirs, new Set(["loop"]))).toEqual(new Set());
});

test("does not include a loaded but collapsed directory", () => {
  const dirs = new Map([
    ["", listing(dir("docs"))],
    ["docs", listing(file("docs/a.md"))],
  ]);

  expect(visibleExpanded(dirs, new Set())).toEqual(new Set());
});

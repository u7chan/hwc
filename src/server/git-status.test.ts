import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseStatus, readTreeStatus, treeStatus } from "./git-status";

// -z の出力は、1 件を NUL で終える。
const nul = (...records: string[]) => records.map((record) => `${record}\0`).join("");

test("the index and the working tree are read as separate sides", () => {
  const entries = parseStatus(nul("M  a.ts", " M b.ts", "MM c.ts", "A  d.ts", " D e.ts"), "");

  expect(entries.map((entry) => [entry.path, entry.git])).toEqual([
    ["a.ts", { staged: "M" }],
    ["b.ts", { unstaged: "M" }],
    ["c.ts", { staged: "M", unstaged: "M" }],
    ["d.ts", { staged: "A" }],
    ["e.ts", { unstaged: "D" }],
  ]);
});

test("untracked and conflicted files sit on the unstaged side", () => {
  const entries = parseStatus(nul("?? new.ts", "UU both.ts", "AA added.ts", "DU gone.ts"), "");

  expect(entries.map((entry) => entry.git)).toEqual([
    { unstaged: "U" },
    { unstaged: "!" },
    { unstaged: "!" },
    { unstaged: "!" },
  ]);
});

test("a rename keeps the new path and skips the old one that follows", () => {
  const entries = parseStatus(nul("R  new.ts", "old.ts", " M next.ts"), "");

  expect(entries.map((entry) => [entry.path, entry.git])).toEqual([
    ["new.ts", { staged: "R" }],
    ["next.ts", { unstaged: "M" }],
  ]);
});

test("an untracked folder arrives collapsed and loses its trailing slash", () => {
  expect(parseStatus(nul("?? notes/"), "")).toEqual([
    { path: "notes", untrackedDir: true, git: { unstaged: "U" } },
  ]);
});

test("paths are re-rooted when the tree starts below the repository root", () => {
  const entries = parseStatus(nul(" M sub/a.ts", " M other/b.ts"), "sub/");

  expect(entries.map((entry) => entry.path)).toEqual(["a.ts"]);
});

test("ignored files and empty records are not changes", () => {
  expect(parseStatus(nul("!! dist/", ""), "")).toEqual([]);
  expect(parseStatus("", "")).toEqual([]);
});

test("a folder is marked by any change below it, a file by its own change", () => {
  const status = treeStatus(parseStatus(nul(" M src/deep/a.ts", "A  b.ts"), ""));

  expect(status.forDir("src")).toBe(true);
  expect(status.forDir("src/deep")).toBe(true);
  expect(status.forDir("docs")).toBe(false);
  expect(status.forFile("b.ts")).toEqual({ staged: "A" });
  expect(status.forFile("c.ts")).toBeUndefined();
});

test("everything under an untracked folder is untracked", () => {
  const status = treeStatus(parseStatus(nul("?? notes/"), ""));

  expect(status.forDir("notes")).toBe(true);
  expect(status.forDir("notes/inner")).toBe(true);
  expect(status.forFile("notes/a.md")).toEqual({ unstaged: "U" });
  // 同じ接頭辞の別名は巻き込まない。
  expect(status.forFile("notes-old/a.md")).toBeUndefined();
});

test("a root that is itself an untracked folder makes everything in it untracked", () => {
  const status = treeStatus(parseStatus(nul("?? sub/"), "sub/"));

  expect(status.forFile("a.txt")).toEqual({ unstaged: "U" });
  expect(status.forDir("src")).toBe(true);
});

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function git(cwd: string, ...args: string[]) {
  const child = Bun.spawn(["git", "-c", "user.email=a@example.com", "-c", "user.name=a", ...args], {
    cwd,
    stdout: "ignore",
    stderr: "ignore",
  });
  expect(await child.exited).toBe(0);
}

async function repo() {
  const root = await mkdtemp(join(tmpdir(), "hwc-git-status-"));
  roots.push(root);
  await git(root, "init", "-q");
  await mkdir(join(root, "sub"));
  await writeFile(join(root, "tracked.txt"), "a\n");
  await writeFile(join(root, "sub", "inner.txt"), "a\n");
  await git(root, "add", "-A");
  await git(root, "commit", "-q", "-m", "init");
  return root;
}

test("git tells a staged edit from an unstaged one", async () => {
  const root = await repo();
  await writeFile(join(root, "tracked.txt"), "b\n");
  await git(root, "add", "tracked.txt");
  await writeFile(join(root, "tracked.txt"), "c\n");
  await writeFile(join(root, "fresh.txt"), "x\n");

  const status = await readTreeStatus(root, "");

  expect(status.forFile("tracked.txt")).toEqual({ staged: "M", unstaged: "M" });
  expect(status.forFile("fresh.txt")).toEqual({ unstaged: "U" });
  expect(status.forFile("sub/inner.txt")).toBeUndefined();
});

test("a directory read is limited to that directory", async () => {
  const root = await repo();
  await writeFile(join(root, "tracked.txt"), "b\n");
  await writeFile(join(root, "sub", "inner.txt"), "b\n");

  const status = await readTreeStatus(root, "sub");

  expect(status.forFile("sub/inner.txt")).toEqual({ unstaged: "M" });
  expect(status.forFile("tracked.txt")).toBeUndefined();
});

test("a tree rooted in a subfolder of the repository still finds its changes", async () => {
  const root = await repo();
  await writeFile(join(root, "sub", "inner.txt"), "b\n");

  const status = await readTreeStatus(join(root, "sub"), "");

  expect(status.forFile("inner.txt")).toEqual({ unstaged: "M" });
});

test("a tree rooted in an untracked folder still marks its first level", async () => {
  const root = await repo();
  await mkdir(join(root, "new", "app", "src"), { recursive: true });
  await writeFile(join(root, "new", "app", "b.txt"), "x\n");
  await writeFile(join(root, "new", "app", "src", "a.txt"), "x\n");

  const status = await readTreeStatus(join(root, "new", "app"), "");

  expect(status.forFile("b.txt")).toEqual({ unstaged: "U" });
  expect(status.forDir("src")).toBe(true);
});

test("a name with glob characters is matched literally", async () => {
  const root = await repo();
  await mkdir(join(root, "we*rd"));
  await writeFile(join(root, "we*rd", "z.txt"), "x\n");
  await writeFile(join(root, "sub", "other.txt"), "x\n");

  const status = await readTreeStatus(root, "we*rd");

  expect(status.forFile("we*rd/z.txt")).toEqual({ unstaged: "U" });
  expect(status.forFile("sub/other.txt")).toBeUndefined();
});

test("a place without git shows no marks", async () => {
  const root = await mkdtemp(join(tmpdir(), "hwc-git-status-plain-"));
  roots.push(root);
  await writeFile(join(root, "a.txt"), "x\n");

  const status = await readTreeStatus(root, "");

  expect(status.forFile("a.txt")).toBeUndefined();
  expect(status.forDir("anything")).toBe(false);
});

import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { FILE_DIFF_MAX_BYTES, readFileDiff } from "./git-diff";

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
  const root = await mkdtemp(join(tmpdir(), "hwc-git-diff-"));
  roots.push(root);
  await git(root, "init", "-q");
  await mkdir(join(root, "sub"));
  await writeFile(join(root, "tracked.txt"), "one\ntwo\nthree\n");
  await writeFile(join(root, "sub", "inner.txt"), "a\n");
  await writeFile(join(root, ".gitignore"), "ignored.log\n");
  await git(root, "add", "-A");
  await git(root, "commit", "-q", "-m", "init");
  return root;
}

test("a staged edit and a later unstaged edit come back as one change from the last commit", async () => {
  const root = await repo();
  await writeFile(join(root, "tracked.txt"), "one\nTWO\nthree\n");
  await git(root, "add", "tracked.txt");
  await writeFile(join(root, "tracked.txt"), "one\nTWO\nthree\nfour\n");

  const { diff, truncated } = await readFileDiff(root, "tracked.txt");

  expect(truncated).toBe(false);
  expect(diff).toContain("@@ -1,3 +1,4 @@");
  expect(diff).toContain("-two\n+TWO\n three\n+four\n");
});

test("an untracked file is all additions", async () => {
  const root = await repo();
  await writeFile(join(root, "fresh.txt"), "x\ny\n");

  const { diff } = await readFileDiff(root, "fresh.txt");

  expect(diff).toContain("--- /dev/null");
  expect(diff).toContain("@@ -0,0 +1,2 @@\n+x\n+y\n");
});

test("a file without changes has an empty diff", async () => {
  const root = await repo();

  expect(await readFileDiff(root, "tracked.txt")).toEqual({ diff: "", truncated: false });
});

test("an ignored file is not a change", async () => {
  const root = await repo();
  await writeFile(join(root, "ignored.log"), "noise\n");

  expect(await readFileDiff(root, "ignored.log")).toEqual({ diff: "", truncated: false });
});

test("a tree rooted in a subfolder reads the paths below it", async () => {
  const root = await repo();
  await writeFile(join(root, "sub", "inner.txt"), "b\n");
  await writeFile(join(root, "sub", "fresh.txt"), "z\n");

  expect((await readFileDiff(join(root, "sub"), "inner.txt")).diff).toContain("-a\n+b\n");
  expect((await readFileDiff(join(root, "sub"), "fresh.txt")).diff).toContain("+z\n");
});

test("a name with glob characters is matched literally", async () => {
  const root = await repo();
  await mkdir(join(root, "we*rd"));
  await writeFile(join(root, "we*rd", "z.txt"), "x\n");
  await writeFile(join(root, "sub", "other.txt"), "y\n");

  const { diff } = await readFileDiff(root, "we*rd/z.txt");

  expect(diff).toContain("+x\n");
  expect(diff).not.toContain("+y\n");
});

test("a big diff is cut at a line boundary and says so", async () => {
  const root = await repo();
  const line = "0123456789abcdef0123456789abcdef\n";
  await writeFile(join(root, "big.txt"), line.repeat(Math.ceil((FILE_DIFF_MAX_BYTES * 2) / 33)));

  const { diff, truncated } = await readFileDiff(root, "big.txt");

  expect(truncated).toBe(true);
  expect(diff.length).toBeLessThanOrEqual(FILE_DIFF_MAX_BYTES);
  expect(diff.endsWith("\n")).toBe(true);
});

test("a place without git has no diff", async () => {
  const root = await mkdtemp(join(tmpdir(), "hwc-git-diff-plain-"));
  roots.push(root);
  await writeFile(join(root, "a.txt"), "x\n");

  expect(await readFileDiff(root, "a.txt")).toEqual({ diff: "", truncated: false });
});

test("a repository before its first commit has nothing to compare with", async () => {
  const root = await mkdtemp(join(tmpdir(), "hwc-git-diff-unborn-"));
  roots.push(root);
  await git(root, "init", "-q");
  await writeFile(join(root, "a.txt"), "x\n");
  await git(root, "add", "a.txt");

  expect(await readFileDiff(root, "a.txt")).toEqual({ diff: "", truncated: false });
});

test("reading a diff leaves the index alone even when a file's timestamp is stale", async () => {
  const root = await repo();
  // 内容は同じで更新時刻だけ新しいファイル。git diff は index の stat を取り直して書き戻したがる。
  const later = new Date(Date.now() + 60_000);
  await utimes(join(root, "tracked.txt"), later, later);
  const before = await readFile(join(root, ".git", "index"));

  await readFileDiff(root, "tracked.txt");

  expect(Buffer.compare(await readFile(join(root, ".git", "index")), before)).toBe(0);
});

test("an untracked file with a very long path is still read as untracked", async () => {
  const root = await repo();
  const deep = join(root, ...Array.from({ length: 6 }, (_, index) => `${index}`.repeat(200)));
  await mkdir(deep, { recursive: true });
  await writeFile(join(deep, "fresh.txt"), "x\n");
  const path = relative(root, join(deep, "fresh.txt"));
  expect(path.length).toBeGreaterThan(1024);

  const { diff } = await readFileDiff(root, path);

  expect(diff).toContain("+x\n");
});

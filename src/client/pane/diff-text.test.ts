import { expect, test } from "bun:test";
import { diffView } from "./diff-text";

const HEADER = "diff --git a/a.ts b/a.ts\nindex 1111111..2222222 100644\n--- a/a.ts\n+++ b/a.ts\n";

test("context advances both sides, an addition only the new side, a deletion only the old side", () => {
  const { rows } = diffView(`${HEADER}@@ -10,3 +10,3 @@\n keep\n-old\n+new\n tail\n`);

  expect(rows.map((row) => [row.kind, row.gutter, row.text])).toEqual([
    ["hunk", "     ", "@@ -10,3 +10,3 @@"],
    ["context", "10 10", " keep"],
    ["del", "11   ", "-old"],
    ["add", "   11", "+new"],
    ["context", "12 12", " tail"],
  ]);
});

test("the file header before the first hunk is not shown", () => {
  const { rows } = diffView(`${HEADER}@@ -1 +1 @@\n-a\n+b\n`);

  expect(rows.map((row) => row.kind)).toEqual(["hunk", "del", "add"]);
});

test("a deleted line that looks like a file header is still a deleted line", () => {
  const { rows } = diffView("@@ -1,2 +1 @@\n--- a/x\n+++ b/x\n");

  expect(rows.map((row) => [row.kind, row.text])).toEqual([
    ["hunk", "@@ -1,2 +1 @@"],
    ["del", "--- a/x"],
    ["add", "+++ b/x"],
  ]);
});

test("every hunk restarts its numbers from its own header", () => {
  const { rows } = diffView("@@ -1 +1 @@\n-a\n+b\n@@ -40,2 +40,2 @@ function tail()\n x\n-y\n+z\n");

  expect(rows.filter((row) => row.kind === "hunk").map((row) => row.text)).toEqual([
    "@@ -1 +1 @@",
    "@@ -40,2 +40,2 @@ function tail()",
  ]);
  expect(rows.find((row) => row.text === " x")?.gutter).toBe("40 40");
});

test("a new file is all additions numbered from 1", () => {
  const view = diffView("--- /dev/null\n+++ b/n.ts\n@@ -0,0 +1,2 @@\n+x\n+y\n");

  expect(view.rows.map((row) => row.gutter)).toEqual(["   ", "  1", "  2"]);
  expect(view.additions).toBe(2);
  expect(view.deletions).toBe(0);
});

test("the gutter is as wide as the widest number so every row lines up", () => {
  const { rows } = diffView("@@ -98,2 +98,3 @@\n a\n-b\n+c\n+d\n");

  expect(rows.map((row) => row.gutter.length)).toEqual([7, 7, 7, 7, 7]);
  expect(rows.at(-1)?.gutter).toBe("    100");
});

test("a carriage return at the end of a line is not shown", () => {
  const { rows } = diffView("@@ -1 +1 @@\r\n-a\r\n+b\r\n");

  expect(rows.map((row) => row.text)).toEqual(["@@ -1 +1 @@", "-a", "+b"]);
});

test("a missing final newline is a note without a number", () => {
  const { rows } = diffView("@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+a\n");

  expect(rows[2]).toEqual({ kind: "note", gutter: "   ", text: "\\ No newline at end of file" });
});

test("an empty line inside a hunk is an empty context line", () => {
  const { rows } = diffView("@@ -1,3 +1,3 @@\n a\n\n c\n");

  expect(rows.map((row) => [row.kind, row.gutter])).toEqual([
    ["hunk", "   "],
    ["context", "1 1"],
    ["context", "2 2"],
    ["context", "3 3"],
  ]);
});

test("additions and deletions are counted over all hunks", () => {
  const view = diffView("@@ -1,2 +1,3 @@\n a\n-b\n+c\n+d\n@@ -9 +10 @@\n-x\n+y\n");

  expect([view.additions, view.deletions]).toEqual([3, 2]);
});

test("a diff without hunks has no rows", () => {
  expect(diffView("").rows).toEqual([]);
  expect(diffView(`${HEADER}Binary files a/a.ts and b/a.ts differ\n`).rows).toEqual([]);
  expect(diffView("diff --git a/x b/x\nold mode 100644\nnew mode 100755\n").rows).toEqual([]);
});

test("a combined diff of a conflicted file is dropped instead of misread", () => {
  expect(diffView("@@@ -1,2 -1,2 +1,3 @@@\n  a\n++b\n").rows).toEqual([]);
});

test("a second file header ends the hunk before it", () => {
  const { rows } = diffView(
    "@@ -1 +1 @@\n-a\n+b\ndiff --git a/x b/x\nindex 1..2\n--- a/x\n+++ b/x\n",
  );

  expect(rows.map((row) => row.kind)).toEqual(["hunk", "del", "add"]);
});

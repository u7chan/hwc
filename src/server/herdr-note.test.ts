import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ensureSystemPromptFile, HERDR_NOTE } from "./herdr-note";

let root = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hwc-herdr-note-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

test("writes the note into the state directory when there is no role prompt", async () => {
  const path = await ensureSystemPromptFile(root, null);

  expect(dirname(path)).toBe(join(root, "system-prompts"));
  expect(readFileSync(path, "utf8")).toBe(HERDR_NOTE);
  expect(statSync(path).mode & 0o777).toBe(0o600);
});

test("keeps the role prompt first and the note last", async () => {
  const role = join(root, "role.md");
  writeFileSync(role, "- 指摘だけを返す");

  const path = await ensureSystemPromptFile(root, role);

  expect(readFileSync(path, "utf8")).toBe("- 指摘だけを返す\n\n" + HERDR_NOTE);
});

test("keeps the note when the role prompt cannot be read", async () => {
  const path = await ensureSystemPromptFile(root, join(root, "missing.md"));

  expect(readFileSync(path, "utf8")).toBe(HERDR_NOTE);
});

test("points the same content at the same file", async () => {
  const role = join(root, "role.md");
  writeFileSync(role, "同じ指示");

  expect(await ensureSystemPromptFile(root, role)).toBe(await ensureSystemPromptFile(root, role));
});

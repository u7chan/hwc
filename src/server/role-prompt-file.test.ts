import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ensureRolePromptFile } from "./role-prompt-file";

let root = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hwc-role-prompt-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const PROMPT = "- コードは変更しない\n\t- 指摘だけを返す";

test("writes the prompt as it is into the state directory, readable by the owner only", () => {
  const path = ensureRolePromptFile(root, PROMPT);

  expect(dirname(path)).toBe(join(root, "role-prompts"));
  expect(readFileSync(path, "utf8")).toBe(PROMPT);
  expect(statSync(path).mode & 0o777).toBe(0o600);
});

test("keeps the file of a running agent when the role's prompt is edited", () => {
  const before = ensureRolePromptFile(root, PROMPT);
  const after = ensureRolePromptFile(root, "別の指示");

  expect(after).not.toBe(before);
  expect(readFileSync(before, "utf8")).toBe(PROMPT);
  expect(ensureRolePromptFile(root, PROMPT)).toBe(before);
});

// 指示が落ちたまま渡すより、渡さずに断る。呼び出し側は、書けなかったものとして扱う。
test("refuses to hand out a path whose file cannot be read back as the prompt", () => {
  const path = ensureRolePromptFile(root, PROMPT);
  rmSync(path);
  symlinkSync(join(root, "gone"), path);

  expect(() => ensureRolePromptFile(root, PROMPT)).toThrow();
});

test("refuses a path that already holds a different text", () => {
  const path = ensureRolePromptFile(root, PROMPT);
  rmSync(path);
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(ensureRolePromptFile(root, "別の指示"), path);

  expect(() => ensureRolePromptFile(root, PROMPT)).toThrow();
});

test("hands out the same file for a prompt that holds a lone surrogate, launch after launch", () => {
  const prompt = "x\ud800y";
  const first = ensureRolePromptFile(root, prompt);

  expect(ensureRolePromptFile(root, prompt)).toBe(first);
});

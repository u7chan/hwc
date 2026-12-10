import { expect, test } from "bun:test";
import { oneLine, TOOL_SUMMARY_MAX, toolSummaryOf, toolTargetOf } from "./tool-call";

test("a summary is one line and never longer than 200 code points", () => {
  expect(oneLine("a\n\n  b\tc\u0000", 10)).toBe("a b c");
  const summary = toolSummaryOf("Bash", { command: "😀".repeat(TOOL_SUMMARY_MAX + 50) });
  expect(Array.from(summary)).toHaveLength(TOOL_SUMMARY_MAX);
});

test("only the field named in the table becomes the summary", () => {
  expect(toolSummaryOf("Read", { file_path: "/work/a.ts", offset: 3 })).toBe("/work/a.ts");
  expect(toolSummaryOf("WebFetch", { url: "https://example.com", prompt: "secret" })).toBe(
    "https://example.com",
  );
  // 本文や差分を運ぶ欄と、表に無いツールは要約を持たない。
  expect(toolSummaryOf("Write", { content: "body" })).toBe("");
  expect(toolSummaryOf("Edit", { old_string: "x", new_string: "y" })).toBe("");
  expect(toolSummaryOf("mcp__hwc__delegate", { message: "body" })).toBe("");
  expect(toolSummaryOf("Bash", "not an object")).toBe("");
  // 表のキーは大文字小文字を区別しない。
  expect(toolSummaryOf("bash", { command: "ls" })).toBe("ls");
  expect(toolSummaryOf("WEBFETCH", { url: "https://example.com" })).toBe("https://example.com");
  expect(toolSummaryOf("mcp__other__Read", { file_path: "/work/a.ts" })).toBe("");
});

test("a search shows its pattern and a sub-agent its description in the summary", () => {
  expect(toolSummaryOf("Grep", { pattern: "TODO", path: "/work" })).toBe("TODO");
  expect(toolSummaryOf("Glob", { pattern: "**/*.ts" })).toBe("**/*.ts");
  expect(toolSummaryOf("Task", { description: "調査", prompt: "secret" })).toBe("調査");
  expect(toolSummaryOf("Agent", { description: "調査", prompt: "secret" })).toBe("調査");
  // Bash は description があっても command を出す。
  expect(toolSummaryOf("Bash", { command: "ls", description: "一覧" })).toBe("ls");
});

test("the activity target takes the base name of a path and never the search pattern", () => {
  expect(toolTargetOf("Read", { file_path: "/work/src/a.ts" })).toBe("a.ts");
  expect(toolTargetOf("grep", { pattern: "secret", path: "/work/src" })).toBe("src");
  expect(toolTargetOf("Grep", { pattern: "secret" })).toBe("");
  expect(toolTargetOf("Glob", { path: ".." })).toBe("");
  expect(toolTargetOf("Bash", { command: "rm -rf /", description: "clean up" })).toBe("clean up");
  // task は agent の旧名。
  expect(toolTargetOf("Task", { description: "research" })).toBe("research");
});

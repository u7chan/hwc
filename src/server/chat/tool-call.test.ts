import { expect, test } from "bun:test";
import {
  oneLine,
  TOOL_SUMMARY_MAX,
  toolDisplayName,
  toolSummaryOf,
  toolTargetOf,
} from "./tool-call";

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

test("a tool whose CLIs name the field differently takes the first one that is set", () => {
  // Pi の read / edit / write は path、Claude は file_path。同じ行で引く。
  expect(toolSummaryOf("read", { path: "docs/a.md", offset: 1 })).toBe("docs/a.md");
  expect(toolSummaryOf("Edit", { path: "docs/a.md", edits: [{ oldText: "x" }] })).toBe("docs/a.md");
  expect(toolSummaryOf("write", { path: "docs/a.md", content: "body" })).toBe("docs/a.md");
  expect(toolSummaryOf("Read", { file_path: "/work/a.ts", path: "ignored" })).toBe("/work/a.ts");
  expect(toolSummaryOf("Read", { file_path: "", path: "docs/a.md" })).toBe("docs/a.md");
  // 活動帯の対象は Claude の欄のまま。Pi の path は拾わない。
  expect(toolTargetOf("read", { path: "docs/a.md" })).toBe("");
});

test("Pi's own tools show the field that names what they touched, and never a body", () => {
  expect(toolSummaryOf("exec_command", { cmd: "git status", workdir: "/work" })).toBe("git status");
  expect(toolSummaryOf("bash", { command: "ls", timeout: 5 })).toBe("ls");
  expect(toolSummaryOf("fetch_content", { url: "https://example.com", prompt: "secret" })).toBe(
    "https://example.com",
  );
  expect(toolSummaryOf("find", { pattern: "*.ts", path: "src" })).toBe("*.ts");
  expect(toolSummaryOf("ls", { path: "src" })).toBe("src");
  expect(toolSummaryOf("view_image", { path: "shot.png" })).toBe("shot.png");
  expect(toolSummaryOf("apply_patch", { input: "*** Begin Patch" })).toBe("");
  expect(toolSummaryOf("exec", { code: "secret" })).toBe("");
});

test("a code tool shows the command it runs inside, not the code", () => {
  const run = (code: string) => toolSummaryOf("exec", { code });
  expect(
    run('const r = await tools.exec_command({ cmd: "git status", max_output_tokens: 1 });'),
  ).toBe("git status");
  expect(run("await tools.exec_command({ max_output_tokens: 1, cmd: 'ls -la' })")).toBe("ls -la");
  expect(run("await tools.exec_command({ cmd: `cat ${base}/${f}` })")).toBe("cat ${base}/${f}");
  expect(run('await tools.exec_command({ cmd: "echo \\"hi\\"\\nls" })')).toBe('echo "hi" ls');
  // 最初に呼ぶ exec_command だけを出す。
  expect(
    run('await tools.exec_command({ cmd: "a" }); await tools.exec_command({ cmd: "b" });'),
  ).toBe("a");
  expect(toolSummaryOf("codemode", { code: 'tools.exec_command({ cmd: "pwd" })' })).toBe("pwd");
  expect(Array.from(run(`tools.exec_command({ cmd: "${"😀".repeat(300)}" })`))).toHaveLength(
    TOOL_SUMMARY_MAX,
  );
});

test("a code tool without a readable command names the tools it calls", () => {
  const run = (code: string) => toolSummaryOf("exec", { code });
  expect(run("const r = await tools.mcp__hwc({ tool: 'list_roles' }); text(r);")).toBe("mcp__hwc");
  expect(
    run("await tools.apply_patch({}); await tools.view_image({}); await tools.apply_patch({})"),
  ).toBe("apply_patch, view_image");
  expect(run("const cmd = 'ls'; await tools.exec_command({ cmd });")).toBe("exec_command");
  expect(run("text(ALL_TOOLS.map((tool) => tool.name).join('\\n'));")).toBe("");
  expect(toolSummaryOf("exec", { code: 3 })).toBe("");
  expect(toolSummaryOf("exec", {})).toBe("");
});

test("an MCP tool folds to server: tool and anything else keeps its name", () => {
  expect(toolDisplayName("mcp__hwc__delegate")).toBe("hwc: delegate");
  expect(toolDisplayName("mcp__a__b__c")).toBe("a: b__c");
  expect(toolDisplayName("codemode")).toBe("codemode");
  expect(toolDisplayName("mcp__broken")).toBe("mcp__broken");
  expect(Array.from(toolDisplayName("x".repeat(300)))).toHaveLength(100);
});

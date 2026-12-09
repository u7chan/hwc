import { expect, test } from "bun:test";
import { agentLineBytes, codexArgs, codexModelArgs, MAX_AGENT_LINE_BYTES } from "./codex-launch";
import { herdrNoteText } from "./herdr-note";

const BASE = { reply: [], autoReview: false, extra: [], role: null };

test("the Herdr note rides in developer_instructions, and nothing else is added without a request", () => {
  const args = codexArgs(BASE);

  expect(args).toEqual([
    "--no-daemon",
    "--config",
    "check_for_update_on_startup=false",
    "--config",
    expect.stringMatching(/^developer_instructions="You are running inside a Herdr pane/),
  ]);
});

test("a role comes before the note in the same developer_instructions", () => {
  const entry = codexArgs({ ...BASE, role: "根拠を返す。" })[4] ?? "";

  expect(Bun.TOML.parse(entry)).toEqual({
    developer_instructions: herdrNoteText("根拠を返す。", false),
  });
  expect(
    (Bun.TOML.parse(entry) as { developer_instructions: string }).developer_instructions,
  ).toMatch(/^根拠を返す。\n\nYou are running inside a Herdr pane/);
});

test("puts the return MCP after the note, then auto review, then the caller's own arguments", () => {
  const args = codexArgs({
    reply: ["--config", "mcp_servers.hwc.url=x"],
    autoReview: true,
    extra: ["--model", "gpt-6-luna"],
    role: null,
  });

  expect(args.slice(5)).toEqual([
    "--config",
    "mcp_servers.hwc.url=x",
    "--approve-for-me",
    "--model",
    "gpt-6-luna",
  ]);
});

test("measures the line in UTF-8 bytes, with the separator and quotes of each argument", () => {
  expect(agentLineBytes("codex", [])).toBe(5);
  expect(agentLineBytes("codex", ["abc"])).toBe(5 + 3 + 3);
  expect(agentLineBytes("codex", ["あ"])).toBe(5 + 3 + 3);
});

test("counts a single quote as the four characters the shell needs to write it", () => {
  expect(agentLineBytes("codex", ["a'b"])).toBe(5 + 3 + 3 + 3);
});

test("the model goes by --model, and an effort by a TOML string in --config", () => {
  expect(codexModelArgs({ id: "gpt-6-luna" }, null)).toEqual(["--model", "gpt-6-luna"]);
  expect(codexModelArgs({ id: "gpt-6-luna" }, "high")).toEqual([
    "--model",
    "gpt-6-luna",
    "--config",
    'model_reasoning_effort="high"',
  ]);
});

test("the note, the return MCP and a model and effort fit the line, with room left for a role", () => {
  const args = codexArgs({
    reply: ["--config", 'mcp_servers.hwc.url="http://[::1]:65535/mcp"'],
    autoReview: true,
    extra: ["--model", "gpt-6.2-astra", "--config", 'model_reasoning_effort="xhigh"'],
    role: null,
  });

  expect(MAX_AGENT_LINE_BYTES - agentLineBytes("codex", args)).toBeGreaterThan(1_000);
});

import { expect, test } from "bun:test";
import {
  AGENT_KINDS,
  claudeModelName,
  DELEGATION_AGENTS,
  MCP_CALLER_AGENTS,
  isAgentKind,
  isClaudeAlias,
  modelLabel,
  reportsSessionOnStart,
  supportsAgentSkills,
  supportsChat,
  supportsDelegation,
  supportsMcpCaller,
  supportsModelSelection,
} from "./agents";

test("作成ダイアログは Claude、Codex、Antigravity、OpenCode の順に並べ、Pi は最後にする", () => {
  expect(AGENT_KINDS).toEqual(["claude", "codex", "agy", "opencode", "pi"]);
});

test("Claude のエイリアスは family 名だけにする", () => {
  expect(claudeModelName("opus")).toBe("Opus");
  expect(claudeModelName("fable")).toBe("Fable");
  expect(isClaudeAlias("opus")).toBe(true);
});

test("Claude のモデル id は family と版の表示名にする", () => {
  expect(claudeModelName("claude-opus-5-5")).toBe("Opus 5.5");
  expect(claudeModelName("claude-sonnet-5-5")).toBe("Sonnet 5.5");
  expect(claudeModelName("claude-haiku-5-5")).toBe("Haiku 5.5");
  expect(claudeModelName("claude-fable-5-2")).toBe("Fable 5.2");
  expect(isClaudeAlias("claude-opus-5-5")).toBe(false);
});

test("日付つきの id は日付を表示名に含めない", () => {
  expect(claudeModelName("claude-opus-4-1-20250805")).toBe("Opus 4.1");
});

test("読めない id は、そのまま返す", () => {
  // 日付を minor と読んで `Opus 4.20250514` にしない。
  expect(claudeModelName("claude-opus-4-20250514")).toBe("claude-opus-4-20250514");
  expect(claudeModelName("claude-3-5-sonnet-20241022")).toBe("claude-3-5-sonnet-20241022");
  expect(claudeModelName("claude-opus-5-5[1m]")).toBe("claude-opus-5-5[1m]");
  expect(claudeModelName("deepseek-v4-flash")).toBe("deepseek-v4-flash");
  expect(claudeModelName("<synthetic>")).toBe("<synthetic>");
});

test("モデルのラベルは Claude を表示名にし、Codex / OpenCode は provider を落とし、Pi は残す", () => {
  expect(modelLabel("claude", { provider: "claude", id: "sonnet" })).toBe("Sonnet");
  expect(
    modelLabel(
      "claude",
      { provider: "claude", id: "sonnet" },
      {
        "claude/sonnet": "Sonnet 5.5",
      },
    ),
  ).toBe("Sonnet 5.5");
  expect(
    modelLabel(
      "claude",
      { provider: "claude", id: "opus" },
      {
        "claude/sonnet": "Sonnet 5.5",
      },
    ),
  ).toBe("Opus");
  expect(modelLabel("pi", { provider: "opencode-go", id: "model-a" })).toBe("opencode-go/model-a");
  expect(modelLabel("codex", { provider: "openai", id: "gpt-x" })).toBe("gpt-x");
  expect(modelLabel("opencode", { provider: "opencode-go", id: "beam-free" })).toBe("beam-free");
});

test("Antigravity はモデルを選んで起動でき、会話を読めるが、スキルは扱わない", () => {
  expect(isAgentKind("agy")).toBe(true);
  expect(supportsModelSelection("agy")).toBe(true);
  expect(supportsChat("agy")).toBe(true);
  expect(supportsAgentSkills("agy")).toBe(false);
  expect(supportsAgentSkills("claude")).toBe(true);
});

test("会話の在り処を起動時に報告しないのは Antigravity と Codex", () => {
  for (const agent of ["pi", "claude", "opencode"]) {
    expect(reportsSessionOnStart(agent)).toBe(true);
  }
  // agy は最初のプロンプト、codex は最初のターンが終わるまで報告しない。
  expect(reportsSessionOnStart("agy")).toBe(false);
  expect(reportsSessionOnStart("codex")).toBe(false);
  expect(reportsSessionOnStart("vim")).toBe(false);
});

test("Antigravity のモデルは provider を落として id だけで表示する", () => {
  expect(modelLabel("agy", { provider: "agy", id: "gemini-4-neon" })).toBe("gemini-4-neon");
});

test("委譲でき、委譲ロールの提供元と子になれるのは Claude・Antigravity・Pi", () => {
  expect(DELEGATION_AGENTS).toEqual(["claude", "agy", "pi"]);
  expect(supportsDelegation("claude")).toBe(true);
  expect(supportsDelegation("agy")).toBe(true);
  expect(supportsDelegation("pi")).toBe(true);
  expect(supportsDelegation("codex")).toBe(false);
  expect(supportsDelegation("opencode")).toBe(false);
});

test("hwc の MCP で委譲と起動を始められるのは Claude・Antigravity・Pi だけで、子の一覧とは別に持つ", () => {
  expect(MCP_CALLER_AGENTS).toEqual(["claude", "agy", "pi"]);
  for (const agent of MCP_CALLER_AGENTS) expect(supportsMcpCaller(agent)).toBe(true);
  for (const agent of ["codex", "opencode", "vim", null, undefined])
    expect(supportsMcpCaller(agent)).toBe(false);
  expect(supportsDelegation("vim")).toBe(false);
  expect(supportsDelegation(null)).toBe(false);
});

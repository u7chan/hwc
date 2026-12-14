import { expect, test } from "bun:test";
import { parseLaunchResult } from "./launch-notice";

const parse = (value: unknown) => parseLaunchResult(JSON.stringify(value));

test("ロールで起動した結果を、構成つきで読む", () => {
  expect(
    parse({
      launched: true,
      target: "w1:p6",
      agent: "claude",
      role: "レビュー",
      model: { provider: "claude", id: "opus" },
      effort: "high",
    }),
  ).toEqual({
    launched: true,
    agent: "claude",
    role: "レビュー",
    requested: null,
    model: { provider: "claude", id: "opus" },
    effort: "high",
  });
});

test("Antigravity のロール起動結果も構成つきで読む", () => {
  expect(
    parse({
      launched: true,
      target: "w1:p7",
      agent: "agy",
      role: "レビュー",
      model: { provider: "agy", id: "gemini-4-neon" },
      effort: "high",
    }),
  ).toEqual({
    launched: true,
    agent: "agy",
    role: "レビュー",
    requested: null,
    model: { provider: "agy", id: "gemini-4-neon" },
    effort: "high",
  });
});

test("ロールを使わない起動は、求めた名前を残す", () => {
  expect(
    parse({
      launched: true,
      agent: "pi",
      role: null,
      model: null,
      effort: null,
      requested: "設計",
      note: "…",
    }),
  ).toEqual({
    launched: true,
    agent: "pi",
    role: null,
    requested: "設計",
    model: null,
    effort: null,
  });
});

test.each(["codex", "opencode"])("%s のロール起動結果も構成つきで読む", (agent) => {
  expect(
    parse({
      launched: true,
      target: "w1:p8",
      agent,
      role: "調査",
      model: { provider: "openai", id: "gpt-6-luna" },
      effort: "high",
    }),
  ).toEqual({
    launched: true,
    agent,
    role: "調査",
    requested: null,
    model: { provider: "openai", id: "gpt-6-luna" },
    effort: "high",
  });
});

test("起動しなかった結果は、code と理由を読む", () => {
  expect(parse({ launched: false, code: "rejected", message: "作っていません。" })).toEqual({
    launched: false,
    code: "rejected",
    message: "作っていません。",
  });
});

test("role を持たない記録と、形の違う本文は読まない", () => {
  expect(parse({ launched: true, target: "w1:p6", agent: "claude" })).toBeNull();
  expect(parse({ launched: true, agent: "vim", role: null })).toBeNull();
  expect(parse({ launched: true, agent: "claude", role: 1 })).toBeNull();
  expect(parse({ launched: false, code: "rejected" })).toBeNull();
  expect(parse({ sent: true })).toBeNull();
  expect(parseLaunchResult("The user doesn't want to proceed")).toBeNull();
});

test("接続先を使った起動は、接続先の名前も読む", () => {
  expect(
    parse({
      launched: true,
      agent: "claude",
      role: "実装",
      endpoint: "テスト接続先",
      model: { provider: "claude", id: "beam-code" },
      effort: null,
    }),
  ).toMatchObject({ endpoint: "テスト接続先" });
});

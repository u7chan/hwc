import { describe, expect, test } from "bun:test";
import { type DelegateRole, presetRole, presetRoles } from "../shared/delegate-roles";
import { isDuplicateRoleName, roleSummary } from "./delegate-roles";

const REVIEW: DelegateRole = {
  ...presetRole("レビュー"),
  model: { provider: "claude", id: "opus" },
  effort: "high",
  prompt: "コードは変更せず、指摘だけを返してください。",
};

describe("一覧の 2 行目", () => {
  test("モデルが既定のときは、エージェント画面の既定を括弧で見せ、その effort を札にする", () => {
    const defaults = { claude: { model: { provider: "claude", id: "sonnet" }, effort: "medium" } };
    expect(roleSummary(presetRole("実装"), defaults, { "claude/sonnet": "Sonnet" })).toEqual({
      text: "Claude · 既定（Sonnet）",
      effort: "medium",
    });
  });

  test("エージェント画面に既定が無ければ、CLI の既定と出す", () => {
    const research: DelegateRole = { ...presetRole("実装"), name: "調査", provider: "pi" };
    expect(roleSummary(research, {}, null)).toEqual({
      text: "Pi · 既定（CLI の既定）",
      effort: null,
    });
  });

  test("モデルを指定したロールは、そのモデルと effort を出し、プロンプトがあれば添える", () => {
    expect(roleSummary(REVIEW, {}, { "claude/opus": "Opus" })).toEqual({
      text: "Claude · Opus · プロンプトあり",
      effort: "high",
    });
  });
});

describe("名前の重複", () => {
  test("ほかのロールと同じ名前は重複とみなす。前後の空白は落として比べる", () => {
    expect(isDuplicateRoleName(presetRoles(), " レビュー ", null)).toBe(true);
  });

  test("編集中のロール自身の名前は重複としない", () => {
    expect(isDuplicateRoleName(presetRoles(), "レビュー", "レビュー")).toBe(false);
  });
});

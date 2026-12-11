import { describe, expect, test } from "bun:test";
import type { PaneState } from "../server/herdr/state";
import {
  effortChoicesNote,
  effortFailureNotice,
  effortSwitchBlockReason,
  toEffortChoices,
} from "./effort-switch";

const pane = (overrides: Partial<PaneState>): PaneState =>
  ({ agent: "pi", chat: true, agentStatus: "idle", ...overrides }) as PaneState;

describe("effortSwitchBlockReason", () => {
  test.each(["pi", "opencode"] as const)("an idle or finished %s pane can be switched", (agent) => {
    expect(effortSwitchBlockReason(pane({ agent, agentStatus: "idle" }))).toBeNull();
    expect(effortSwitchBlockReason(pane({ agent, agentStatus: "done" }))).toBeNull();
  });

  test("a running reply is not interrupted by a switch", () => {
    expect(effortSwitchBlockReason(pane({ agentStatus: "working" }))).toBe("実行中は使えません");
  });

  test("a pane waiting for an answer is left to the answer", () => {
    expect(effortSwitchBlockReason(pane({ agentStatus: "blocked" }))).toBe(
      "応答待ちの間は使えません",
    );
  });

  test("a status that cannot be read is not guessed at", () => {
    expect(effortSwitchBlockReason(pane({ agentStatus: "unknown" }))).toBe("状態を確認できません");
  });

  // Claude はモデルと一緒に切り替える口を持つ。Codex は変更口がピッカーだけ。
  test.each([
    ["Claude", { agent: "claude" as const }],
    ["Codex", { agent: "codex" as const }],
    ["Antigravity", { agent: "agy" as const }],
    ["a shell", { agent: null }],
    ["a pane whose conversation cannot be read", { chat: false }],
  ])("%s cannot be switched this way", (_, overrides) => {
    expect(effortSwitchBlockReason(pane(overrides))).toBe("このペインでは使えません");
  });
});

describe("toEffortChoices", () => {
  const model = { provider: "example", id: "model-a" };

  test("reads the model, the current effort and the candidates", () => {
    expect(toEffortChoices({ model, effort: "low", efforts: ["low", "high"] })).toEqual({
      model,
      effort: "low",
      efforts: ["low", "high"],
    });
  });

  test("keeps a missing current effort as null", () => {
    expect(toEffortChoices({ model, effort: null, efforts: ["low"] })?.effort).toBeNull();
  });

  test("keeps a model with no candidates, which does not take an effort", () => {
    expect(toEffortChoices({ model, effort: null, efforts: [] })?.efforts).toEqual([]);
  });

  test("drops duplicate candidates", () => {
    expect(
      toEffortChoices({ model, effort: "low", efforts: ["low", "low", "high"] })?.efforts,
    ).toEqual(["low", "high"]);
  });

  test.each([
    ["not an object", null],
    ["no model", { effort: "low", efforts: ["low"] }],
    ["a model without a provider", { model: { id: "model-a" }, effort: "low", efforts: ["low"] }],
    ["an effort that is not a string", { model, effort: 1, efforts: ["low"] }],
    ["candidates that are not a list", { model, effort: "low", efforts: "low" }],
    ["a candidate that is not an effort", { model, effort: "low", efforts: ["low", ""] }],
  ])("rejects %s", (_, value) => {
    expect(toEffortChoices(value)).toBeNull();
  });
});

describe("effortChoicesNote", () => {
  test("explains that a conversation without its first message cannot be switched yet", () => {
    expect(effortChoicesNote(409)).toContain("最初の発言");
  });

  test.each([0, 400, 502])("%i is a plain failure to read", (status) => {
    expect(effortChoicesNote(status)).toBe("エフォートを取得できませんでした。");
  });
});

describe("effortFailureNotice", () => {
  test("asks to choose again when the effort is not offered", () => {
    expect(effortFailureNotice(400, "effort_not_available")).toBe(
      "選んだ内容は使えません。選び直してください。",
    );
  });

  // 下書きを消すのは端末での操作で、hwc からは消せない。
  test("tells the user to clear the terminal input when it holds text", () => {
    expect(effortFailureNotice(409, "input_not_empty")).toBe(
      "端末の入力欄に文字が残っています。消してから、もう一度お試しください。",
    );
  });

  // 候補はダイアログを開いたときのモデルのもの。別のモデルへ書くと、モデルまで戻してしまう。
  test("asks to reopen the dialog when the model changed under it", () => {
    expect(effortFailureNotice(409, "model_changed")).toBe(
      "モデルが変わっていました。開き直してから、もう一度お試しください。",
    );
  });

  // 何も送っていないので、「端末で確かめる」とは言わない。
  test("says nothing was started when the request took too long to begin", () => {
    expect(effortFailureNotice(502, "start_too_late")).toBe(
      "時間がかかり、切り替えを始められませんでした。もう一度お試しください。",
    );
  });

  // 確かめる前の失敗で、何も送っていない。送ったあとの失敗（確認不能）とは案内を分ける。
  test.each(["herdr_unavailable", "screen_unreadable"])(
    "says nothing was started when the state or screen could not be read (%s)",
    (error) => {
      expect(effortFailureNotice(502, error)).toBe(
        "状態を確認できず、切り替えを始めていません。もう一度お試しください。",
      );
    },
  );

  test.each(["not_idle", "in_progress", null])(
    "a conflict (%s) is retried after the reply",
    (error) => {
      expect(effortFailureNotice(409, error)).toBe(
        "今は切り替えられません。応答が終わってから、もう一度お試しください。",
      );
    },
  );

  test.each([502, 0])("%i asks to check in the terminal", (status) => {
    expect(effortFailureNotice(status, "switch_unconfirmed")).toBe(
      "切り替えを確認できませんでした。端末で確かめてください。",
    );
  });
});

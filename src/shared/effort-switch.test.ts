import { describe, expect, test } from "bun:test";
import { parseEffortSwitchRequest, supportsEffortSwitch, thinkingCommand } from "./effort-switch";

describe("supportsEffortSwitch", () => {
  test.each(["pi", "opencode"])("%s can switch its effort alone", (agent) => {
    expect(supportsEffortSwitch(agent)).toBe(true);
  });

  // Claude はモデルと一緒に切り替える口を持ち、Codex は変更口がピッカーだけ、
  // Antigravity は段階がモデル ID の接尾辞になる。
  test.each(["claude", "codex", "agy", null, undefined])("%s cannot", (agent) => {
    expect(supportsEffortSwitch(agent)).toBe(false);
  });
});

describe("parseEffortSwitchRequest", () => {
  test("takes an effort word", () => {
    expect(parseEffortSwitchRequest({ effort: "xhigh" })).toEqual({ effort: "xhigh" });
  });

  test("keeps only the effort", () => {
    expect(parseEffortSwitchRequest({ effort: "low", model: { id: "x" } })).toEqual({
      effort: "low",
    });
  });

  // OpenCode の variant は小文字の単語とは限らない。コマンドに混ぜないので、候補との照合に任せる。
  test("takes an effort that is not a single lower case word", () => {
    expect(parseEffortSwitchRequest({ effort: "deep review" })).toEqual({ effort: "deep review" });
  });

  test.each([
    ["not an object", null],
    ["an array", []],
    ["no effort", {}],
    ["a number", { effort: 1 }],
    ["an empty word", { effort: "" }],
    ["a newline that would submit a second line", { effort: "low\n/quit" }],
    ["a control character", { effort: "low\u0003" }],
  ])("rejects %s", (_, body) => {
    expect(parseEffortSwitchRequest(body)).toBeNull();
  });
});

describe("thinkingCommand", () => {
  test("builds the slash command Pi runs without opening its picker", () => {
    expect(thinkingCommand("high")).toBe("/thinking high");
  });

  test.each([
    ["a space that would append arguments", "low high"],
    ["a leading slash", "/quit"],
    ["upper case", "High"],
    ["an empty word", ""],
    ["too long", "a".repeat(17)],
  ])("builds nothing for %s", (_, effort) => {
    expect(thinkingCommand(effort)).toBeNull();
  });
});

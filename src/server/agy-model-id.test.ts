import { expect, test } from "bun:test";
import { joinAgyModelId, splitAgyModelId } from "./agy-model-id";

test.each([
  ["gemini-4-neon-xhigh", "gemini-4-neon", "xhigh"],
  ["gemini-3.8-flash-low", "gemini-3.8-flash", "low"],
  ["claude-opus-5-5-medium", "claude-opus-5-5", "medium"],
  ["gpt-oss-120b-high", "gpt-oss-120b", "high"],
])("%s is the model %s at the effort %s", (id, model, effort) => {
  expect(splitAgyModelId(id)).toEqual({ model, effort });
  expect(joinAgyModelId(model, effort)).toBe(id);
});

test.each([
  // コードネームの接尾辞は段階ではない。
  "gemini-pro-orchestrator-neon",
  "gemini-pro-orchestrator",
  // 段階だけの id は、model が空になるので分けない。
  "high",
  "-low",
])("%s has no effort to split off", (id) => {
  expect(splitAgyModelId(id)).toEqual({ model: id, effort: null });
  expect(joinAgyModelId(id, null)).toBe(id);
});

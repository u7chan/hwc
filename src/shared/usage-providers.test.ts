import { expect, test } from "bun:test";
import { isUsageAgent, parseUsageProviders, USAGE_AGENTS } from "./usage-providers";

const allOn = { claude: true, codex: true, agy: true, opencode: true };

test("every provider is shown until it is turned off", () => {
  expect(parseUsageProviders({})).toEqual(allOn);
  expect(parseUsageProviders(null)).toEqual(allOn);
  expect(parseUsageProviders([false, false])).toEqual(allOn);
});

test("only an explicit false turns a provider off", () => {
  expect(parseUsageProviders({ codex: false })).toEqual({ ...allOn, codex: false });
  expect(parseUsageProviders({ codex: "off", claude: 0, agy: null })).toEqual(allOn);
});

test("unknown providers are dropped", () => {
  expect(parseUsageProviders({ pi: false, gemini: false })).toEqual(allOn);
});

test("providers are listed as Claude, Codex, Antigravity, OpenCode", () => {
  expect(USAGE_AGENTS).toEqual(["claude", "codex", "agy", "opencode"]);
});

test("Pi has no usage to show", () => {
  expect(USAGE_AGENTS).not.toContain("pi");
  expect(isUsageAgent("pi")).toBe(false);
  expect(isUsageAgent("opencode")).toBe(true);
});

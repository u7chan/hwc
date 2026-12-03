import { expect, test } from "bun:test";
import {
  dummyUsage,
  remainingText,
  usageName,
  usageSettingsLock,
  visibleUsage,
  windowFill,
  windowLabel,
  windowLevel,
  windowNote,
  windowTip,
  type UsageWindow,
} from "./usage";

const NOW = 1_700_000_000_000;
const minutes = (count: number) => NOW + count * 60_000;
const limited = (percent: number, resetsAt = minutes(60)): UsageWindow => ({
  kind: "limited",
  percent,
  resetsAt,
});

test("the bar turns amber from 70% and red from 90%", () => {
  expect(windowLevel(limited(69))).toBe("ok");
  expect(windowLevel(limited(70))).toBe("warn");
  expect(windowLevel(limited(89))).toBe("warn");
  expect(windowLevel(limited(90))).toBe("crit");
});

test("a window the account does not have is its own level, not an empty bar", () => {
  expect(windowLevel({ kind: "unlimited" })).toBe("unlimited");
  expect(windowFill({ kind: "unlimited" })).toBe(0);
});

test("the fill never leaves the track", () => {
  expect(windowFill(limited(-5))).toBe(0);
  expect(windowFill(limited(62))).toBe(62);
  expect(windowFill(limited(130))).toBe(100);
});

test("the label says the number, and says the limit is reached only once it is", () => {
  expect(windowLabel(limited(62))).toEqual({ value: "62", unit: "%" });
  expect(windowLabel(limited(0))).toEqual({ value: "0", unit: "%" });
  expect(windowLabel(limited(100))).toEqual({ value: "上限", unit: "" });
  expect(windowLabel({ kind: "unlimited" })).toEqual({ value: "なし", unit: "" });
});

test("a fraction never makes the number cross a boundary the bar has not crossed", () => {
  expect(windowLabel(limited(61.6))).toEqual({ value: "61", unit: "%" });
  expect(windowLabel(limited(89.6))).toEqual({ value: "89", unit: "%" });
  expect(windowLevel(limited(89.6))).toBe("warn");
  expect(windowLabel(limited(99.6))).toEqual({ value: "99", unit: "%" });
  expect(windowFill(limited(99.6))).toBe(99.6);
});

test("the remaining time is spelled in the two largest units that apply", () => {
  expect(remainingText(minutes(38), NOW)).toBe("あと 38分");
  expect(remainingText(minutes(60), NOW)).toBe("あと 1時間");
  expect(remainingText(minutes(134), NOW)).toBe("あと 2時間14分");
  expect(remainingText(minutes(24 * 60), NOW)).toBe("あと 1日");
  expect(remainingText(minutes(4 * 24 * 60 + 6 * 60), NOW)).toBe("あと 4日6時間");
});

test("a few seconds left rounds up to a minute and a past reset reads zero", () => {
  expect(remainingText(NOW + 30_000, NOW)).toBe("あと 1分");
  expect(remainingText(NOW - 5_000, NOW)).toBe("あと 0分");
});

test("the tip names the window and when it resets, or why it has nothing to say", () => {
  expect(windowTip("5 時間", limited(62, minutes(134)), NOW)).toBe(
    "5 時間：あと 2時間14分でリセット",
  );
  expect(windowTip("5 時間", { kind: "unlimited" }, NOW)).toBe("5 時間：上限なし");
  expect(windowTip("週", null, NOW)).toBe("週：取得できません");
});

test("the note under a bar only talks about the reset when there is one", () => {
  expect(windowNote(limited(62, minutes(134)), NOW)).toBe("あと 2時間14分");
  expect(windowNote({ kind: "unlimited" }, NOW)).toBe("上限なし");
  expect(windowNote(null, NOW)).toBe("取得できません");
});

test("OpenCode is named by the plan that is metered", () => {
  expect(usageName("opencode")).toBe("OpenCode Go");
  expect(usageName("claude")).toBe("Claude");
  expect(usageName("agy")).toBe("Antigravity");
});

test("a provider that is turned off leaves the footer, and the rest keep their order", () => {
  const all = dummyUsage(NOW);
  const enabled = { claude: true, codex: false, opencode: true, agy: true };
  expect(visibleUsage(all, enabled).map((usage) => usage.agent)).toEqual(
    all.map((usage) => usage.agent).filter((agent) => agent !== "codex"),
  );
});

test("nothing is shown while the settings are unread, and nothing when every provider is off", () => {
  const all = dummyUsage(NOW);
  expect(visibleUsage(all, null)).toEqual([]);
  expect(visibleUsage(all, { claude: false, codex: false, opencode: false, agy: false })).toEqual(
    [],
  );
});

test("the switches stay locked until the result can be seen in the state", () => {
  const providers = { claude: true, codex: true, opencode: true, agy: true };
  expect(usageSettingsLock(providers, true, false)).toBeNull();
  expect(usageSettingsLock(providers, true, true)).toBe("saving");
  // 保存は通っても、SSE が切れている間は反映を受け取れない。
  expect(usageSettingsLock(providers, false, false)).toBe("offline");
  expect(usageSettingsLock(null, true, false)).toBe("unread");
  expect(usageSettingsLock(null, false, true)).toBe("unread");
});

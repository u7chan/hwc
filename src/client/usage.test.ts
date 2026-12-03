import { expect, test } from "bun:test";
import type { ProviderUsage, UsageWindow } from "../shared/usage";
import {
  fetchedText,
  oldestFetch,
  remainingText,
  usageDim,
  usageName,
  usageSettingsLock,
  usageWindows,
  visibleUsage,
  windowFill,
  windowLabel,
  windowLevel,
  windowNote,
  windowTip,
} from "./usage";

const NOW = 1_700_000_000_000;
const minutes = (count: number) => NOW + count * 60_000;
const limited = (percent: number, resetsAt: number | null = minutes(60)): UsageWindow => ({
  kind: "limited",
  percent,
  resetsAt,
});
const UNLIMITED: UsageWindow = { kind: "unlimited" };
const read = (
  agent: ProviderUsage["agent"],
  options: {
    failed?: boolean;
    fetchedAt?: number;
    fiveHour?: UsageWindow;
    week?: UsageWindow;
  } = {},
): ProviderUsage => ({
  agent,
  failed: options.failed ?? false,
  reading: {
    fiveHour: options.fiveHour ?? limited(10),
    week: options.week ?? limited(20),
    fetchedAt: options.fetchedAt ?? NOW,
  },
});
const unread = (agent: ProviderUsage["agent"]): ProviderUsage => ({
  agent,
  failed: true,
  reading: null,
});
const ALL = [read("claude"), read("codex"), read("agy"), read("opencode")];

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

test("a window whose reset time could not be read says so instead of inventing one", () => {
  const unknown = limited(40, null);
  expect(windowNote(unknown, NOW)).toBe("リセット時刻は不明");
  expect(windowTip("週", unknown, NOW)).toBe("週：リセット時刻は不明");
  expect(windowLabel(unknown)).toEqual({ value: "40", unit: "%" });
});

test("OpenCode is named by the plan that is metered", () => {
  expect(usageName("opencode")).toBe("OpenCode Go");
  expect(usageName("claude")).toBe("Claude");
  expect(usageName("agy")).toBe("Antigravity");
});

test("a provider that is turned off leaves the footer, and the rest keep their order", () => {
  const enabled = { claude: true, codex: false, opencode: true, agy: true };
  expect(visibleUsage(ALL, enabled).map((usage) => usage.agent)).toEqual([
    "claude",
    "agy",
    "opencode",
  ]);
});

test("nothing is shown while the settings are unread, and nothing when every provider is off", () => {
  expect(visibleUsage(ALL, null)).toEqual([]);
  expect(visibleUsage(ALL, { claude: false, codex: false, opencode: false, agy: false })).toEqual(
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

test("a window past its reset time is shown as unread, not as the value from before the reset", () => {
  const usage = read("claude", { fiveHour: limited(95, minutes(-1)), week: limited(20) });
  const [fiveHour, week] = usageWindows(usage, NOW);
  expect(fiveHour).toBeNull();
  expect(week).toEqual(limited(20));
});

test("a window without a reset time never expires, and a window the account lacks stays", () => {
  const usage = read("codex", { fiveHour: UNLIMITED, week: limited(30, null) });
  expect(usageWindows(usage, NOW + 10 * 24 * 60 * 60_000)).toEqual([UNLIMITED, limited(30, null)]);
});

test("a provider that never read has nothing to show, and says so", () => {
  expect(usageWindows(unread("opencode"), NOW)).toEqual([null, null]);
  expect(usageDim(unread("opencode"), NOW)).toBe(false);
});

test("the last value turns faint the moment a fetch fails, and again once it is 30 minutes old", () => {
  expect(usageDim(read("claude"), NOW)).toBe(false);
  expect(usageDim(read("claude", { failed: true }), NOW)).toBe(true);
  expect(usageDim(read("claude", { fetchedAt: minutes(-30) }), NOW)).toBe(false);
  expect(usageDim(read("claude", { fetchedAt: minutes(-31) }), NOW)).toBe(true);
});

test("the fetch time shown is the oldest one that is on screen, never a failed attempt", () => {
  const providers = [
    read("claude", { fetchedAt: minutes(-5) }),
    read("codex", { fetchedAt: minutes(-12), failed: true }),
    unread("agy"),
  ];
  expect(oldestFetch(providers)).toBe(minutes(-12));
  expect(oldestFetch([unread("agy")])).toBeNull();
  expect(oldestFetch([])).toBeNull();
});

test("the fetch time reads in the largest unit that applies", () => {
  expect(fetchedText(null, NOW)).toBe("まだ取得できていません");
  expect(fetchedText(NOW - 20_000, NOW)).toBe("たった今取得");
  expect(fetchedText(minutes(-5), NOW)).toBe("5分前に取得");
  expect(fetchedText(minutes(-125), NOW)).toBe("2時間前に取得");
  expect(fetchedText(minutes(-3 * 24 * 60), NOW)).toBe("3日前に取得");
  // 端末とサーバーの時計がずれても、未来の取得時刻にはしない。
  expect(fetchedText(NOW + 5_000, NOW)).toBe("たった今取得");
});

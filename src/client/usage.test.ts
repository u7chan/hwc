import { expect, test } from "bun:test";
import type { ProviderUsage, UsageWindow } from "../shared/usage";
import {
  fetchedText,
  oldestFetch,
  remainingText,
  usageStop,
  usageDim,
  usageLabel,
  usageName,
  usageSettingsLock,
  usageMonth,
  usageWindows,
  visibleUsage,
  windowFill,
  windowHeading,
  windowLabel,
  windowLevel,
  windowNote,
  windowTip,
  type WindowLevel,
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
    month?: UsageWindow;
  } = {},
): ProviderUsage => ({
  agent,
  failed: options.failed ?? false,
  reading: {
    fiveHour: options.fiveHour ?? limited(10),
    week: options.week ?? limited(20),
    ...(options.month === undefined ? {} : { month: options.month }),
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
});

test("the fill never leaves the track", () => {
  expect(windowFill(limited(-5), "used")).toBe(0);
  expect(windowFill(limited(62), "used")).toBe(62);
  expect(windowFill(limited(130), "used")).toBe(100);
  expect(windowFill(limited(-5), "remaining")).toBe(100);
  expect(windowFill(limited(130), "remaining")).toBe(0);
});

test("the bar fills with what was used, or with what is left", () => {
  expect(windowFill(limited(62), "used")).toBe(62);
  expect(windowFill(limited(62), "remaining")).toBe(38);
  expect(windowFill(limited(0), "remaining")).toBe(100);
});

test("a window the account does not have draws no fill in either direction", () => {
  expect(windowFill(UNLIMITED, "used")).toBe(0);
  expect(windowFill(UNLIMITED, "remaining")).toBe(0);
});

test("the label says the number, and says the limit is reached only once it is", () => {
  expect(windowLabel(limited(62), "used")).toEqual({ value: "62", unit: "%" });
  expect(windowLabel(limited(0), "used")).toEqual({ value: "0", unit: "%" });
  expect(windowLabel(limited(62), "remaining")).toEqual({ value: "38", unit: "%" });
  expect(windowLabel(limited(0), "remaining")).toEqual({ value: "100", unit: "%" });
});

test("a window that is used up says the limit, whichever way the number reads", () => {
  expect(windowLabel(limited(100), "used")).toEqual({ value: "上限", unit: "" });
  expect(windowLabel(limited(100), "remaining")).toEqual({ value: "上限", unit: "" });
  expect(windowLabel(limited(130), "remaining")).toEqual({ value: "上限", unit: "" });
});

test("a window the account does not have reads the same in both directions", () => {
  expect(windowLabel(UNLIMITED, "used")).toEqual({ value: "なし", unit: "" });
  expect(windowLabel(UNLIMITED, "remaining")).toEqual({ value: "なし", unit: "" });
});

test("a fraction never makes the number cross a boundary the bar has not crossed", () => {
  // 使った量は切り捨て、残りは切り上げる。どちらも棒が届いていない境目の数値は出さない。
  const cases: { used: number; level: WindowLevel; usedText: string; remainingText: string }[] = [
    { used: 69.6, level: "ok", usedText: "69", remainingText: "31" },
    { used: 89.6, level: "warn", usedText: "89", remainingText: "11" },
    { used: 99.6, level: "crit", usedText: "99", remainingText: "1" },
  ];
  for (const { used, level, usedText, remainingText } of cases) {
    expect(windowLevel(limited(used))).toBe(level);
    expect(windowLabel(limited(used), "used")).toEqual({ value: usedText, unit: "%" });
    expect(windowLabel(limited(used), "remaining")).toEqual({ value: remainingText, unit: "%" });
  }
  expect(windowFill(limited(99.6), "used")).toBe(99.6);
  expect(windowFill(limited(99.6), "remaining")).toBeCloseTo(0.4);
});

test("the boundary numbers appear exactly when the bar reaches the boundary", () => {
  // 色の境目は向きによらず同じ点。残りでは 30% 以下で橙、10% 以下で赤。
  expect(windowLevel(limited(70))).toBe("warn");
  expect(windowLabel(limited(70), "remaining")).toEqual({ value: "30", unit: "%" });
  expect(windowLevel(limited(90))).toBe("crit");
  expect(windowLabel(limited(90), "remaining")).toEqual({ value: "10", unit: "%" });
});

test("the remaining reading names itself in the heading, the used one stays as it was", () => {
  expect(windowHeading("5 時間", "remaining")).toBe("5 時間 残り");
  expect(windowHeading("週", "remaining")).toBe("週 残り");
  expect(windowHeading("5 時間", "used")).toBe("5 時間");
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

test("a spent window stops the ones below it, and names the outer one", () => {
  expect(usageStop(read("opencode", { month: limited(100) }), NOW)).toEqual({
    fiveHour: "month",
    week: "month",
  });
  expect(usageStop(read("claude", { week: limited(100) }), NOW)).toEqual({
    fiveHour: "week",
    week: null,
  });
  // 月も週も尽きていれば、外側の月を言う。
  expect(usageStop(read("opencode", { week: limited(100), month: limited(100) }), NOW)).toEqual({
    fiveHour: "month",
    week: "month",
  });
});

test("only a live window at its limit stops anything", () => {
  const none = { fiveHour: null, week: null };
  expect(usageStop(read("claude", { week: limited(99.9) }), NOW)).toEqual(none);
  expect(usageStop(read("claude", { week: UNLIMITED }), NOW)).toEqual(none);
  expect(usageStop(read("opencode", { month: UNLIMITED }), NOW)).toEqual(none);
  expect(usageStop(unread("opencode"), NOW)).toEqual(none);
  // 月を持たない提供者は週だけで決まる。月の無いことは、尽きていることではない。
  expect(usageStop(read("claude", { month: undefined }), NOW)).toEqual(none);
  // リセット時刻を過ぎた枠は、もう尽きていない。
  expect(usageStop(read("claude", { week: limited(100, minutes(-1)) }), NOW)).toEqual(none);
  expect(usageStop(read("opencode", { month: limited(100, minutes(-1)) }), NOW)).toEqual(none);
  // 古い値でも、枠が尽きている限り止まったまま。
  expect(usageStop(read("claude", { week: limited(100), fetchedAt: minutes(-31) }), NOW)).toEqual({
    fiveHour: "week",
    week: null,
  });
});

test("a window with no gauge is never called stopped", () => {
  // Codex の 5 時間は枠そのものが無い。週が尽きても 5 時間は「なし」のまま。
  expect(usageStop(read("codex", { fiveHour: UNLIMITED, week: limited(100) }), NOW)).toEqual({
    fiveHour: null,
    week: null,
  });
  // リセット時刻を過ぎた週は「—」。月が尽きていても、値の無い枠に停止理由は付けない。
  expect(
    usageStop(read("opencode", { week: limited(47, minutes(-1)), month: limited(100) }), NOW),
  ).toEqual({ fiveHour: "month", week: null });
});

test("a stopped window says so instead of the reset it will not reach", () => {
  expect(windowNote(limited(12), NOW, "月")).toBe("月の上限で停止");
  expect(windowTip("5 時間", limited(12), NOW, "月")).toBe("5 時間：月の上限で停止");
  // 値の無い枠と、枠そのものが無い枠は、止めている枠があっても自分の状態を言う。
  expect(windowNote(null, NOW, "月")).toBe("取得できません");
  expect(windowNote({ kind: "unlimited" }, NOW, "月")).toBe("上限なし");
  expect(windowTip("週", null, NOW, "月")).toBe("週：取得できません");
  expect(windowNote(limited(12), NOW)).toBe("あと 1時間");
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
  expect(windowLabel(unknown, "used")).toEqual({ value: "40", unit: "%" });
});

test("OpenCode is named by the plan that is metered", () => {
  expect(usageName("opencode")).toBe("OpenCode Go");
  expect(usageName("claude")).toBe("Claude");
  expect(usageName("agy")).toBe("Antigravity");
});

test("the footer strip names the providers whose latest fetch failed, so they are not only drawn", () => {
  expect(usageLabel(ALL)).toBe("利用枠");
  expect(usageLabel([read("claude", { failed: true }), unread("opencode")])).toBe(
    "利用枠（取得に失敗: Claude・OpenCode Go）",
  );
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

test("only a provider that has a month shows one, and it expires like the other windows", () => {
  expect(usageMonth(read("claude"), NOW)).toBeUndefined();
  expect(usageMonth(unread("opencode"), NOW)).toBeUndefined();
  expect(usageMonth(read("opencode", { month: limited(83) }), NOW)).toEqual(limited(83));
  expect(usageMonth(read("opencode", { month: limited(83, minutes(-1)) }), NOW)).toBeNull();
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

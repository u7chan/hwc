import { AGENT_LABELS } from "../shared/agents";
import type { UsageAgent, UsageProviders } from "../shared/usage-providers";

// percent は使った量（0〜100）。resetsAt はエポックミリ秒。
// unlimited は、そのアカウントに枠そのものが無い（例: Codex の 5 時間枠）。
export type UsageWindow =
  | { kind: "limited"; percent: number; resetsAt: number }
  | { kind: "unlimited" };

// 認証済みの CLI だけが並ぶ。failed は、認証切れや通信エラーで値を取れなかったもの。
export type ProviderUsage =
  | { agent: UsageAgent; failed: false; fiveHour: UsageWindow; week: UsageWindow }
  | { agent: UsageAgent; failed: true };

export type WindowLevel = "ok" | "warn" | "crit" | "unlimited";

const WARN_PERCENT = 70;
const CRIT_PERCENT = 90;
const MINUTE = 60_000;
const HOUR_MINUTES = 60;
const DAY_MINUTES = 24 * HOUR_MINUTES;

// 購読しているのは OpenCode 本体ではなく Go プランなので、枠の名前はプラン名で出す。
export function usageName(agent: UsageAgent): string {
  return agent === "opencode" ? "OpenCode Go" : AGENT_LABELS[agent];
}

export type UsageSettingsLock = "unread" | "offline" | "saving";

// 反映は SSE の状態でしか受け取れない。状態を読めていない間と、つながっていない間は、保存しても
// 結果が見えないので押せなくする。保存の応答は状態に使わないので、保存中も次の保存を待たせる。
export function usageSettingsLock(
  providers: UsageProviders | null,
  live: boolean,
  saving: boolean,
): UsageSettingsLock | null {
  if (providers === null) return "unread";
  if (!live) return "offline";
  return saving ? "saving" : null;
}

// 設定を読めていない間は何も出さない。読めるまでの間に、切ったプロバイダーが一瞬出るよりよい。
export function visibleUsage(
  providers: ProviderUsage[],
  enabled: UsageProviders | null,
): ProviderUsage[] {
  if (enabled === null) return [];
  return providers.filter((usage) => enabled[usage.agent]);
}

export function windowLevel(window: UsageWindow): WindowLevel {
  if (window.kind === "unlimited") return "unlimited";
  if (window.percent >= CRIT_PERCENT) return "crit";
  if (window.percent >= WARN_PERCENT) return "warn";
  return "ok";
}

export function windowFill(window: UsageWindow): number {
  if (window.kind === "unlimited") return 0;
  return Math.min(100, Math.max(0, window.percent));
}

// 単位は数値より弱く描くので、分けて返す。数値は切り捨てる。四捨五入すると、棒が満ちていない
// のに「上限」と言ったり、橙・赤の境目の手前で境目の数値を出したりする。
export function windowLabel(window: UsageWindow): { value: string; unit: string } {
  if (window.kind === "unlimited") return { value: "なし", unit: "" };
  if (window.percent >= 100) return { value: "上限", unit: "" };
  return { value: String(Math.max(0, Math.floor(window.percent))), unit: "%" };
}

export function remainingText(resetsAt: number, now: number): string {
  const total = Math.max(0, Math.ceil((resetsAt - now) / MINUTE));
  const days = Math.floor(total / DAY_MINUTES);
  const hours = Math.floor((total % DAY_MINUTES) / HOUR_MINUTES);
  const minutes = total % HOUR_MINUTES;
  if (days > 0) return `あと ${days}日${hours === 0 ? "" : `${hours}時間`}`;
  if (hours > 0) return `あと ${hours}時間${minutes === 0 ? "" : `${minutes}分`}`;
  return `あと ${minutes}分`;
}

// 枠の下に添える一言。取れなかった枠と枠の無い枠は、リセットの話をしない。
export function windowNote(window: UsageWindow | null, now: number): string {
  if (window === null) return "取得できません";
  if (window.kind === "unlimited") return "上限なし";
  return remainingText(window.resetsAt, now);
}

export function windowTip(label: string, window: UsageWindow | null, now: number): string {
  const note = windowNote(window, now);
  return `${label}：${window?.kind === "limited" ? `${note}でリセット` : note}`;
}

// TBD: 取得元と更新の契機が未決。値は仮で、別の PR で BFF から受け取る形に置き換える。
export function dummyUsage(now: number): ProviderUsage[] {
  const after = (minutes: number) => now + minutes * MINUTE;
  return [
    {
      agent: "claude",
      failed: false,
      fiveHour: { kind: "limited", percent: 62, resetsAt: after(134) },
      week: { kind: "limited", percent: 18, resetsAt: after(4 * DAY_MINUTES + 6 * HOUR_MINUTES) },
    },
    {
      agent: "codex",
      failed: false,
      fiveHour: { kind: "unlimited" },
      week: { kind: "limited", percent: 9, resetsAt: after(5 * DAY_MINUTES + 2 * HOUR_MINUTES) },
    },
    {
      agent: "agy",
      failed: false,
      fiveHour: { kind: "limited", percent: 12, resetsAt: after(245) },
      week: { kind: "limited", percent: 27, resetsAt: after(2 * DAY_MINUTES + 11 * HOUR_MINUTES) },
    },
    {
      agent: "opencode",
      failed: false,
      fiveHour: { kind: "limited", percent: 48, resetsAt: after(92) },
      week: { kind: "limited", percent: 41, resetsAt: after(3 * DAY_MINUTES + 9 * HOUR_MINUTES) },
    },
  ];
}

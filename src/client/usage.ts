import { AGENT_LABELS } from "../shared/agents";
import type { ProviderUsage, UsageWindow } from "../shared/usage";
import type { UsageAgent, UsageProviders } from "../shared/usage-providers";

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
  providers: readonly ProviderUsage[],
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
  if (window.resetsAt === null) return "リセット時刻は不明";
  return remainingText(window.resetsAt, now);
}

export function windowTip(label: string, window: UsageWindow | null, now: number): string {
  const note = windowNote(window, now);
  const resets = window?.kind === "limited" && window.resetsAt !== null;
  return `${label}：${resets ? `${note}でリセット` : note}`;
}

// TBD: 古いとみなす時間は暫定。実際の更新の間隔と使い方を見て決める。
const STALE_MINUTES = 30;

// リセット時刻を過ぎた枠の値は古い。出すと、リセット後の空きを使い切ったように見せる。
function liveWindow(window: UsageWindow, now: number): UsageWindow | null {
  if (window.kind === "limited" && window.resetsAt !== null && window.resetsAt <= now) return null;
  return window;
}

// null の枠は「—」で出す。一度も読めていないプロバイダーは、両方が null。
export function usageWindows(
  usage: ProviderUsage,
  now: number,
): [UsageWindow | null, UsageWindow | null] {
  const reading = usage.reading;
  if (reading === null) return [null, null];
  return [liveWindow(reading.fiveHour, now), liveWindow(reading.week, now)];
}

// 失敗した直後の前回の値も、古い値と同じく薄く出す。値が無いものは、薄いアイコンと「—」で足りる。
export function usageDim(usage: ProviderUsage, now: number): boolean {
  if (usage.reading === null) return false;
  return usage.failed || now - usage.reading.fetchedAt > STALE_MINUTES * MINUTE;
}

// 出ているものの中で最も古い取得時刻。失敗した試行の時刻は持たないので混ざらない。
export function oldestFetch(providers: readonly ProviderUsage[]): number | null {
  let oldest: number | null = null;
  for (const usage of providers) {
    const at = usage.reading?.fetchedAt;
    if (at !== undefined && (oldest === null || at < oldest)) oldest = at;
  }
  return oldest;
}

export function fetchedText(fetchedAt: number | null, now: number): string {
  if (fetchedAt === null) return "まだ取得できていません";
  const minutes = Math.max(0, Math.floor((now - fetchedAt) / MINUTE));
  if (minutes < 1) return "たった今取得";
  if (minutes < HOUR_MINUTES) return `${minutes}分前に取得`;
  const hours = Math.floor(minutes / HOUR_MINUTES);
  if (hours < 24) return `${hours}時間前に取得`;
  return `${Math.floor(hours / 24)}日前に取得`;
}

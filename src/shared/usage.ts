import type { UsageAgent } from "./usage-providers";

// percent は使った量（0〜100）。resetsAt は Unix ミリ秒で、null は時刻を読めなかった枠。
// unlimited は、そのアカウントに枠そのものが無い（例: Codex の 5 時間枠）。
export type UsageWindow =
  | { kind: "limited"; percent: number; resetsAt: number | null }
  | { kind: "unlimited" };

// month は月枠を持つプロバイダーだけが持つ。無いことは unlimited（枠はあるが上限が無い）と別で、
// 画面にも出さない。fetchedAt は値を読めた時刻。失敗した試行の時刻は入れない（古い値が新しく見えるため）。
export type UsageReading = {
  fiveHour: UsageWindow;
  week: UsageWindow;
  month?: UsageWindow;
  fetchedAt: number;
};

// failed は最新の試行の成否。reading は最後に読めた値で、一度も読めていなければ null。
// 未導入・未認証のプロバイダーは並ばない。
export type ProviderUsage = { agent: UsageAgent; failed: boolean; reading: UsageReading | null };

export type UsageRefreshMode = "auto" | "manual";

export function isUsageRefreshMode(value: unknown): value is UsageRefreshMode {
  return value === "auto" || value === "manual";
}

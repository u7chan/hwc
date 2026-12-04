// Usage を出せるプロバイダー。足元・設定の並びもこの順。Pi は枠の取得元が無いので含めない。
export const USAGE_AGENTS = ["claude", "codex", "agy", "opencode"] as const;

export type UsageAgent = (typeof USAGE_AGENTS)[number];

// プロバイダーごとの Usage の表示。契約していないものを切るための設定で、CLI が入っているかとは
// 別に持つ。全端末で共有するので BFF が正で、設定画面だけが変える（docs/adr/state-storage.md）。
export type UsageProviders = Record<UsageAgent, boolean>;

// 切っていないものは出す。保存が無いときも、あとから増えたプロバイダーも、黙って隠れないようにする。
export const DEFAULT_USAGE_PROVIDERS: UsageProviders = {
  claude: true,
  codex: true,
  agy: true,
  opencode: true,
};

export function isUsageAgent(value: unknown): value is UsageAgent {
  return USAGE_AGENTS.some((agent) => agent === value);
}

export function parseUsageProviders(value: unknown): UsageProviders {
  const raw =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  return {
    claude: raw.claude !== false,
    codex: raw.codex !== false,
    agy: raw.agy !== false,
    opencode: raw.opencode !== false,
  };
}

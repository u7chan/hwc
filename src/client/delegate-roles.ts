import { AGENT_LABELS, type ModelLabels, modelLabel } from "../shared/agents";
import type { DelegateRole } from "../shared/delegate-roles";
import type { LaunchDefaults } from "../shared/launch-defaults";

// 一覧の 2 行目。モデルが既定のときは、いま何で起動するかを括弧で見せる。
export function roleSummary(
  role: DelegateRole,
  defaults: LaunchDefaults,
  labels: ModelLabels | null,
): { text: string; effort: string | null } {
  const provider = AGENT_LABELS[role.provider];
  const withPrompt = role.prompt === "" ? "" : " · プロンプトあり";
  if (role.model !== null) {
    const model = modelLabel(role.provider, role.model, labels);
    return { text: `${provider} · ${model}${withPrompt}`, effort: role.effort };
  }
  const saved = defaults[role.provider];
  const fallback =
    saved === undefined ? "CLI の既定" : modelLabel(role.provider, saved.model, labels);
  return { text: `${provider} · 既定（${fallback}）${withPrompt}`, effort: saved?.effort ?? null };
}

// 名前の重複は入力中に出す。編集中のロール自身とは比べない。
export function isDuplicateRoleName(
  roles: DelegateRole[],
  name: string,
  editing: string | null,
): boolean {
  const normalized = name.trim().replace(/\s+/g, " ");
  return roles.some((role) => role.name === normalized && role.name !== editing);
}

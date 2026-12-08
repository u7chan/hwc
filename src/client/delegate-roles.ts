import {
  AGENT_LABELS,
  type AgentInstalls,
  type AgentModel,
  type ModelLabels,
  modelLabel,
} from "../shared/agents";
import {
  collapseRoleName,
  type DelegateRole,
  MAX_ROLE_NAME_LENGTH,
  PRESET_ROLE_NAMES,
  presetRole,
  ROLE_PROVIDERS,
  type RoleProvider,
} from "../shared/delegate-roles";
import type { LaunchDefault, LaunchDefaults } from "../shared/launch-defaults";
import { characterCount } from "../shared/templates";
import {
  chooseEffort,
  type EffortCandidates,
  isAgentInstalled,
  NOT_INSTALLED_LABEL,
  sameModel,
} from "./launch-choice";

// ロールの「既定」がいま指すもの。値は写さず、起動の既定を引く。
export function defaultModelName(
  provider: RoleProvider,
  defaults: LaunchDefaults,
  labels: ModelLabels | null,
): string {
  const saved = defaults[provider];
  return saved === undefined ? "CLI の既定" : modelLabel(provider, saved.model, labels);
}

export function defaultEffortName(provider: RoleProvider, defaults: LaunchDefaults): string {
  const saved = defaults[provider];
  if (saved === undefined) return "CLI の既定";
  return saved.effort ?? "なし";
}

export function roleSummary(
  role: DelegateRole,
  defaults: LaunchDefaults,
  labels: ModelLabels | null,
): { text: string; effort: string | null; hasPrompt: boolean } {
  const model =
    role.model === null
      ? `既定（${defaultModelName(role.provider, defaults, labels)}）`
      : modelLabel(role.provider, role.model, labels);
  return {
    text: `${AGENT_LABELS[role.provider]} · ${model}`,
    effort: role.model === null ? (defaults[role.provider]?.effort ?? null) : role.effort,
    hasPrompt: role.prompt !== "",
  };
}

// editing は編集中のロールの保存済みの名前。追加では null。
export function isDuplicateRoleName(
  roles: DelegateRole[],
  name: string,
  editing: string | null,
): boolean {
  const normalized = collapseRoleName(name);
  return roles.some((role) => role.name === normalized && role.name !== editing);
}

// 空の名前はここでは指摘しない。打つ前から赤くせず、保存を押せないことで足りる。
export function roleNameError(
  roles: DelegateRole[],
  name: string,
  editing: string | null,
): string | null {
  if (characterCount(collapseRoleName(name)) > MAX_ROLE_NAME_LENGTH) {
    return `名前は ${MAX_ROLE_NAME_LENGTH} 文字までです。`;
  }
  return isDuplicateRoleName(roles, name, editing) ? "同じ名前のロールがあります。" : null;
}

export function newRole(installs: AgentInstalls | null): DelegateRole {
  const provider =
    ROLE_PROVIDERS.find((candidate) => isAgentInstalled(installs, candidate)) ?? "claude";
  return { name: "", hint: "", provider, model: null, effort: null, prompt: "" };
}

// 初期のロールは、初期値のプロバイダーに印を付ける。切り替えた後も元がどちらか分かるように。
// 「既定」とは書かない。モデル欄の「既定」はエージェント画面の設定に合わせる意味になる。
export function providerChoiceLabel(
  provider: RoleProvider,
  savedName: string | null,
  installed: boolean,
): string {
  if (!installed) return `${AGENT_LABELS[provider]}（${NOT_INSTALLED_LABEL}）`;
  const preset = PRESET_ROLE_NAMES.find((name) => name === savedName);
  const initial = preset !== undefined && presetRole(preset).provider === provider;
  return initial ? `${AGENT_LABELS[provider]}（初期値）` : AGENT_LABELS[provider];
}

// モデルとエフォートはプロバイダーごとのものなので、切り替えたら既定に戻す。
export function withProvider(draft: DelegateRole, provider: RoleProvider): DelegateRole {
  return provider === draft.provider ? draft : { ...draft, provider, model: null, effort: null };
}

// 候補を読めるまでは、選んである値のままにする。
export function roleEffort(
  candidates: EffortCandidates,
  model: AgentModel | null,
  saved: LaunchDefault | null,
  chosen: string | null,
): string | null {
  if (model === null) return null;
  return Array.isArray(candidates) ? chooseEffort(candidates, model, saved, chosen) : chosen;
}

// effort を選べるモデルは、選ぶまで保存しない。候補を読めていない間は、モデルと effort を
// 変えていないときだけ保存できる。本文だけの修正を、候補の取得に巻き込まない。
export function isEffortSettled(
  candidates: EffortCandidates,
  draft: Pick<DelegateRole, "model" | "effort">,
  original: Pick<DelegateRole, "model" | "effort">,
): boolean {
  if (draft.model === null) return true;
  if (Array.isArray(candidates)) return candidates.length === 0 || draft.effort !== null;
  return (
    original.model !== null &&
    sameModel(original.model, draft.model) &&
    original.effort === draft.effort
  );
}

export function isSameRole(a: DelegateRole, b: DelegateRole): boolean {
  const model =
    a.model === null || b.model === null ? a.model === b.model : sameModel(a.model, b.model);
  return (
    model &&
    a.name === b.name &&
    a.hint === b.hint &&
    a.provider === b.provider &&
    a.effort === b.effort &&
    a.prompt === b.prompt
  );
}

export type RoleDiff = {
  added: DelegateRole[];
  updated: { before: DelegateRole; after: DelegateRole }[];
  removed: DelegateRole[];
  reordered: boolean;
};

// 取り込む前に、消えるロールと上書きされるロールを見せるための差分。並びだけが変わるときは
// reordered を立て、中身の変更と区別する。
export function diffRoles(current: DelegateRole[], next: DelegateRole[]): RoleDiff {
  const currentByName = new Map(current.map((role) => [role.name, role]));
  const nextByName = new Map(next.map((role) => [role.name, role]));
  const added = next.filter((role) => !currentByName.has(role.name));
  const removed = current.filter((role) => !nextByName.has(role.name));
  const updated: RoleDiff["updated"] = [];
  for (const role of next) {
    const before = currentByName.get(role.name);
    if (before !== undefined && !isSameRole(before, role)) updated.push({ before, after: role });
  }
  const reordered =
    added.length === 0 &&
    removed.length === 0 &&
    current.map((role) => role.name).join("\n") !== next.map((role) => role.name).join("\n");
  return { added, updated, removed, reordered };
}

// 取り込み先の候補に無いモデル。候補を読めていないプロバイダーは、判定できないので除く。
export function rolesWithoutCandidateModels(
  roles: DelegateRole[],
  candidates: Partial<Record<RoleProvider, readonly AgentModel[] | null>>,
): DelegateRole[] {
  return roles.filter((role) => {
    const model = role.model;
    if (model === null) return false;
    const list = candidates[role.provider];
    return Array.isArray(list) && !list.some((candidate) => sameModel(candidate, model));
  });
}

export function replaceRole(
  roles: DelegateRole[],
  editing: string | null,
  next: DelegateRole,
): DelegateRole[] {
  return editing === null
    ? [...roles, next]
    : roles.map((role) => (role.name === editing ? next : role));
}

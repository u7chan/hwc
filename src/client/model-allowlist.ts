import { type AgentModel, modelKey } from "../shared/agents";

export type ModelGroup = { provider: string; models: AgentModel[] };

// 候補の並びを保ち、同じ provider をまとめる。並べ替えはしない（CLI の順が正）。
export function groupModels(models: AgentModel[]): ModelGroup[] {
  const groups: ModelGroup[] = [];
  const byProvider = new Map<string, ModelGroup>();
  for (const model of models) {
    let group = byProvider.get(model.provider);
    if (group === undefined) {
      group = { provider: model.provider, models: [] };
      byProvider.set(model.provider, group);
      groups.push(group);
    }
    group.models.push(model);
  }
  return groups;
}

export function matchesModelQuery(model: AgentModel, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return needle === "" || modelKey(model).toLowerCase().includes(needle);
}

export type HiddenInUse = { key: string; users: string[] };

// いまは許可されているが、非表示にすると起動できなくなる設定。制限なしのときは空。
export function hiddenInUse(
  usedBy: Record<string, string[]>,
  picked: ReadonlySet<string>,
  restricted: boolean,
): HiddenInUse[] {
  if (!restricted) return [];
  return Object.entries(usedBy)
    .filter(([key]) => !picked.has(key))
    .map(([key, users]) => ({ key, users }));
}

// 許可リストに残っているが、いまの候補に無いキー。プロバイダーのログアウトなどで消える。
export function staleKeys(allowed: readonly string[] | null, models: AgentModel[]): string[] {
  const present = new Set(models.map(modelKey));
  return (allowed ?? []).filter((key) => !present.has(key)).sort();
}

// 画面の状態から保存する値へ。制限なしは null で、そのエージェントの項目を消す。
export function allowlistValue(restricted: boolean, picked: ReadonlySet<string>): string[] | null {
  return restricted ? [...picked].sort() : null;
}

export function allowlistDraft(allowed: readonly string[] | null): {
  restricted: boolean;
  picked: ReadonlySet<string>;
} {
  return { restricted: allowed !== null, picked: new Set(allowed ?? []) };
}

export function isAllowlistDirty(
  allowed: readonly string[] | null,
  restricted: boolean,
  picked: ReadonlySet<string>,
): boolean {
  const next = allowlistValue(restricted, picked);
  if (next === null || allowed === null) return next !== allowed;
  const saved = [...allowed].sort();
  return next.length !== saved.length || next.some((key, index) => key !== saved[index]);
}

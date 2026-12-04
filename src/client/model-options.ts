import { type AgentKind, type AgentModel, type ModelLabels, modelLabel } from "../shared/agents";

export type ModelOption = { model: AgentModel; label: string };

// OpenCode の provider は課金経路で、id のままでは何を選んでいるのか伝わらない。
const OPENCODE_PROVIDERS = new Map([
  ["opencode", "Zen"],
  ["opencode-go", "Go"],
]);

// 数字を含む id（`gpt-5.10`）を辞書順に並べると `gpt-5.4` より前に来るので、数字は数値として比べる。
function compareDigits(left: string, right: string): number {
  // `Number` は桁が多すぎると丸めるので、桁数と文字の順で比べる。
  const a = left.replace(/^0+(?=\d)/, "");
  const b = right.replace(/^0+(?=\d)/, "");
  if (a.length !== b.length) return a.length - b.length;
  return a === b ? 0 : a < b ? -1 : 1;
}

function compareNatural(left: string, right: string): number {
  const parts = (value: string) => value.match(/\d+|\D+/g) ?? [];
  const a = parts(left);
  const b = parts(right);
  for (let index = 0; index < a.length && index < b.length; index += 1) {
    if (a[index] === b[index]) continue;
    if (/^\d/.test(a[index]) && /^\d/.test(b[index])) {
      const order = compareDigits(a[index], b[index]);
      if (order !== 0) return order;
      continue;
    }
    return a[index] < b[index] ? -1 : 1;
  }
  return a.length - b.length;
}

function compareModels(left: AgentModel, right: AgentModel): number {
  const free = Number(left.free === true) - Number(right.free === true);
  return free || compareNatural(left.id, right.id) || compareNatural(left.provider, right.provider);
}

// OpenCode の候補は provider ごとの固まりを連結した順で、一覧として読めない。他の CLI は
// 新しい順・強い順を返すので、その順を使う（docs/adr/agent-launch.md）。無料のモデルは
// 末尾にまとめ、同じ id を複数の provider が提供するときは課金経路を添える。
export function modelOptions(
  agent: AgentKind,
  models: readonly AgentModel[],
  labels: ModelLabels | null,
): ModelOption[] {
  const ordered = agent === "opencode" ? [...models].sort(compareModels) : models;
  const providers = new Map<string, Set<string>>();
  for (const model of models) {
    const known = providers.get(model.id) ?? new Set<string>();
    known.add(model.provider);
    providers.set(model.id, known);
  }
  return ordered.map((model) => {
    const label = modelLabel(agent, model, labels);
    if (agent !== "opencode" || (providers.get(model.id)?.size ?? 0) < 2) return { model, label };
    return {
      model,
      label: `${label}（${OPENCODE_PROVIDERS.get(model.provider) ?? model.provider}）`,
    };
  });
}

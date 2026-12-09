import { type AgentModel, type ChatAgentKind, isAgentModel, modelKey } from "./agents";

// エージェントごとの、一覧に出すモデル。キーが無いエージェントは制限なしで、すべて選べる。
// 値は modelKey（provider/id）で、候補に無い値も消さずに持つ。保存のたびにカタログと
// 突き合わせると、CLI を一時的に読めないだけで設定が消えるため（docs/adr/agent-launch.md）。
export type ModelAllowlist = Partial<Record<ChatAgentKind, string[]>>;

export const MAX_ALLOWED_MODELS = 500;

// provider は / を含めないので、最初の / で分ける。id は / を含んでよい。
export function isAllowedModelKey(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const slash = value.indexOf("/");
  if (slash <= 0) return false;
  return isAgentModel({ provider: value.slice(0, slash), id: value.slice(slash + 1) });
}

// 画面からの保存。空の配列は「すべて隠す」ではなく不正にする。空で保存できると、
// そのエージェントを起動できなくなる意味を、画面の操作から読み取れない。
export function parseAllowedModels(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ALLOWED_MODELS) return null;
  if (!value.every(isAllowedModelKey)) return null;
  return [...new Set(value)];
}

// 壊れた項目だけを捨てる。1 つのエージェントの値が壊れても、ほかの設定は残す。
export function parseModelAllowlist(value: unknown): ModelAllowlist {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const allowlist: ModelAllowlist = {};
  for (const [agent, raw] of Object.entries(value)) {
    if (!isChatAgentKind(agent)) continue;
    const parsed = parseAllowedModels(raw);
    if (parsed !== null) allowlist[agent] = parsed;
  }
  return allowlist;
}

function isChatAgentKind(value: string): value is ChatAgentKind {
  return (
    value === "pi" ||
    value === "claude" ||
    value === "codex" ||
    value === "opencode" ||
    value === "agy"
  );
}

// null は制限なし。空配列は parse が作らないので、呼び出し側は「制限あり」だけを見ればよい。
export function allowedModelsFor(
  allowlist: ModelAllowlist,
  agent: ChatAgentKind,
): readonly string[] | null {
  return allowlist[agent] ?? null;
}

export function isModelAllowed(allowed: readonly string[] | null, model: AgentModel): boolean {
  return allowed === null || allowed.includes(modelKey(model));
}

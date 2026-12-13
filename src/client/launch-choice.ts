import {
  AGENT_KINDS,
  type AgentInstalls,
  type AgentKind,
  type AgentModel,
  modelKey,
  supportsMcpCaller,
} from "../shared/agents";
import type { EndpointView } from "../shared/endpoints";
import type { LaunchDefault } from "../shared/launch-defaults";
import { enabledPrompts, initialPromptId, type SystemPromptList } from "../shared/system-prompts";
import type { AgentModelsRead } from "./requests/settings";

// 候補の読み取り。undefined は取得中、null は取得失敗。
export type ModelCandidates = AgentModelsRead | undefined;
export type EffortCandidates = string[] | null | undefined;

// 半幅のカードへ省略されずに入る長さにする。「未インストール」はスマホ幅で切れる。
export const NOT_INSTALLED_LABEL = "未導入";

// 読めていない間と読めなかったとき（null）は、使えるものとして扱う。検出の失敗で、
// 使えるはずの CLI を塞がない。
export function isAgentInstalled(installs: AgentInstalls | null, agent: AgentKind): boolean {
  return installs?.[agent] !== false;
}

// 作成ダイアログの 2 群。AGENT_KINDS の並びを保ったまま、委譲を始められる（hwc の MCP を全ツール付きで
// 受ける）エージェントを先頭へまとめる。委譲を受けて返せるだけの Codex・OpenCode は、その他に入れる。
export function groupAgents(kinds: readonly AgentKind[] = AGENT_KINDS): {
  delegatable: AgentKind[];
  others: AgentKind[];
} {
  const delegatable: AgentKind[] = [];
  const others: AgentKind[] = [];
  for (const kind of kinds) {
    if (supportsMcpCaller(kind)) delegatable.push(kind);
    else others.push(kind);
  }
  return { delegatable, others };
}

// 選んだエージェントが入っていなければ、入っている先頭のエージェントへ移す。1 つも入って
// いないときは先頭のままにし、起動できない状態は isAgentInstalled が表す。
export function chooseAgent(installs: AgentInstalls | null, chosen: AgentKind | null): AgentKind {
  if (chosen !== null && isAgentInstalled(installs, chosen)) return chosen;
  return AGENT_KINDS.find((kind) => isAgentInstalled(installs, kind)) ?? AGENT_KINDS[0];
}

// 選んだ接続先・モデル・effort は、選んだエージェントと一緒に持つ。入っている CLI から導くエージェントが
// 後から変わっても持ち越さない。effort の語彙はエージェントをまたいで同じなので、持ち越すと切替先の
// 既定を上書きして作成できてしまう。
export type Picked = {
  agent: AgentKind;
  // 接続先の id。null は指定なし。
  endpoint: string | null;
  model: AgentModel | null;
  effort: string | null;
};

export function pickedFor(agent: AgentKind, picked: Picked | null): Omit<Picked, "agent"> {
  return picked?.agent === agent
    ? { endpoint: picked.endpoint, model: picked.model, effort: picked.effort }
    : { endpoint: null, model: null, effort: null };
}

// 接続先は Claude の起動だけが使う。null は指定なし。選んだ接続先をいま使えないときは null に
// しない。指定なしへ倒すと、会話が通常の接続先へ向く。
export function chooseEndpoint(
  agent: AgentKind,
  endpoints: readonly EndpointView[] | null | undefined,
  chosen: string | null,
): EndpointView | "unavailable" | null {
  if (agent !== "claude" || chosen === null) return null;
  const found = endpoints?.find((endpoint) => endpoint.id === chosen);
  return found === undefined || found.keyHint === null ? "unavailable" : found;
}

export function endpointModels(endpoint: EndpointView): AgentModel[] {
  return endpoint.models.map((model) => ({ provider: "claude", id: model.id }));
}

export function endpointEfforts(endpoint: EndpointView, model: AgentModel | null): string[] {
  return [...(endpoint.models.find((item) => item.id === model?.id)?.efforts ?? [])];
}

export function sameModel(a: AgentModel, b: AgentModel): boolean {
  return modelKey(a) === modelKey(b);
}

// CLI の既定には任せない（docs/adr/agent-launch.md）。選んだモデル、無ければ既定のモデルを、どちらも
// いまの候補にあるときだけ使う。既定の読み出しが遅れて届いても、選んだ値を上書きしない。
export function chooseModel(
  candidates: ModelCandidates,
  saved: LaunchDefault | null,
  chosen: AgentModel | null,
): AgentModel | null {
  if (!Array.isArray(candidates)) return null;
  const pick = (model: AgentModel | null | undefined) =>
    model == null ? null : (candidates.find((candidate) => sameModel(candidate, model)) ?? null);
  return pick(chosen) ?? pick(saved?.model);
}

// 既定の effort は、選択中のモデルが既定のモデルのときだけ使う。別のモデルへ持ち越すと、
// 選んでいない値で起動する。
export function chooseEffort(
  candidates: EffortCandidates,
  model: AgentModel | null,
  saved: LaunchDefault | null,
  chosen: string | null,
): string | null {
  if (model === null || !Array.isArray(candidates)) return null;
  const pick = (effort: string | null | undefined) =>
    effort != null && candidates.includes(effort) ? effort : null;
  return pick(chosen) ?? pick(savedEffortFor(model, saved));
}

// 選択肢に「（既定）」を添えるための値。既定のモデルを選んでいないときは null。
export function savedEffortFor(
  model: AgentModel | null,
  saved: LaunchDefault | null,
): string | null {
  if (model === null || saved === null || !sameModel(model, saved.model)) return null;
  return saved.effort;
}

// effort に対応するモデル（候補が 1 件以上）は effort も選ぶまで起動しない。対応しない
// モデル（候補が空）は effort なしで起動する。候補を読めていない間と失敗は起動しない。
export function canLaunch(
  model: AgentModel | null,
  efforts: EffortCandidates,
  effort: string | null,
): boolean {
  if (model === null || !Array.isArray(efforts)) return false;
  return efforts.length === 0 || effort !== null;
}

// 利用者が選んだ値（未操作は undefined、「なし」は null）と BFF の一覧から、起動に使う id を導く。
// 未操作の間は既定に従う。選んだあとに切られた・消された文面は使わない。
export function choosePrompt(
  list: SystemPromptList | null | undefined,
  chosen: string | null | undefined,
): string | null {
  if (list === null || list === undefined) return null;
  if (chosen === undefined) return initialPromptId(list);
  return enabledPrompts(list).some((prompt) => prompt.id === chosen) ? chosen : null;
}

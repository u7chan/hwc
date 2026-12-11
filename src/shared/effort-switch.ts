import { type AgentModel, isAgentEffort } from "./agents";
import { EFFORT_WORD } from "./model-switch";

// モデルは変えず、effort だけを切り替えられるエージェント（docs/adr/agent-input.md）。
export type EffortSwitchAgent = "pi" | "opencode";

export function supportsEffortSwitch(agent: unknown): agent is EffortSwitchAgent {
  return agent === "pi" || agent === "opencode";
}

// ブラウザが切り替えの応答を待つ上限。BFF は、この中に確認の待ちが収まる間だけ、送信・書き込みを
// 始める。ブラウザが諦めたあとに始めると、結果を取り違える。
export const EFFORT_SWITCH_TIMEOUT_MS = 15_000;

// 切り替える先。モデルは BFF がセッションから引くので、クライアントからは受けない。
export type EffortSwitchRequest = { effort: string };

// いまのモデルと effort、そのモデルで選べる effort。選べる値は CLI が返したまま並べる。
export type EffortChoices = { model: AgentModel; effort: string | null; efforts: string[] };

// 形の検査だけ。候補との照合は BFF が行う。OpenCode の variant は JSON で送るだけなので、
// コマンドに混ぜる pi の段階より広い形を通す。
export function parseEffortSwitchRequest(body: unknown): EffortSwitchRequest | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const { effort } = body as { effort?: unknown };
  if (!isAgentEffort(effort)) return null;
  return { effort };
}

// コマンドの文字列に混ぜてよい形でなければ null。
export function thinkingCommand(effort: string): string | null {
  return EFFORT_WORD.test(effort) ? `/thinking ${effort}` : null;
}

import {
  AGENT_LABELS,
  type AgentModel,
  type DelegationAgent,
  type McpCallerAgent,
} from "../shared/agents";
import { collapseRoleName, type DelegateRole } from "../shared/delegate-roles";
import type { LaunchDefaults } from "../shared/launch-defaults";

export type RoleCatalog = { roles: { name: string; hint: string }[]; fallback: string };

export const ROLE_FALLBACK =
  "Claude / Pi は role の省略や未知の名前で呼び出し元と同じエージェントを既定で起動する。agy は設定済みの role がないと起動しない。";

// tools/list の定義にロールを載せると、起動済みのペインに設定の編集が届かない。
export function roleCatalog(roles: DelegateRole[]): RoleCatalog {
  return {
    roles: roles.map(({ name, hint }) => ({ name, hint })),
    fallback: ROLE_FALLBACK,
  };
}

export type ResolvedLaunch = {
  agent: DelegationAgent;
  model: AgentModel | null;
  effort: string | null;
  // 起動時にシステムプロンプトの末尾へ足す。null なら足さない。
  systemPrompt: string | null;
  // 起動に使ったロール。省いたときと、無い名前のときは null。
  role: string | null;
  // 呼び出し元へ伝える注記。モデルが読み、ユーザーに伝えられるよう、何で起動したかを書く。
  note: string | null;
};

function defaultsLabel(agent: DelegationAgent, defaults: LaunchDefaults): string {
  const source = defaults[agent] === undefined ? "CLI の既定" : "エージェント画面の既定";
  return `${AGENT_LABELS[agent]}（${source}）`;
}

export function resolveRoleLaunch(
  caller: McpCallerAgent,
  requested: string | null,
  roles: DelegateRole[],
  defaults: LaunchDefaults,
): ResolvedLaunch | null {
  const name = requested === null ? null : collapseRoleName(requested);
  const role = roles.find((item) => item.name === name);
  if (role === undefined) {
    if (caller === "agy") return null;
    const saved = defaults[caller];
    const launched = `呼び出し元と同じ ${defaultsLabel(caller, defaults)}で起動しました。`;
    const note =
      requested === null
        ? `role の指定が無いので、${launched}`
        : `「${requested}」というロールが無いので、${launched}使えるロール: ${roles.map(({ name }) => name).join("、")}`;
    return {
      agent: caller,
      model: saved?.model ?? null,
      effort: saved?.effort ?? null,
      systemPrompt: null,
      role: null,
      note,
    };
  }
  const saved = role.model === null ? defaults[role.provider] : undefined;
  return {
    agent: role.provider,
    model: role.model ?? saved?.model ?? null,
    effort: role.model === null ? (saved?.effort ?? null) : role.effort,
    systemPrompt: role.prompt === "" ? null : role.prompt,
    role: role.name,
    note: null,
  };
}

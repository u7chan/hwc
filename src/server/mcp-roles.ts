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
  "role を省略するか、設定に無い名前を渡したときは、呼び出し元と同じエージェントを起動既定で起動する。";

// tools/list の定義にロールを載せると、起動済みのペインに設定の編集が届かない。
export function roleCatalog(roles: DelegateRole[]): RoleCatalog {
  return {
    roles: roles.map(({ name, hint }) => ({ name, hint })),
    fallback: ROLE_FALLBACK,
  };
}

export type ResolvedLaunch = {
  agent: DelegationAgent;
  // 接続先の id。登録との突き合わせは起動する側がする。
  endpoint: string | null;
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
): ResolvedLaunch {
  const name = requested === null ? null : collapseRoleName(requested);
  const role = roles.find((item) => item.name === name);
  if (role === undefined) {
    const saved = defaults[caller];
    const launched = `呼び出し元と同じ ${defaultsLabel(caller, defaults)}で起動しました。`;
    const note =
      requested === null
        ? `role の指定が無いので、${launched}`
        : `「${requested}」というロールが無いので、${launched}使えるロール: ${roles.map(({ name }) => name).join("、")}`;
    return {
      agent: caller,
      endpoint: null,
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
    endpoint: role.endpoint,
    model: role.model ?? saved?.model ?? null,
    effort: role.model === null ? (saved?.effort ?? null) : role.effort,
    systemPrompt: role.prompt === "" ? null : role.prompt,
    role: role.name,
    note: null,
  };
}

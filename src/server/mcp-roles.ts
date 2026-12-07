import { AGENT_LABELS, type AgentModel } from "../shared/agents";
import { collapseRoleName, type DelegateRole } from "../shared/delegate-roles";
import type { LaunchDefaults } from "../shared/launch-defaults";
import type { LaunchAgentKind } from "./mcp-launch";

export type RoleCatalog = { roles: { name: string; hint: string }[]; fallback: string };

// list_roles の戻り値。呼ばれた時点の設定を返すので、起動済みのペインにも編集が届く。tools/list の
// 説明文に載せる案は採らない。hwc は定義の変更を通知できず、起動済みのペインには届かない。
export function roleCatalog(roles: DelegateRole[]): RoleCatalog {
  return {
    roles: roles.map(({ name, hint }) => ({ name, hint })),
    fallback: "合うロールが無ければ role を省く。呼び出し元と同じエージェントを既定で起動する。",
  };
}

export type ResolvedLaunch = {
  agent: LaunchAgentKind;
  model: AgentModel | null;
  effort: string | null;
  // 起動時にシステムプロンプトの末尾へ足す。null なら足さない。
  systemPrompt: string | null;
  // 起動に使ったロール。省いたときと、無い名前のときは null。
  role: string | null;
  // 呼び出し元へ伝える注記。モデルが読み、ユーザーに伝えられるよう、何で起動したかを書く。
  note: string | null;
};

function defaultsLabel(agent: LaunchAgentKind, defaults: LaunchDefaults): string {
  const source = defaults[agent] === undefined ? "CLI の既定" : "エージェント画面の既定";
  return `${AGENT_LABELS[agent]}（${source}）`;
}

// role を省いたときと、無い名前のときは、呼び出し元と同じエージェントをエージェント画面の既定で
// 起動する。無い名前を断る案は採らない。親は list_roles の名前を写して渡すので、無い名前の多くは
// 合うロールが無い依頼で、そのとき欲しいのは既定での起動だから。親のモデルとエフォートは引き継がない。
// hwc は親のエフォートを確実には読めない（BFF の再起動で消え、手で起動したペインは分からない）。
export function resolveRoleLaunch(
  caller: LaunchAgentKind,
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

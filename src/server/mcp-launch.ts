import {
  AGENT_LABELS,
  type AgentModel,
  type DelegationAgent,
  MCP_CALLER_AGENTS,
  supportsMcpCaller,
} from "../shared/agents";
import type { AgentModelsClient } from "./agent-models";
import {
  type ClaudeSettingsProvider,
  createPane,
  type DefaultLaunchTracker,
  type PiMcpProvider,
  type SystemPromptProvider,
} from "./create-pane";
import type { PaneClient } from "./herdr/panes";
import { HerdrError } from "./herdr/socket";
import type { StateStore } from "./herdr/state";
import type { LaunchDefaultsStore } from "./launch-defaults";
import type { DelegateRolesStore } from "./delegate-roles";
import type { createLaunchModels } from "./launch-models";
import { resolveMcpCaller, type McpCaller } from "./mcp-caller";
import { resolveRoleLaunch } from "./mcp-roles";
import { MAX_PANE_NAME } from "./routes/panes-request";

export type LaunchDeps = {
  store: Pick<StateStore, "refresh" | "chatSource">;
  panes: Pick<PaneClient, "createTab" | "startAgent" | "rename" | "directory">;
  launchDefaults: Pick<LaunchDefaultsStore, "get">;
  roles: Pick<DelegateRolesStore, "get">;
  // 本文を書き出したファイルのパスを返す。書けなければ投げる。
  rolePromptFile: (prompt: string) => string;
  launchModels: Pick<ReturnType<typeof createLaunchModels>, "select">;
  models?: AgentModelsClient;
  piDefaults?: DefaultLaunchTracker;
  claudeSettings?: ClaudeSettingsProvider;
  piMcp?: PiMcpProvider;
  systemPrompt?: SystemPromptProvider;
};

// rejected は Herdr が断った（作っていない）。unknown_outcome は、作れたか分からない。
// agent_start_failed と pane_rename_failed は、タブが残っている（target にペイン ID を添える）。
export type LaunchCode =
  | "invalid_arguments"
  | "caller_unknown"
  | "unsupported_agent"
  | "role_required"
  | "role_not_found"
  | "state_unavailable"
  | "prompt_unavailable"
  | "rejected"
  | "unknown_outcome"
  | "agent_start_failed"
  | "pane_rename_failed";

// role は起動に使ったロールで、省いたときと無い名前のときは null。note と requested（無い名前）は
// そのときだけ載せる。会話の起動結果の行は、この戻り値から作る（src/shared/launch-notice.ts）。
export type LaunchOutcome =
  | {
      launched: true;
      target: string;
      agent: DelegationAgent;
      role: string | null;
      model: AgentModel | null;
      effort: string | null;
      requested?: string;
      note?: string;
    }
  | {
      launched: false;
      code: LaunchCode;
      message: string;
      target?: string;
      availableRoles?: string[];
    };

const fail = (code: LaunchCode, message: string, target?: string): LaunchOutcome => ({
  launched: false,
  code,
  message,
  ...(target === undefined ? {} : { target }),
});

const MCP_CALLER_LABELS = MCP_CALLER_AGENTS.map((agent) => AGENT_LABELS[agent]).join(" / ");

type LaunchInput = { name: string | null; role: string | null };

// 空の文字列は省いたものとして扱う。
function optionalText(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function parseLaunch(args: unknown): LaunchInput | null {
  if (args === undefined || args === null) return { name: null, role: null };
  if (typeof args !== "object" || Array.isArray(args)) return null;
  const { name: rawName, role: rawRole } = args as { name?: unknown; role?: unknown };
  const name = optionalText(rawName);
  const role = optionalText(rawRole);
  if (name === undefined || role === undefined) return null;
  if (name !== null && [...name].length > MAX_PANE_NAME) return null;
  return { name, role };
}

export function createLaunchAgent(deps: LaunchDeps) {
  return async (caller: McpCaller, args: unknown): Promise<LaunchOutcome> => {
    const input = parseLaunch(args);
    if (input === null) {
      return fail(
        "invalid_arguments",
        `name は ${MAX_PANE_NAME} 文字以内の文字列、role は文字列にしてください。`,
      );
    }

    // 作る先のスペースは、起動の直前に読み直した Herdr の状態で決める。
    let state;
    try {
      state = await deps.store.refresh();
    } catch {
      return fail("state_unavailable", "Herdr の状態を取得できなかったので、起動していません。");
    }
    const from = resolveMcpCaller(state.workspaces, caller, deps.store.chatSource);
    if (from === null) {
      return fail("caller_unknown", "呼び出し元のペインを特定できなかったので、起動していません。");
    }
    const callerAgent = from.pane.agent;
    if (!supportsMcpCaller(callerAgent)) {
      return fail(
        "unsupported_agent",
        `このエージェントからは起動できません（対応: ${MCP_CALLER_LABELS}）。`,
      );
    }

    const roles = deps.roles.get();
    const resolved = resolveRoleLaunch(callerAgent, input.role, roles, deps.launchDefaults.get());
    if (resolved === null) {
      const availableRoles = roles.map(({ name }) => name);
      const reason =
        input.role === null
          ? "role の指定がありません。"
          : `「${input.role}」というロールがありません。`;
      const hint =
        availableRoles.length === 0
          ? "使えるロールがありません。設定画面で委譲ロールを追加してください。"
          : `使えるロール: ${availableRoles.join("、")}`;
      return {
        launched: false,
        code: input.role === null ? "role_required" : "role_not_found",
        message: `${reason}Antigravity から起動するには設定済みのロールを指定してください。${hint}`,
        availableRoles,
      };
    }
    const { agent, model, effort, systemPrompt, role, note } = resolved;
    // タブ名を省いたときは、ロール名を付ける。子のペインがどのロールかは、タブ名でだけ見せる。
    const name = input.name ?? role;
    // タブを作る前に書く。書けないまま起動すると、人が決めた指示の無いエージェントが動き出す。
    let systemPromptFile: string | null = null;
    if (systemPrompt !== null) {
      try {
        systemPromptFile = deps.rolePromptFile(systemPrompt);
      } catch {
        return fail(
          "prompt_unavailable",
          "ロールのプロンプトを書き出せなかったので、起動していません。",
        );
      }
    }
    try {
      const result = await createPane(
        deps.panes,
        from.workspace.id,
        { name, agent, model, effort, systemPromptFile },
        deps.models,
        deps.piDefaults,
        deps.claudeSettings,
        deps.piMcp,
        deps.systemPrompt,
      );
      // 名前の付け直しに失敗しても、エージェントは起動している。
      if (result.ok || result.error === "pane_rename_failed") {
        deps.launchModels.select(result.paneId, agent, model, effort);
      }
      if (result.ok) {
        return {
          launched: true,
          target: result.paneId,
          agent,
          role,
          model,
          effort,
          ...(role === null && input.role !== null ? { requested: input.role } : {}),
          ...(note === null ? {} : { note }),
        };
      }
      return result.error === "agent_start_failed"
        ? fail(
            "agent_start_failed",
            `タブ ${result.paneId} は作りましたが、エージェントを起動できませんでした。シェルのまま残っています。ロールや起動既定のモデルが使えない場合もここで失敗します。`,
            result.paneId,
          )
        : fail(
            "pane_rename_failed",
            `${result.paneId} でエージェントは起動しましたが、名前を付けられませんでした。`,
            result.paneId,
          );
    } catch (error) {
      // 例外になるのは、タブの作成だけ。Herdr の応答で断られたと分かったものだけを「作っていない」
      // にし、期限切れと切断は、作れたか分からないので、確かめずに繰り返させない。
      if (error instanceof HerdrError) {
        return fail("rejected", `Herdr が受け付けませんでした（${error.code}）。作っていません。`);
      }
      return fail(
        "unknown_outcome",
        "タブができたか分かりません。`herdr pane list` で確かめるまで、同じ操作を繰り返さないでください。",
      );
    }
  };
}

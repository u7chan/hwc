import {
  type AgentModel,
  type DelegationAgent,
  MCP_CALLER_LABELS,
  modelKey,
  supportsMcpCaller,
} from "../shared/agents";
import { isModelAllowed } from "../shared/model-allowlist";
import type { AgentModelsClient } from "./agent-models";
import {
  type AgyMcpProvider,
  type ClaudeSettingsProvider,
  type CodexReplyLaunch,
  createPane,
  type DefaultLaunchTracker,
  type PiMcpProvider,
  type SystemPromptProvider,
} from "./create-pane";
import { agentLineBytes, codexArgs, codexModelArgs, MAX_AGENT_LINE_BYTES } from "./codex-launch";
import { trustedCheckoutOnLaunch } from "./folder-trust";
import type { PaneClient } from "./herdr/panes";
import { HerdrError } from "./herdr/socket";
import type { StateStore } from "./herdr/state";
import type { LaunchDefaultsStore } from "./launch-defaults";
import type { DelegateRolesStore } from "./delegate-roles";
import type { createLaunchModels } from "./launch-models";
import type { ModelAllowlistStore } from "./model-allowlist";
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
  // 一覧から外したモデルは、委譲でも起動しない。省略すると絞らない。
  allowlist?: Pick<ModelAllowlistStore, "allowed">;
  models?: AgentModelsClient;
  piDefaults?: DefaultLaunchTracker;
  claudeSettings?: ClaudeSettingsProvider;
  piMcp?: PiMcpProvider;
  agyMcp?: AgyMcpProvider;
  codexReply?: CodexReplyLaunch;
  systemPrompt?: SystemPromptProvider;
};

// rejected は Herdr が断った（作っていない）。unknown_outcome は、作れたか分からない。
// agent_start_failed と pane_rename_failed は、タブが残っている（target にペイン ID を添える）。
export type LaunchCode =
  | "invalid_arguments"
  | "caller_unknown"
  | "unsupported_agent"
  | "state_unavailable"
  | "prompt_unavailable"
  | "prompt_too_long"
  | "model_not_allowed"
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
    };

const fail = (code: LaunchCode, message: string, target?: string): LaunchOutcome => ({
  launched: false,
  code,
  message,
  ...(target === undefined ? {} : { target }),
});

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
  return async (caller: McpCaller, args: unknown) => {
    const input = parseLaunch(args);
    if (input === null) {
      return {
        outcome: fail(
          "invalid_arguments",
          `name は ${MAX_PANE_NAME} 文字以内の文字列、role は文字列にしてください。`,
        ),
        pane: null,
      };
    }

    // 作る先のスペースは、起動の直前に読み直した Herdr の状態で決める。
    let state;
    try {
      state = await deps.store.refresh();
    } catch {
      return {
        outcome: fail(
          "state_unavailable",
          "Herdr の状態を取得できなかったので、起動していません。",
        ),
        pane: null,
      };
    }
    const from = resolveMcpCaller(state.workspaces, caller, deps.store.chatSource);
    if (from === null) {
      return {
        outcome: fail(
          "caller_unknown",
          "呼び出し元のペインを特定できなかったので、起動していません。",
        ),
        pane: null,
      };
    }
    // 呼び出し元の記録に使う。agy は会話 ID から引いた結果がここで決まる。
    const pane = from.pane.id;
    const stop = (code: LaunchCode, message: string, target?: string) => ({
      outcome: fail(code, message, target),
      pane,
    });
    const callerAgent = from.pane.agent;
    if (!supportsMcpCaller(callerAgent)) {
      return stop(
        "unsupported_agent",
        `このエージェントからは起動できません（対応: ${MCP_CALLER_LABELS}）。`,
      );
    }

    const { agent, model, effort, systemPrompt, role, note } = resolveRoleLaunch(
      callerAgent,
      input.role,
      deps.roles.get(),
      deps.launchDefaults.get(),
    );
    // タブを作る前に断る。作ったあとで断ると、何も動かないシェルのタブが残る。
    if (
      model !== null &&
      deps.allowlist !== undefined &&
      !isModelAllowed(deps.allowlist.allowed(agent), model)
    ) {
      return stop(
        "model_not_allowed",
        `${modelKey(model)} は一覧から外れているため、起動していません。hwc の設定でこのモデルを許可するか、別のモデルを使うロールにしてください。`,
      );
    }
    // タブ名を省いたときは、ロール名を付ける。子のペインがどのロールかは、タブ名でだけ見せる。
    const name = input.name ?? role;
    // Codex・OpenCode は、ファイルでなく本文のまま渡す（docs/adr/mcp-server.md）。
    const inline = agent === "codex" || agent === "opencode";
    const rolePrompt = inline ? systemPrompt : null;
    // 起動引数に収まらないロールで、タブを作らない。毎回同じ結果になるので、シェルのタブを残さない。
    // launch_agent は autoReview を渡さないので、起動側と同じ組み立てで測れる。
    if (
      agent === "codex" &&
      rolePrompt !== null &&
      agentLineBytes(
        "codex",
        codexArgs({
          reply: deps.codexReply?.args() ?? [],
          autoReview: false,
          extra: model === null ? [] : codexModelArgs(model, effort),
          role: rolePrompt,
        }),
      ) > MAX_AGENT_LINE_BYTES
    ) {
      return stop(
        "prompt_too_long",
        "ロールの指示が長く、Codex の起動引数に収まらないので、起動していません。指示を短くするか、別のプロバイダーのロールにしてください。",
      );
    }
    // タブを作る前に書く。書けないまま起動すると、人が決めた指示の無いエージェントが動き出す。
    let systemPromptFile: string | null = null;
    if (systemPrompt !== null && !inline) {
      try {
        systemPromptFile = deps.rolePromptFile(systemPrompt);
      } catch {
        return stop(
          "prompt_unavailable",
          "ロールのプロンプトを書き出せなかったので、起動していません。",
        );
      }
    }
    try {
      const result = await createPane(
        deps.panes,
        from.workspace.id,
        {
          name,
          agent,
          model,
          effort,
          systemPromptFile,
          rolePrompt,
          trustedCheckout: trustedCheckoutOnLaunch(from.workspace),
        },
        deps.models,
        deps.piDefaults,
        deps.claudeSettings,
        deps.piMcp,
        deps.systemPrompt,
        deps.agyMcp,
        deps.codexReply,
      );
      // 名前の付け直しに失敗しても、エージェントは起動している。
      if (result.ok || result.error === "pane_rename_failed") {
        deps.launchModels.select(result.paneId, agent, model, effort);
      }
      if (result.ok) {
        const outcome: LaunchOutcome = {
          launched: true,
          target: result.paneId,
          agent,
          role,
          model,
          effort,
          ...(role === null && input.role !== null ? { requested: input.role } : {}),
          ...(note === null ? {} : { note }),
        };
        return {
          outcome,
          pane,
        };
      }
      return result.error === "agent_start_failed"
        ? stop(
            "agent_start_failed",
            `タブ ${result.paneId} は作りましたが、エージェントを起動できませんでした。シェルのまま残っています。ロールや起動既定のモデルが使えない場合、ロールの指示を渡せない場合もここで失敗します。`,
            result.paneId,
          )
        : stop(
            "pane_rename_failed",
            `${result.paneId} でエージェントは起動しましたが、名前を付けられませんでした。`,
            result.paneId,
          );
    } catch (error) {
      // 例外になるのは、タブの作成だけ。Herdr の応答で断られたと分かったものだけを「作っていない」
      // にし、期限切れと切断は、作れたか分からないので、確かめずに繰り返させない。
      if (error instanceof HerdrError) {
        return stop("rejected", `Herdr が受け付けませんでした（${error.code}）。作っていません。`);
      }
      return stop(
        "unknown_outcome",
        "タブができたか分かりません。`herdr pane list` で確かめるまで、同じ操作を繰り返さないでください。",
      );
    }
  };
}

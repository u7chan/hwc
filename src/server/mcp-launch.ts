import type { AgentModel } from "../shared/agents";
import type { LaunchDefaults } from "../shared/launch-defaults";
import type { AgentModelsClient } from "./agent-models";
import { type ClaudeSettingsProvider, createPane } from "./create-pane";
import type { PaneClient } from "./herdr/panes";
import { HerdrError } from "./herdr/socket";
import type { StateStore } from "./herdr/state";
import type { LaunchDefaultsStore } from "./launch-defaults";
import type { createLaunchModels } from "./launch-models";
import { locate } from "./mcp-delegate";
import { MAX_PANE_NAME } from "./routes/panes-request";

export type LaunchDeps = {
  store: Pick<StateStore, "refresh">;
  panes: Pick<PaneClient, "createTab" | "startAgent" | "rename" | "directory">;
  launchDefaults: Pick<LaunchDefaultsStore, "get">;
  launchModels: Pick<ReturnType<typeof createLaunchModels>, "select">;
  models?: AgentModelsClient;
  claudeSettings?: ClaudeSettingsProvider;
};

// rejected は Herdr が断った（作っていない）。unknown_outcome は、作れたか分からない。
// agent_start_failed と pane_rename_failed は、タブが残っている（target にペイン ID を添える）。
export type LaunchCode =
  | "invalid_arguments"
  | "caller_unknown"
  | "state_unavailable"
  | "rejected"
  | "unknown_outcome"
  | "agent_start_failed"
  | "pane_rename_failed";

export type LaunchOutcome =
  | { launched: true; target: string; agent: "claude" }
  | { launched: false; code: LaunchCode; message: string; target?: string };

const fail = (code: LaunchCode, message: string, target?: string): LaunchOutcome => ({
  launched: false,
  code,
  message,
  ...(target === undefined ? {} : { target }),
});

// 呼び出し側には選ばせない。高価なモデルを LLM に選ばせず、人が設定画面で決めた値だけを使う。
// 未設定なら CLI の既定で起動する（docs/adr/agent-launch.md）。
export function resolveLaunch(defaults: LaunchDefaults): {
  agent: "claude";
  model: AgentModel | null;
  effort: string | null;
} {
  const saved = defaults.claude;
  return { agent: "claude", model: saved?.model ?? null, effort: saved?.effort ?? null };
}

function parseLaunch(args: unknown): { name: string | null } | null {
  if (args === undefined || args === null) return { name: null };
  if (typeof args !== "object" || Array.isArray(args)) return null;
  const { name } = args as { name?: unknown };
  if (name === undefined || name === null) return { name: null };
  if (typeof name !== "string") return null;
  const trimmed = name.trim();
  if ([...trimmed].length > MAX_PANE_NAME) return null;
  return { name: trimmed === "" ? null : trimmed };
}

export function createLaunchAgent(deps: LaunchDeps) {
  return async (caller: string | null, args: unknown): Promise<LaunchOutcome> => {
    const input = parseLaunch(args);
    if (input === null) {
      return fail("invalid_arguments", `name は ${MAX_PANE_NAME} 文字以内の文字列にしてください。`);
    }

    // 作る先のスペースは、起動の直前に読み直した Herdr の状態で決める。
    let state;
    try {
      state = await deps.store.refresh();
    } catch {
      return fail("state_unavailable", "Herdr の状態を取得できなかったので、起動していません。");
    }
    const from = caller === null ? null : locate(state.workspaces, caller);
    if (from === null) {
      return fail("caller_unknown", "呼び出し元のペインを特定できなかったので、起動していません。");
    }

    const { agent, model, effort } = resolveLaunch(deps.launchDefaults.get());
    try {
      const result = await createPane(
        deps.panes,
        from.workspace.id,
        { name: input.name, agent, model, effort },
        deps.models,
        undefined,
        deps.claudeSettings,
      );
      // 名前の付け直しに失敗しても、エージェントは起動している。
      if (result.ok || result.error === "pane_rename_failed") {
        deps.launchModels.select(result.paneId, agent, model, effort);
      }
      if (result.ok) return { launched: true, target: result.paneId, agent };
      return result.error === "agent_start_failed"
        ? fail(
            "agent_start_failed",
            `タブ ${result.paneId} は作りましたが、エージェントを起動できませんでした。シェルのまま残っています。起動既定のモデルが使えない場合もここで失敗します。`,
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

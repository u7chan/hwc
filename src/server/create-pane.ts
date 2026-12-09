import {
  agentNameForPane,
  isAgentNotReady,
  isAgentPaneBusy,
  type PaneClient,
  restartAgentName,
} from "./herdr/panes";
import { type AgentKind, type AgentModel, supportsModelSelection } from "../shared/agents";
import type { AgentModelsClient } from "./agent-models";
import type { ClaudeLaunch } from "./claude-settings";
import { herdrNoteText } from "./herdr-note";
import type { PiDefaultsStore } from "./pi-defaults";
import type { ReplyRoutes } from "./reply-route";

export type CreateTabRequest = {
  name: string | null;
  agent: AgentKind | null;
  model?: AgentModel | null;
  effort?: string | null;
  // Codex の承認を自動レビューに任せる。サンドボックスは外さない。
  autoReview?: boolean;
  // システムプロンプトの末尾へ足すファイル。Claude・Antigravity・Pi が受け取る（docs/adr/mcp-server.md）。
  systemPromptFile?: string | null;
};

// 既存のシェルペインで起動する要求。ペインは作らず名前も変えない。
export type StartRequest = {
  agent: AgentKind;
  model: AgentModel | null;
  effort: string | null;
  autoReview?: boolean;
  // 作成直後の起動だけ true。シェルが agent.start を受け付けるまで待つ。
  waitForShell: boolean;
};

// 起動の前後でだけ預かりを置き引きする。表示の解決は既定モデルの口が持つ。
export type DefaultLaunchTracker = Pick<PiDefaultsStore, "remember" | "forget">;

// Codex の返却ツールの差し込み。args は、スイッチが無効なら空。差し込んだペインだけを routes に預ける。
export type CodexReplyLaunch = {
  args: () => string[];
  routes: Pick<ReplyRoutes, "remember" | "forget">;
};

type CreationClient = Pick<PaneClient, "createTab" | "startAgent" | "rename" | "directory">;

// 新規タブと、ワークツリー・スペースの新規作成で作った root pane の両方に使う。ペインは既にある前提で、
// エージェントの起動と表示名の付与だけを行う。
export type SetupClient = Pick<PaneClient, "startAgent" | "rename" | "directory">;

// hwc が所有する Claude の設定ファイルと mod を用意する。ユーザーの設定は触らない。
export type ClaudeSettingsProvider = () => Promise<ClaudeLaunch>;

// hwc が所有する Pi の MCP 拡張ファイルを用意する。MCP が無効のときは null を返す。
export type PiMcpProvider = () => Promise<string | null>;

export type AgyMcpProvider = (
  rolePromptFile: string | null,
  systemPrompt?: SystemPromptProvider,
) => Promise<string[] | null>;

export type SystemPromptProvider = (
  rolePromptFile: string | null,
  mcpInjected: boolean,
) => Promise<string | null>;

export type PaneSetupFailure = "agent_start_failed" | "pane_rename_failed";

// エージェント名と、シェルの準備待ちを見るか。作成直後か、既存のシェルかで変わる。
export type SetupOptions = { agentName: string; waitForShell: boolean };

type CreatePaneResult =
  | { ok: true; paneId: string }
  | { ok: false; error: PaneSetupFailure; paneId: string };

export async function createPane(
  panes: CreationClient,
  workspaceId: string,
  request: CreateTabRequest,
  models?: AgentModelsClient,
  piDefaults?: DefaultLaunchTracker,
  claudeSettings?: ClaudeSettingsProvider,
  piMcp?: PiMcpProvider,
  systemPrompt?: SystemPromptProvider,
  agyMcp?: AgyMcpProvider,
  codexReply?: CodexReplyLaunch,
): Promise<CreatePaneResult> {
  const created = await panes.createTab({ workspaceId });
  const error = await setupPane(
    panes,
    created.paneId,
    request,
    models,
    piDefaults,
    undefined,
    claudeSettings,
    piMcp,
    systemPrompt,
    agyMcp,
    codexReply,
  );

  return error === null
    ? { ok: true, paneId: created.paneId }
    : { ok: false, error, paneId: created.paneId };
}

// 既存のシェルペインで起動する。ペインは作らないので、分割も名前の付け直しもしない。
// 起動に使った名前を返す。呼び出し元は、その名前の相手にだけ引継ぎ文を送る。
export async function startAgentInPane(
  panes: SetupClient,
  paneId: string,
  request: StartRequest,
  models?: AgentModelsClient,
  piDefaults?: DefaultLaunchTracker,
  claudeSettings?: ClaudeSettingsProvider,
  piMcp?: PiMcpProvider,
  systemPrompt?: SystemPromptProvider,
  agyMcp?: AgyMcpProvider,
  codexReply?: CodexReplyLaunch,
): Promise<{ failure: PaneSetupFailure | null; agentName: string }> {
  const agentName = restartAgentName(paneId);
  const failure = await setupPane(
    panes,
    paneId,
    {
      name: null,
      agent: request.agent,
      model: request.model,
      effort: request.effort,
      autoReview: request.autoReview,
    },
    models,
    piDefaults,
    { agentName, waitForShell: request.waitForShell },
    claudeSettings,
    piMcp,
    systemPrompt,
    agyMcp,
    codexReply,
  );
  return { failure, agentName };
}

// 起動に失敗しても、作成済みのペインは表示名を付けて残す。
export async function setupPane(
  panes: SetupClient,
  paneId: string,
  request: CreateTabRequest,
  models?: AgentModelsClient,
  piDefaults?: DefaultLaunchTracker,
  options: SetupOptions = { agentName: agentNameForPane(paneId), waitForShell: true },
  claudeSettings?: ClaudeSettingsProvider,
  piMcp?: PiMcpProvider,
  systemPrompt?: SystemPromptProvider,
  agyMcp?: AgyMcpProvider,
  codexReply?: CodexReplyLaunch,
): Promise<PaneSetupFailure | null> {
  let error: PaneSetupFailure | null = null;

  if (request.agent !== null) {
    // 既定モデルの預かりは、エージェントが検出されて会話の取得が始まる前に置く。
    // 起動後に置くと、名前の付け直しを待つ間の最初の取得が預かりより先に届く。
    const defaultLaunch = request.agent === "pi" && request.model == null;
    if (defaultLaunch) piDefaults?.remember(paneId);
    // Codex の分岐は、起動のたびに置くか捨てる。Codex 以外への入れ替えでも前の預かりを残さない。
    if (request.agent !== "codex") codexReply?.routes.forget(paneId);
    try {
      let args: string[] | undefined;
      if (request.model != null) {
        if (!models || !supportsModelSelection(request.agent))
          throw new Error("Model selection is unavailable");
        const directory = await panes.directory({ paneId });
        args = await models.startArgs(
          request.agent,
          request.model,
          directory,
          request.effort ?? null,
        );
      } else if (request.agent === "opencode" && models) {
        // モデルを指定する起動と違い、守る指定が無いので、準備できなくても起動は続ける。
        const directory = await panes.directory({ paneId }).catch(() => null);
        if (directory !== null) args = await models.openCodeSession?.(directory);
      }
      if (request.agent === "codex") {
        const replyArgs = codexReply?.args() ?? [];
        if (replyArgs.length > 0) codexReply?.routes.remember(paneId, request.agent);
        else codexReply?.routes.forget(paneId);
        // 共有デーモンのフックは別ペインの環境を引き継ぎ、会話 ID を誤ったペインに報告する。
        // 更新の確認は起動を止めたままになり、hwc の端末出力からは答えられない。
        args = [
          "--no-daemon",
          "--config",
          "check_for_update_on_startup=false",
          // ファイルで渡す `model_instructions_file` は Codex の既定の指示を置き換える。固定のノートは
          // JSON の文字列がそのまま TOML の基本文字列になる。利用者が書くロールの指示を載せるときは、
          // DEL と孤立サロゲートは JSON と TOML で扱いが違うので見直す（docs/adr/mcp-server.md）。
          "--config",
          `developer_instructions=${JSON.stringify(herdrNoteText(null, false))}`,
          ...replyArgs,
          // 承認要求を別のレビュアーが判定する。作業ディレクトリの外やネットワークは
          // 引き続き制限され、危険なものは拒否される（docs/adr/codex-integration.md）。
          ...(request.autoReview === true ? ["--approve-for-me"] : []),
          ...(args ?? []),
        ];
      }
      let mcpArgs: string[] = [];
      if (request.agent === "claude" && claudeSettings !== undefined) {
        // 応答待ちを読むための hook と、生成中の速度・使用量を書く mod。足せなくても起動は続け、
        // カードと速度が出ず端末出力のままになる。
        const launch = await claudeSettings().catch(() => null);
        if (launch !== null) {
          // 値は可変長の引数なので、次のフラグで閉じられるよう --settings の前に置く。
          if (launch.mcpConfig !== null) mcpArgs = ["--mcp-config", launch.mcpConfig];
          args = [
            "--settings",
            launch.settings,
            ...(launch.pluginDir === null ? [] : ["--plugin-dir", launch.pluginDir]),
            ...(args ?? []),
          ];
        }
      }
      if (request.agent === "pi" && piMcp !== undefined) {
        // 拡張を用意できなくても、MCP なしで Pi の起動は続ける。
        const extension = await piMcp().catch(() => null);
        if (extension !== null) mcpArgs = ["-e", extension];
      }
      if (request.agent === "agy") {
        const roleFile = request.systemPromptFile ?? null;
        if (roleFile !== null) {
          if (agyMcp === undefined) throw new Error("Antigravity role prompt is unavailable");
          mcpArgs = (await agyMcp(roleFile, systemPrompt)) ?? [];
          if (mcpArgs.length === 0) throw new Error("Antigravity role prompt is unavailable");
        } else if (agyMcp !== undefined) {
          mcpArgs = (await agyMcp(null, systemPrompt).catch(() => null)) ?? [];
        }
      }
      const mcpInjected = mcpArgs.length > 0;
      if (mcpInjected) args = [...mcpArgs, ...(args ?? [])];
      if (request.agent === "claude" || request.agent === "pi") {
        // スイッチを読み直すと、実際の起動引数と委譲の案内が食い違う。
        const prepared = await systemPrompt?.(request.systemPromptFile ?? null, mcpInjected).catch(
          () => null,
        );
        const file = prepared ?? request.systemPromptFile ?? null;
        if (file !== null) {
          // Pi にはファイル用のフラグが無く、値が実在するパスなら中身を読む。
          const flag =
            request.agent === "claude" ? "--append-system-prompt-file" : "--append-system-prompt";
          args = [...(args ?? []), flag, file];
        }
      }
      await panes.startAgent({
        paneId,
        kind: request.agent,
        // 表示名は日本語や空白を許すため、Herdr のエージェント名には使わない。
        name: options.agentName,
        // 待つのは分割直後だけ。既存のシェルでは待たずに拒否を返す。
        ...(options.waitForShell ? {} : { waitForShell: false }),
        ...(args === undefined ? {} : { args }),
      });
    } catch (failure) {
      // 既存のシェルで前景のコマンドが動いている。呼び出し側が 409 として返せるようにする。
      if (defaultLaunch && !isAgentNotReady(failure)) piDefaults?.forget(paneId);
      if (request.agent === "codex" && !isAgentNotReady(failure)) codexReply?.routes.forget(paneId);
      if (!options.waitForShell && isAgentPaneBusy(failure)) throw failure;
      // 初回の trust / login 待ちでもエージェント自体は起動している。
      if (!isAgentNotReady(failure)) error = "agent_start_failed";
    }
  }

  // 起動に失敗しても作成済みのペインは残し、指定された表示名を付ける。
  if (request.name !== null) {
    try {
      await panes.rename({ paneId, label: request.name });
    } catch {
      // 両方失敗した場合は、名前よりエージェントの起動失敗を優先して知らせる。
      error ??= "pane_rename_failed";
    }
  }

  return error;
}

import { readFile } from "node:fs/promises";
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
import type { EndpointLaunch } from "./endpoint-launch";
import { agentLineBytes, codexArgs, MAX_AGENT_LINE_BYTES } from "./codex-launch";
import { isInsideCheckout } from "./folder-trust";
import { herdrNoteText } from "./herdr-note";
import type { PiDefaultsStore } from "./pi-defaults";
import type { ReplyRoutes } from "./reply-route";

export type CreateTabRequest = {
  name: string | null;
  agent: AgentKind | null;
  model?: AgentModel | null;
  effort?: string | null;
  // 画面はタブの作成を先に返し、起動は後続の /agent に任せる。その予定のモデルを
  // 作成前に検査するためだけの印で、真のときは起動しない（docs/adr/agent-launch.md）。
  deferStart?: boolean;
  // 起動する cwd がこのチェックアウトの中なら、フォルダ信頼確認を出さずに信頼済みで起動する。
  // 入れるのは、Herdr が管理する linked worktree のパスだけ（docs/adr/antigravity-integration.md）。
  trustedCheckout?: string | null;
  // Codex の承認を自動レビューに任せる。サンドボックスは外さない。
  autoReview?: boolean;
  // システムプロンプトの末尾へ足すファイル。Claude・Antigravity・Pi が受け取る（docs/adr/mcp-server.md）。
  systemPromptFile?: string | null;
  // 委譲ロールの指示の本文。Codex・OpenCode が受け取る。ファイルで渡す口が無いので本文のまま持ち、
  // 渡せないときは起動を失敗にする（指示の無いまま起動させない）。
  rolePrompt?: string | null;
  // Claude を向ける接続先。モデルとエフォートはここが持つ値で起動し、model と effort の候補照合は
  // しない。設定を用意できないときは起動を失敗にする（docs/adr/model-endpoints.md）。
  endpoint?: EndpointLaunch | null;
};

// 既存のシェルペインで起動する要求。ペインは作らず名前も変えない。
export type StartRequest = {
  agent: AgentKind;
  model: AgentModel | null;
  effort: string | null;
  autoReview?: boolean;
  // 起動する cwd を信頼済みにしてよいチェックアウト。CreateTabRequest の同名の項目と同じ。
  trustedCheckout?: string | null;
  // 利用者が選んだシステムプロンプトの渡し方。CreateTabRequest の同名の項目と同じ。
  systemPromptFile?: string | null;
  rolePrompt?: string | null;
  endpoint?: EndpointLaunch | null;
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
export type ClaudeSettingsProvider = (endpoint?: EndpointLaunch | null) => Promise<ClaudeLaunch>;

// hwc が所有する Pi の MCP 拡張ファイルを用意する。MCP が無効のときは null を返す。
export type PiMcpProvider = () => Promise<string | null>;

export type AgyMcpProvider = (
  rolePromptFile: string | null,
  systemPrompt?: SystemPromptProvider,
  trustedWorkspace?: string | null,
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
      trustedCheckout: request.trustedCheckout,
      systemPromptFile: request.systemPromptFile,
      rolePrompt: request.rolePrompt,
      endpoint: request.endpoint,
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
      // agy はフォルダ信頼にも cwd を使う。同じペインの cwd を 2 回引かない。
      let pendingDirectory: Promise<string> | null = null;
      const paneDirectory = () => (pendingDirectory ??= panes.directory({ paneId }));
      // Codex は codexArgs が組み立てる。OpenCode には、モデルの指定によらず同じ本文を渡す。
      const roleInstructions =
        request.agent === "opencode" && request.rolePrompt != null
          ? herdrNoteText(request.rolePrompt, false)
          : undefined;
      const endpoint = request.agent === "claude" ? (request.endpoint ?? null) : null;
      if (endpoint !== null) {
        // エフォートは起動設定の env が持つ。
        args = ["--model", endpoint.model];
      } else if (request.model != null) {
        if (!models || !supportsModelSelection(request.agent))
          throw new Error("Model selection is unavailable");
        const directory = await paneDirectory();
        const effort = request.effort ?? null;
        args =
          roleInstructions === undefined
            ? await models.startArgs(request.agent, request.model, directory, effort)
            : await models.startArgs(
                request.agent,
                request.model,
                directory,
                effort,
                roleInstructions,
              );
      } else if (request.agent === "opencode" && (models || roleInstructions !== undefined)) {
        if (roleInstructions === undefined) {
          // モデルを指定する起動と違い、守る指定が無いので、準備できなくても起動は続ける。
          const directory = await panes.directory({ paneId }).catch(() => null);
          if (directory !== null) args = await models?.openCodeSession?.(directory);
        } else {
          // ロールの指示が無いまま、人が決めた役のエージェントを動かさない。
          if (!models?.openCodeSession)
            throw new Error("OpenCode role instructions are unavailable");
          args = await models.openCodeSession(await panes.directory({ paneId }), roleInstructions);
        }
      }
      if (request.agent === "codex") {
        const replyArgs = codexReply?.args() ?? [];
        if (replyArgs.length > 0) codexReply?.routes.remember(paneId, request.agent);
        else codexReply?.routes.forget(paneId);
        args = codexArgs({
          reply: replyArgs,
          autoReview: request.autoReview === true,
          extra: args ?? [],
          role: request.rolePrompt ?? null,
        });
        // 切れた引数で起動すると、ロールの指示が欠けたまま動き出す。
        if (agentLineBytes("codex", args) > MAX_AGENT_LINE_BYTES) {
          throw new Error("Codex launch arguments exceed the command line limit");
        }
      }
      let mcpArgs: string[] = [];
      if (request.agent === "claude" && (claudeSettings !== undefined || endpoint !== null)) {
        // 応答待ちを読むための hook と、生成中の速度・使用量を書く mod。足せなくても起動は続け、
        // カードと速度が出ず端末出力のままになる。接続先の起動は、設定が無いと Anthropic へ
        // 向くので、足せなければ失敗にする。
        if (claudeSettings === undefined) throw new Error("Endpoint settings are unavailable");
        const launch =
          endpoint === null
            ? await claudeSettings().catch(() => null)
            : await claudeSettings(endpoint);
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
        // cwd がチェックアウトの外なら信頼済みにしない。確認画面が出る、従来どおりの起動に倒す。
        const checkout = request.trustedCheckout ?? null;
        const trusted =
          checkout === null
            ? null
            : await paneDirectory()
                .then((directory) => (isInsideCheckout(directory, checkout) ? directory : null))
                .catch(() => null);
        if (roleFile !== null) {
          if (agyMcp === undefined) throw new Error("Antigravity role prompt is unavailable");
          mcpArgs = (await agyMcp(roleFile, systemPrompt, trusted)) ?? [];
          if (mcpArgs.length === 0) throw new Error("Antigravity role prompt is unavailable");
        } else if (agyMcp !== undefined) {
          mcpArgs = (await agyMcp(null, systemPrompt, trusted).catch(() => null)) ?? [];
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
        // 退避先の役割ファイルが消えていたら、指示の無いまま起動しない。ノートだけが書けない場合の
        // 退避は残す（docs/adr/claude-integration.md）。
        if (prepared === null && request.systemPromptFile != null) {
          await readFile(request.systemPromptFile);
        }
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

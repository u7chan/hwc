import { homedir } from "node:os";
import { join } from "node:path";
import type { Context, Env } from "hono";
import { getCookie } from "hono/cookie";
import type { SessionChatClient } from "../chat/contract";
import { createFolderTrust } from "../folder-trust";
import { createPaneDialogs } from "../pane-dialog";
import { createPermissionPrompts } from "../permission-prompt";
import { createLaunchModels } from "../launch-models";
import { createPiDefaults, loadPiDefaults, type PiDefaultsReader } from "../pi-defaults";
import { isInvalidRequest, isPaneNotFound, type PaneClient } from "../herdr/panes";
import { type AppState, findPane, type PaneState, type StateStore } from "../herdr/state";
import type { WorkspaceClient } from "../herdr/workspaces";
import type { WorktreeClient } from "../herdr/worktrees";
import type { PullRequestReader } from "../pull-request";
import {
  createDiscordSender,
  createNotificationSettingsStore,
  type DiscordSender,
  type NotificationSettingsStore,
} from "../notifications";
import type { GitClient } from "../git";
import { createProjectLister, type ProjectLister } from "../projects";
import {
  createRestartRunner,
  createRestartSettingsStore,
  type RestartRunner,
  type RestartSettingsStore,
} from "../restart";
import { createTemplatesStore, type TemplatesStore } from "../templates";
import { createLaunchDefaultsStore, type LaunchDefaultsStore } from "../launch-defaults";
import { createModelAllowlistStore, type ModelAllowlistStore } from "../model-allowlist";
import { createDelegateRolesStore, type DelegateRolesStore } from "../delegate-roles";
import { isEndpointSession } from "../chat/claude-endpoint";
import { createEndpointsStore, type EndpointsStore } from "../endpoints";
import { createSystemPromptsStore, type SystemPromptsStore } from "../system-prompts";
import { createUsageService, type UsageService } from "../usage/service";
import { DEFAULT_USAGE_PROVIDERS } from "../../shared/usage-providers";
import { createUsageProvidersStore, type UsageProvidersStore } from "../usage-providers";
import { createMcpSettingsStore, type McpSettingsStore } from "../mcp-settings";
import { createMcpCallLog, type McpCallLog } from "../mcp-calls";
import { defaultPreviewRoots } from "../message-files";
import { type AgentInstallReader, createAgentInstallReader } from "../agent-installs";
import type { AgentModelsClient } from "../agent-models";
import type { ClaudeModelLabelsReader } from "../claude-model-labels";
import { createEffortSwitcher } from "../effort-switch";
import { createModelSwitcher, hasLocalCommandOutputs } from "../model-switch";
import type {
  AgyMcpProvider,
  ClaudeSettingsProvider,
  PiMcpProvider,
  SystemPromptProvider,
} from "../create-pane";
import { createReplyRoutes } from "../reply-route";
import { defaultAttachmentsRoot, defaultStateRoot } from "../attachments";
import { SESSION_COOKIE, type Auth } from "../auth";
import { createActiveOrderStore, type ActiveOrderStore } from "../active-order";
import { createNewSessions } from "../new-session";

// Bun.serve は 10 秒間何も書かれない chunked 応答を打ち切る。状態が変わらない間も接続を
// 保つため、これより短い間隔でハートビートを送る。
export const SSE_HEARTBEAT_MS = 5_000;

// 再起動コマンドを起動するまでの猶予。応答の書き込みを終える前に走らせると、HWC 自身を
// 止めるコマンドの場合にその応答が落ちる。
export const RESTART_DELAY_MS = 100;

export type PlainContext = Context;
export type IdContext = Context<Env, "/:id">;
export type IdNameContext = Context<Env, "/:id/:name">;
export type PreviewContext = Context<Env, "/:id/:root/:path">;

export type AppContext = ReturnType<typeof createAppContext>;

// 既定が実物（実ファイル・実プロセス・実ネットワーク）の項目は、テストが触れないよう差し替える。
export type CreateAppOptions = {
  // 省略すると認証が外れてしまうので、既定は置かない。
  auth: Auth;
  store: StateStore;
  panes: PaneClient;
  worktrees: WorktreeClient;
  workspaces: WorkspaceClient;
  chat: SessionChatClient;
  // 以下の 4 つ（opencode・codex・agy・claude）は、読めない構成（サービスに届かない、別ユーザー・
  // 別ホスト）では渡さない。省略した CLI の会話は chat_unavailable（502）になるが、ペインの
  // 一覧と端末出力は使える。
  opencode?: SessionChatClient;
  codex?: SessionChatClient;
  agy?: SessionChatClient;
  claude?: SessionChatClient;
  models?: AgentModelsClient;
  // CLI が PATH にあるか。読めない構成は無い（PATH を引くだけ）ので、テストだけが差し替える。
  agentInstalls?: AgentInstallReader;
  // Claude の alias を表示名に解決する。読めない構成では null のまま。
  modelLabels?: ClaudeModelLabelsReader;
  // Claude の起動に足す hook の設定ファイルを用意する。テストでは実ファイルを書かないよう、
  // 渡さない（hook なしで起動する）。
  claudeSettings?: ClaudeSettingsProvider;
  // Pi の起動に足す MCP 拡張ファイルを用意する。テストでは実ファイルを書かないよう渡さない。
  piMcp?: PiMcpProvider;
  agyMcp?: AgyMcpProvider;
  // Codex の起動に足す、返却ツールだけの MCP の引数。スイッチが無効なら空。テストでは足さない。
  codexMcp?: () => string[];
  // OpenCode が結果を返すコマンド（ペイン ID まで）。入口が無ければ null。テストでは null。
  replyShell?: (paneId: string) => Promise<string | null>;
  // モデルの切り替えで hook と受け渡す置き場（docs/adr/claude-integration.md）。無い構成では
  // 切り替えない。
  claudeSwitchRoot?: string;
  // 接続先へ向けて起動したセッションの印の置き場。無い構成では、切り替えを拒まない。
  claudeEndpointRoot?: string;
  // pi の既定モデルは、チャット画面を開いたときに読む。
  loadPiDefaults?: PiDefaultsReader;
  // PR は gh の起動を伴うので、状態の取得経路には載せない。求めたときだけ引く。
  pullRequests?: PullRequestReader;
  // fetch / pull は状態を変えるので、状態の取得とは別の口から呼ぶ。
  git?: GitClient;
  // プロジェクト候補はペインの cwd を走査する。
  projects?: ProjectLister;
  revision?: string;
  sseHeartbeatMs?: number;
  attachmentsRoot?: string;
  // hwc が書き出すものの根。プレビューの根と重なっても、この下は配らない。
  stateRoot?: string;
  // エージェントが示したファイルを配信してよい追加の根（チェックアウトの外）。
  // 既定は /tmp と HWC_PREVIEW_ROOTS（docs/adr/file-serving.md）。
  previewRoots?: string[];
  notificationSettings?: NotificationSettingsStore;
  discordSender?: DiscordSender;
  restartSettings?: RestartSettingsStore;
  restart?: RestartRunner;
  restartDelayMs?: number;
  // 編集の rewind marker を待つ期限。
  editMarkerTimeoutMs?: number;
  templates?: TemplatesStore;
  launchDefaults?: LaunchDefaultsStore;
  // エージェントごとに、一覧へ出すモデル。省略すると絞らない。
  modelAllowlist?: ModelAllowlistStore;
  delegateRoles?: DelegateRolesStore;
  // Claude Code を向ける接続先（docs/adr/model-endpoints.md）。
  endpoints?: EndpointsStore;
  systemPrompts?: SystemPromptsStore;
  // 起動の記録の 1 行ずつ。省略すると何も出さない（docs/adr/system-prompts.md）。
  launchLog?: (line: string) => void;
  // 省略すると、プロンプトを持つロールは起動できない。
  rolePromptFile?: (prompt: string) => string;
  // システムプロンプトのファイル。ロールのプロンプトのパス（無ければ null）を受け、Herdr の
  // 最小を連結したファイルのパスを返す。省略すると、Herdr の最小は渡さない。
  systemPrompt?: SystemPromptProvider;
  usageProviders?: UsageProvidersStore;
  mcpSettings?: McpSettingsStore;
  // MCP の呼び出しの記録。呼び出しは hwc しか目撃できず、CLI の履歴からは作れない。
  mcpCalls?: McpCallLog;
  // 利用枠の取得。省略すると、取得元を持たない（何も取らない）。
  usage?: UsageService;
  // アクティブ一覧の並び。全端末で共有するので BFF が状態ディレクトリに持つ。
  activeOrder?: ActiveOrderStore;
  // 設定画面の候補を読むディレクトリ。
  homeDirectory?: string;
  // グローバルスキルを探すホーム。省略すると homeDirectory。E2E では架空のホームへ振り向け、
  // 実ホームのスキルを画面に出さない。
  skillsHome?: string;
};

export function createAppContext(options: CreateAppOptions) {
  const {
    auth,
    store,
    panes,
    worktrees,
    workspaces,
    chat,
    opencode,
    codex,
    agy,
    claude,
    models,
    agentInstalls = createAgentInstallReader(),
    modelLabels,
    claudeSettings,
    piMcp,
    agyMcp,
    codexMcp,
    replyShell = async () => null,
    claudeSwitchRoot,
    claudeEndpointRoot,
    pullRequests,
    git,
    projects = createProjectLister(),
    revision = "dev",
    sseHeartbeatMs = SSE_HEARTBEAT_MS,
    attachmentsRoot = defaultAttachmentsRoot(),
    stateRoot = defaultStateRoot(),
    previewRoots = defaultPreviewRoots(),
    notificationSettings = createNotificationSettingsStore({ read: () => null, write: () => {} }),
    discordSender = createDiscordSender(),
    restartSettings = createRestartSettingsStore({ read: () => null, write: () => {} }),
    restart = createRestartRunner(),
    restartDelayMs = RESTART_DELAY_MS,
    editMarkerTimeoutMs = 10_000,
    templates = createTemplatesStore({ read: () => null, write: () => {} }),
    launchDefaults = createLaunchDefaultsStore({ read: () => null, write: () => {} }),
    modelAllowlist = createModelAllowlistStore({ read: () => null, write: () => {} }),
    delegateRoles = createDelegateRolesStore({ read: () => null, write: () => {} }),
    endpoints = createEndpointsStore({
      data: { read: () => null, write: () => {} },
      secret: { read: () => null, write: () => {} },
    }),
    systemPrompts = createSystemPromptsStore({ read: () => null, write: () => {} }),
    launchLog = () => {},
    rolePromptFile = () => {
      throw new Error("role prompt file is unavailable");
    },
    systemPrompt = async () => null,
    usageProviders = createUsageProvidersStore({ read: () => null, write: () => {} }),
    mcpSettings = createMcpSettingsStore({ read: () => null, write: () => {} }),
    mcpCalls = createMcpCallLog(join(stateRoot, "mcp", "calls.jsonl")),
    usage = createUsageService({
      readers: {},
      enabled: () => DEFAULT_USAGE_PROVIDERS,
      installed: agentInstalls,
      onChange: () => {},
    }),
    activeOrder = createActiveOrderStore({ read: () => null, write: () => {} }),
    homeDirectory = homedir(),
    skillsHome = homeDirectory,
    loadPiDefaults: readPiDefaults = loadPiDefaults,
  } = options;

  const sessionOf = (c: Context) => auth.session(getCookie(c, SESSION_COOKIE));

  const current = async (): Promise<AppState | null> =>
    store.get() ??
    store.refresh().catch(() => {
      // 取得に失敗した時点で状態は無い。呼び出し側がエラーを返す。
      return null;
    });

  // 状態のキャッシュはイベントが届くまで古い。送信の直前だけ Herdr から取り直し、
  // キャッシュが idle のままでも実際に blocked なら送らない。取得できなければ呼び出し側が
  // fail closed にする。
  const freshPane = async (paneId: string): Promise<PaneState | null> => {
    const state = await store.refresh();
    return findPane(state, paneId);
  };

  // 状態とペインの前提は、応答の形（ステータスと error 文字列）ごとここで決める。
  // ルート固有の条件（会話やエージェント種別など）は、解決できた後に呼び出し側が足す。
  const resolveState = async (
    c: Context,
  ): Promise<{ ok: true; state: AppState } | { ok: false; response: Response }> => {
    const state = await current();
    if (state === null) {
      return { ok: false, response: c.json({ error: "herdr_unavailable" }, 502) };
    }
    return { ok: true, state };
  };

  const resolvePane = async (
    c: Context,
  ): Promise<
    | { ok: true; state: AppState; paneId: string; pane: PaneState }
    | { ok: false; response: Response }
  > => {
    const resolved = await resolveState(c);
    if (!resolved.ok) return resolved;
    const paneId = c.req.param("id") ?? "";
    const pane = findPane(resolved.state, paneId);
    if (pane === null) {
      return { ok: false, response: c.json({ error: "pane_not_found" }, 404) };
    }
    return { ok: true, state: resolved.state, paneId, pane };
  };

  const folderTrust = createFolderTrust(panes);
  const permissionPrompts = createPermissionPrompts(panes);
  const paneDialogs = createPaneDialogs({ panes, folderTrust, permissionPrompts });
  const launchModels = createLaunchModels();
  const replyRoutes = createReplyRoutes();
  const codexReply = codexMcp === undefined ? undefined : { args: codexMcp, routes: replyRoutes };
  // モデルの切り替えは、会話とローカルコマンドの結果を読める Claude のペインだけ。
  const modelSwitcher =
    hasLocalCommandOutputs(claude) && models !== undefined && claudeSwitchRoot !== undefined
      ? createModelSwitcher({ panes, chat: claude, models, launchModels, root: claudeSwitchRoot })
      : null;
  // pi と OpenCode は、モデルを変えずに effort だけを切り替える。候補の読み取りが要る。
  const effortSwitcher =
    models === undefined
      ? null
      : createEffortSwitcher({ panes, chats: { pi: chat, opencode }, models });
  const piDefaults = createPiDefaults(readPiDefaults);
  const newSessions = createNewSessions(Date.now, (listener) => store.onChange(listener));

  const paneFailure = (c: Context, error: unknown) => {
    if (isPaneNotFound(error)) return c.json({ error: "pane_not_found" }, 404);
    if (isInvalidRequest(error)) return c.json({ error: "invalid_request" }, 400);
    return c.json({ error: "herdr_unavailable" }, 502);
  };

  // 再起動コマンドが HWC 自身を止める場合、応答より先に起動するとその応答が落ちる。
  // 設定画面から押したときに失敗に見えないよう、応答を書き終えてから起動する。
  const scheduleRestart = (command: string, cwd: string) => {
    setTimeout(() => {
      const outcome = restart.run(command, cwd);
      if (outcome === "not_executable") console.error(`restart: ${command} is not executable`);
    }, restartDelayMs);
  };

  return {
    auth,
    sessionOf,
    store,
    panes,
    worktrees,
    workspaces,
    chat,
    opencode,
    codex,
    agy,
    claude,
    models,
    agentInstalls,
    modelLabels,
    claudeSettings,
    piMcp,
    agyMcp,
    pullRequests,
    git,
    projects,
    revision,
    sseHeartbeatMs,
    attachmentsRoot,
    stateRoot,
    previewRoots,
    notificationSettings,
    discordSender,
    restartSettings,
    restart,
    editMarkerTimeoutMs,
    templates,
    launchDefaults,
    modelAllowlist,
    delegateRoles,
    endpoints,
    systemPrompts,
    launchLog,
    rolePromptFile,
    systemPrompt,
    usageProviders,
    mcpSettings,
    mcpCalls,
    usage,
    activeOrder,
    homeDirectory,
    skillsHome,
    current,
    freshPane,
    resolveState,
    resolvePane,
    folderTrust,
    permissionPrompts,
    paneDialogs,
    launchModels,
    replyRoutes,
    codexReply,
    replyShell,
    piDefaults,
    newSessions,
    modelSwitcher,
    isEndpointSession: async (sessionId: string) =>
      claudeEndpointRoot !== undefined && isEndpointSession(claudeEndpointRoot, sessionId),
    effortSwitcher,
    paneFailure,
    scheduleRestart,
  };
}

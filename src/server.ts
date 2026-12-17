import { existsSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createChatClient } from "./server/chat/pi";
import { createOpencodeChatClient } from "./server/chat/opencode";
import { createAgyChatClient } from "./server/chat/agy";
import { createCodexChatClient } from "./server/chat/codex";
import { createClaudeChatClient } from "./server/chat/claude";
import { sidecarRoot } from "./server/chat/claude-sidecar";
import { endpointSessionRoot } from "./server/chat/claude-endpoint";
import { claudeLiveRoot } from "./server/chat/claude-live";
import { switchRoot } from "./server/chat/claude-switch";
import { ensureAgyLaunchArgs } from "./server/agy-mcp";
import { ensureClaudeSettings, mcpEntranceUrl } from "./server/claude-settings";
import { ensurePiMcpExtension } from "./server/pi-mcp";
import { createPaneClient } from "./server/herdr/panes";
import { createBackgroundTasks } from "./server/background-tasks";
import { createWorkspaceClient } from "./server/herdr/workspaces";
import { createWorktreeClient } from "./server/herdr/worktrees";
import { createBranchReader, createGitClient } from "./server/git";
import { createStateStore } from "./server/herdr/state";
import { createPaneTimesFile } from "./server/herdr/pane-times";
import { defaultStateRoot } from "./server/attachments";
import { loadSnapshot, startStateSync } from "./server/herdr/sync";
import { createApp } from "./server/app";
import { authPath, createAuth, createAuthFile } from "./server/auth";
import { createAgentModelsClient } from "./server/agent-models";
import { prewarmCandidates } from "./server/model-prewarm";
import { createClaudeModelLabels } from "./server/claude-model-labels";
import { createPullRequestReader } from "./server/pull-request";
import {
  createDiscordSender,
  createNotificationDispatcher,
  createNotificationSettingsFile,
  createNotificationSettingsStore,
} from "./server/notifications";
import { createRestartSettingsFile, createRestartSettingsStore } from "./server/restart";
import { createTemplatesFile, createTemplatesStore } from "./server/templates";
import { createLaunchDefaultsFile, createLaunchDefaultsStore } from "./server/launch-defaults";
import { createDelegateRolesFile, createDelegateRolesStore } from "./server/delegate-roles";
import { createEndpointsFiles, createEndpointsStore } from "./server/endpoints";
import { createModelAllowlistFile, createModelAllowlistStore } from "./server/model-allowlist";
import { createSystemPromptsFile, createSystemPromptsStore } from "./server/system-prompts";
import { ensureRolePromptFile } from "./server/role-prompt-file";
import { ensureSystemPromptFile, herdrNoteText } from "./server/herdr-note";
import { createUsageProvidersFile, createUsageProvidersStore } from "./server/usage-providers";
import { codexReplyArgs } from "./server/codex-mcp";
import { ensureReplyCommand } from "./server/reply-helper";
import { createMcpSettingsFile, createMcpSettingsStore } from "./server/mcp-settings";
import { createAgentInstallReader } from "./server/agent-installs";
import { createAgyUsageReader } from "./server/usage/agy";
import { createClaudeUsageReader } from "./server/usage/claude";
import { createCodexUsageReader } from "./server/usage/codex";
import { createOpencodeGoUsageReader } from "./server/usage/opencode-go";
import { createUsageService } from "./server/usage/service";
import { createActiveOrderFile, createActiveOrderStore } from "./server/active-order";
import index from "../index.html";

const stateRoot = defaultStateRoot();
const installedAgents = createAgentInstallReader();
const auth = createAuth({ file: createAuthFile(stateRoot) });
const git = createGitClient();
const panes = createPaneClient();
// 背景タスクは Herdr の状態（`done`）に出ないので、対象のペインの画面を読み続ける。
const background = createBackgroundTasks({
  read: (paneId) => panes.read({ paneId, source: "detection" }),
});
// アクティブ一覧の並びは Herdr の状態ではない。SSE の状態と保存の両方から同じものを読む。
const activeOrder = createActiveOrderStore(createActiveOrderFile(stateRoot));
// 足元の Usage の表示も、並びと同じく Herdr の状態ではない。SSE の状態と保存の両方から読む。
const usageProviders = createUsageProvidersStore(createUsageProvidersFile(stateRoot));
// MCP の有効無効も Herdr の状態ではない。Usage の表示と同じく、SSE の状態と保存の両方から読む。
const mcpSettings = createMcpSettingsStore(createMcpSettingsFile(stateRoot));
// 結果が出ても Herdr は取り直さず、状態だけを配り直す。store はこのあとで作るので遅延で参照する。
const usage = createUsageService({
  readers: {
    agy: createAgyUsageReader({ stateRoot }),
    claude: createClaudeUsageReader({ stateRoot }),
    codex: createCodexUsageReader({ stateRoot }),
    opencode: createOpencodeGoUsageReader(),
  },
  enabled: () => usageProviders.get(),
  installed: installedAgents,
  onChange: () => void store.republish(),
});
const store = createStateStore({
  load: () => loadSnapshot(),
  branch: createBranchReader(),
  git,
  // 添付と同じ状態ディレクトリ。実ホームを汚さないよう E2E では HWC_STATE_DIR で振り向ける。
  times: createPaneTimesFile(stateRoot),
  activeOrder,
  usageProviders,
  mcpSettings,
  usage,
  background,
});

const pullRequests = createPullRequestReader();
const notificationSettings = createNotificationSettingsStore(
  createNotificationSettingsFile(stateRoot),
);
const discordSender = createDiscordSender({
  // E2E 専用。設定されていれば Discord へ送らず、送信内容をファイルに記録する（docs/e2e.md）。
  sinkPath: process.env.HWC_E2E_DISCORD_WEBHOOK_SINK ?? null,
});
const restartSettings = createRestartSettingsStore(createRestartSettingsFile(stateRoot));
const templates = createTemplatesStore(createTemplatesFile(stateRoot));
const launchDefaults = createLaunchDefaultsStore(createLaunchDefaultsFile(stateRoot));
const delegateRoles = createDelegateRolesStore(createDelegateRolesFile(stateRoot));
const endpoints = createEndpointsStore(createEndpointsFiles(stateRoot));
const modelAllowlist = createModelAllowlistStore(createModelAllowlistFile(stateRoot));
const systemPrompts = createSystemPromptsStore(createSystemPromptsFile(stateRoot));

// 通知は状態の publish を購読する。startStateSync より先に張り、購読後の最初の publish を
// 「送らない基準」として受け取る。
store.onChange(
  createNotificationDispatcher({
    store,
    settings: notificationSettings,
    sender: discordSender,
    pullRequests,
  }),
);

startStateSync({
  store,
  onError: (error) => console.error(`herdr sync: ${error.message}`),
});

// 状態を公開してから読み始める。最初の読みで、すでに走っている背景タスクがあれば拾える。
background.start(store);

// 開発中はどの版かを画面で確かめられるように、起動時のコミットを出す。
const revision = readRevision();

let mcpEntrance: { url: string; port: number } | null = null;
const enabledMcp = () => (mcpSettings.get().hwc ? mcpEntrance : null);

const models = createAgentModelsClient({
  servicePath: process.env.HWC_OPENCODE_SERVICE,
  opencodeInstructions: herdrNoteText(null, false),
  allowlist: () => modelAllowlist.get(),
  installed: installedAgents,
});
const modelLabels = createClaudeModelLabels();

const app = createApp({
  auth,
  stateRoot,
  store,
  panes,
  worktrees: createWorktreeClient(),
  workspaces: createWorkspaceClient(),
  chat: createChatClient(),
  opencode: createOpencodeChatClient({ servicePath: process.env.HWC_OPENCODE_SERVICE }),
  codex: createCodexChatClient(),
  agy: createAgyChatClient(),
  claude: createClaudeChatClient({
    pendingRoot: sidecarRoot(stateRoot),
    liveRoot: claudeLiveRoot(stateRoot),
  }),
  models,
  modelLabels,
  claudeSettings: (endpoint) => ensureClaudeSettings(stateRoot, enabledMcp(), endpoint),
  piMcp: () => ensurePiMcpExtension(stateRoot, enabledMcp()),
  agyMcp: (rolePromptFile, systemPrompt, trustedWorkspace) =>
    ensureAgyLaunchArgs(stateRoot, enabledMcp(), rolePromptFile, systemPrompt, trustedWorkspace),
  codexMcp: () => codexReplyArgs(enabledMcp()),
  replyShell: async (paneId) => ensureReplyCommand(stateRoot, enabledMcp(), paneId),
  claudeSwitchRoot: switchRoot(stateRoot),
  claudeEndpointRoot: endpointSessionRoot(stateRoot),
  pullRequests,
  git,
  revision,
  notificationSettings,
  discordSender,
  restartSettings,
  templates,
  launchDefaults,
  modelAllowlist,
  delegateRoles,
  endpoints,
  systemPrompts,
  launchLog: console.log,
  rolePromptFile: (prompt) => ensureRolePromptFile(stateRoot, prompt),
  systemPrompt: (rolePromptFile, mcpInjected) =>
    ensureSystemPromptFile(stateRoot, rolePromptFile, mcpInjected),
  usageProviders,
  mcpSettings,
  usage,
  activeOrder,
  // E2E 専用。実ホームのスキルを画面に出さず、架空のホームを読む（docs/e2e.md）。
  skillsHome: process.env.HWC_SKILLS_HOME,
});

// Herdr の応答を待つルート（ワークツリー作成・削除・モデル指定の起動）は数十秒返さない。
// Bun の既定の idleTimeout（10 秒）で接続を切らないよう、モデル指定の起動のクライアント
// 期限（120 秒）を覆う値を置く。
const IDLE_TIMEOUT_SECONDS = 200;

const server = Bun.serve({
  port: Number(process.env.PORT ?? 30000),
  hostname: process.env.HOST ?? "0.0.0.0",
  // 開発モードは ETag を付けても 304 を返さず、Cache-Control も無いので、リロードのたびに
  // 数 MB を取り直す。既定は起動時に 1 回だけ組む本番モードで、HMR は `bun run dev` だけが使う。
  development: process.env.HWC_DEV === "1",
  idleTimeout: IDLE_TIMEOUT_SECONDS,
  routes: {
    "/": index,
    "/api/*": app.fetch,
    "/mcp": app.fetch,
  },
});

const port = server.port ?? Number(process.env.PORT ?? 30000);
// PORT=0 では待ち受けるまでポートが決まらない。決まるまでは差し込まない。
mcpEntrance = { url: mcpEntranceUrl(server.hostname ?? "127.0.0.1", port), port };
const localHost =
  server.hostname === "0.0.0.0" || server.hostname === "::" ? "localhost" : server.hostname;
const localUrl = `http://${localHost}:${port}`;
console.log(`hwc ready: ${localUrl} (${revision})`);
if (server.hostname === "0.0.0.0" || server.hostname === "::") {
  console.log(`LAN bind: ${server.hostname}:${port}`);
}
// 未登録の間は、最初に開いた端末が PIN を決める。身に覚えのない登録に気づけるよう、起動で知らせる。
if (!auth.registered()) {
  console.log(
    `hwc auth: no PIN is registered; the first browser to open hwc sets it (${authPath(stateRoot)})`,
  );
}
openBrowserOnce(localUrl, port);

void prewarmCandidates({
  models,
  store,
  home: homedir(),
  warmLabels: () => (installedAgents().claude ? modelLabels.read() : Promise.resolve()),
});

function openBrowserOnce(url: string, port: number): void {
  if (process.env.HWC_NO_OPEN === "1" || process.env.CI || !process.stdout.isTTY) return;
  // watch の再起動で開き直さないよう、起動元プロセス単位で一度だけにする。
  const marker = join(tmpdir(), `hwc-open-${port}-${process.ppid}`);
  if (existsSync(marker)) return;
  writeFileSync(marker, "");
  openBrowser(url);
}

function openBrowser(url: string): void {
  const wsl =
    process.platform === "linux" && Boolean(process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP);
  const command =
    process.platform === "darwin"
      ? ["open", url]
      : process.platform === "win32"
        ? ["cmd", "/c", "start", "", url]
        : wsl
          ? ["cmd.exe", "/c", "start", "", url]
          : ["xdg-open", url];
  try {
    Bun.spawn(command, {
      cwd: wsl ? "/mnt/c/Windows" : undefined,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
  } catch {
    // 起動ログの URL を手で開けるので、自動オープンの失敗は致命にしない。
  }
}

function readRevision(): string {
  if (process.env.HWC_REVISION) return process.env.HWC_REVISION;
  const result = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"]);
  const hash = result.success ? result.stdout.toString().trim() : "";
  return hash === "" ? "dev" : hash;
}

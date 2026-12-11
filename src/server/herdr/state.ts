import type { AgentStatus, HerdrAgent, HerdrAgentSession, HerdrSnapshot } from "./contract";
import { isAbsolute } from "node:path";
import type { BranchReader, GitClient } from "../git";
import { isAgentNameForPane } from "./panes";
import {
  type PaneTimes,
  type PaneTimesFile,
  type PaneTurn,
  type SavedPaneTimes,
  NO_TIMES,
  claimPaneTurn,
  parseSavedPaneTimes,
  restorePaneTimes,
  toSavedPaneTimes,
  trackPaneTimes,
  trackPaneTurns,
} from "./pane-times";
import { DEFAULT_MCP_SETTINGS, type McpSettings } from "../../shared/mcp";
import type { ProviderUsage } from "../../shared/usage";
import { DEFAULT_USAGE_PROVIDERS, type UsageProviders } from "../../shared/usage-providers";
import type { PaneState, SnapshotState, TabState, WorkspaceState, WorktreeState } from "./snapshot";

export type { AgentStatus };
export type { PaneState, SnapshotState, TabState, WorkspaceState, WorktreeState };
export type { PaneTimes };
export { NO_TIMES };

// 経過時間と終了時刻、アクティブ一覧の並び、Usage の表示はスナップショットから作れない。store が足す。
export type AppState = SnapshotState & {
  times: PaneTimes;
  // アクティブ一覧の帯の表示順。空なら Herdr の順で並ぶ。全端末で共有する hwc の状態。
  activeOrder: readonly string[];
  // 足元に Usage を出すプロバイダー。全端末で共有する hwc の状態。
  usageProviders: UsageProviders;
  // 設定画面で有効にした MCP。全端末で共有する hwc の状態。
  mcp: McpSettings;
  // 取得した利用枠。メモリだけに持ち、再起動で空に戻る（docs/adr/usage-sources.md）。
  usage: readonly ProviderUsage[];
  // 公開した版。購読者へ流すたびに 1 つ進み、中身が同じなら進まない。BFF の起動ごとに数え直す。
  version: number;
};

// BFF の複数のモジュールから引くので、状態の型の隣に置く。
export function findPane(state: AppState | null, paneId: string): PaneState | null {
  for (const workspace of state?.workspaces ?? []) {
    for (const tab of workspace.tabs) {
      const pane = tab.panes.find((item) => item.id === paneId);
      if (pane !== undefined) return pane;
    }
  }
  return null;
}

// セッションの在り処は AppState に載せず、BFF 内だけで解決する。
export type ChatSource =
  | { agent: "pi"; path: string }
  | { agent: "claude" | "codex" | "opencode" | "agy"; sessionId: string };

export function chatSourceOf(session: HerdrAgentSession | null | undefined): ChatSource | null {
  if (!session) return null;
  const value = session.value;
  if (value === null || value === "") return null;
  if (session.agent === "pi" && session.kind === "path") {
    return { agent: "pi", path: value };
  }
  // Claude の transcript は id からしか引けない。path 形は対象外のまま。
  if (
    session.kind === "id" &&
    (session.agent === "claude" ||
      session.agent === "codex" ||
      session.agent === "opencode" ||
      session.agent === "agy")
  ) {
    return { agent: session.agent, sessionId: value };
  }
  return null;
}

export function toAppState(
  snapshot: HerdrSnapshot,
  paths: ReadonlyMap<string, string> = new Map(),
): SnapshotState {
  const agentsByPane = new Map<string, HerdrAgent>();
  for (const agent of snapshot.agents ?? []) {
    if (agent.pane_id) agentsByPane.set(agent.pane_id, agent);
  }

  const panesByTab = new Map<string, PaneState[]>();
  for (const pane of snapshot.panes ?? []) {
    const agent = agentsByPane.get(pane.pane_id);
    const panes = panesByTab.get(pane.tab_id) ?? [];
    panes.push({
      id: pane.pane_id,
      title: agent?.terminal_title_stripped ?? null,
      label: pane.label ?? null,
      agent: agent?.agent ?? null,
      agentStatus: pane.agent_status ?? "unknown",
      focused: pane.focused ?? false,
      chat: chatSourceOf(pane.agent_session) !== null,
      ...(isAgentNameForPane(pane.pane_id, agent?.name) ? { launchedByHwc: true as const } : {}),
    });
    panesByTab.set(pane.tab_id, panes);
  }

  const tabsByWorkspace = new Map<string, TabState[]>();
  for (const tab of snapshot.tabs ?? []) {
    const tabs = tabsByWorkspace.get(tab.workspace_id) ?? [];
    tabs.push({
      id: tab.tab_id,
      label: tab.label ?? "",
      agentStatus: tab.agent_status ?? "unknown",
      focused: tab.focused ?? false,
      panes: panesByTab.get(tab.tab_id) ?? [],
    });
    tabsByWorkspace.set(tab.workspace_id, tabs);
  }

  const workspaces: WorkspaceState[] = [];
  for (const workspace of snapshot.workspaces ?? []) {
    const tabs = tabsByWorkspace.get(workspace.workspace_id);
    if (!tabs) continue;
    workspaces.push({
      id: workspace.workspace_id,
      label: workspace.label ?? "",
      agentStatus: workspace.agent_status ?? "unknown",
      focused: workspace.focused ?? false,
      worktree: workspace.worktree
        ? {
            repoName: workspace.worktree.repo_name,
            repoRoot: workspace.worktree.repo_root ?? null,
            checkoutPath: workspace.worktree.checkout_path ?? null,
            isLinkedWorktree: workspace.worktree.is_linked_worktree,
            managed: true,
          }
        : null,
      path: paths.get(workspace.workspace_id) ?? null,
      tabs,
    });
  }

  return {
    focusedWorkspaceId: snapshot.focused_workspace_id ?? null,
    focusedTabId: snapshot.focused_tab_id ?? null,
    focusedPaneId: snapshot.focused_pane_id ?? null,
    workspaces,
  };
}

export type StateStore = {
  get: () => AppState | null;
  refresh: () => Promise<AppState>;
  // アクティブ一覧の並びだけが変わったときに配り直す。Herdr は読み直さない。
  // 状態をまだ取得していなければ何もせず null。
  republish: () => AppState | null;
  // 観測の切れ目を立てる。次の publish が 1 回だけ消費し、その遷移は記録しない。
  // 購読が切れた後と取得に失敗した後に、落ちた遷移を観測したことにしないために使う。
  breakObservation: () => void;
  onChange: (listener: (state: AppState, observed: boolean) => void) => () => void;
  chatSource: (paneId: string) => ChatSource | null;
  // ペインが作業しているチェックアウト。画像の配信元を決めるのに使う。
  workspaceRoot: (paneId: string) => string | null;
  // スペースのチェックアウト。ブランチと同じ場所を、PR の問い合わせ先にも使う。
  workspacePath: (workspaceId: string) => string | null;
  // fetch / pull / ブランチの切り替えの後、次に状態を公開するときに読み直す。ブランチの
  // 読みも捨てる。捨てないと、直後の refresh が 1 秒以内の古い値を引く。
  invalidateGit: (workspaceId: string) => void;
  // 実行中の段階に使うターンの起点を確かめる。観測済みのターンなら true を返し、同じ
  // prompt のままなら false を返す（docs/adr/claude-integration.md）。クライアントには渡さない。
  claimTurn: (paneId: string, promptId: string) => boolean;
};

function toChatSources(snapshot: HerdrSnapshot): Map<string, ChatSource> {
  const sources = new Map<string, ChatSource>();
  for (const pane of snapshot.panes ?? []) {
    const source = chatSourceOf(pane.agent_session);
    if (source !== null) sources.set(pane.pane_id, source);
  }
  return sources;
}

// ブランチを読む場所。Herdr がワークツリーとして扱っていないディレクトリでも git の
// 管理下にあることはあるので、無ければ最初のペインの cwd を使う。
export function checkoutPaths(snapshot: HerdrSnapshot): Map<string, string> {
  const paths = new Map<string, string>();
  for (const workspace of snapshot.workspaces ?? []) {
    const path = workspace.worktree?.checkout_path ?? null;
    if (path !== null) paths.set(workspace.workspace_id, path);
  }
  for (const pane of snapshot.panes ?? []) {
    if (paths.has(pane.workspace_id) || typeof pane.cwd !== "string") continue;
    // 相対の cwd は BFF の起動ディレクトリを指してしまうので使わない。
    if (!isAbsolute(pane.cwd)) continue;
    paths.set(pane.workspace_id, pane.cwd);
  }
  for (const agent of snapshot.agents ?? []) {
    const workspaceId = agent.workspace_id;
    if (workspaceId == null || paths.has(workspaceId) || agent.cwd == null) continue;
    if (!isAbsolute(agent.cwd)) continue;
    paths.set(workspaceId, agent.cwd);
  }
  return paths;
}

// チェックアウトの在り処はワークスペース単位で決まる。ペインから引けるように引き直す。
function toPaneRoots(snapshot: HerdrSnapshot, roots: Map<string, string>): Map<string, string> {
  const paneRoots = new Map<string, string>();
  for (const pane of snapshot.panes ?? []) {
    const root = roots.get(pane.workspace_id);
    if (root !== undefined) paneRoots.set(pane.pane_id, root);
  }
  return paneRoots;
}

// Herdr が worktree を持たないスペースでも、チェックアウトが git 管理下なら
// 表示用のリポジトリ情報を補う。Herdr の値があるスペースは上書きしない。
async function withRepo(
  state: SnapshotState,
  read: GitClient | undefined,
  paths: Map<string, string>,
): Promise<SnapshotState> {
  if (read === undefined) return state;
  const workspaces = await Promise.all(
    state.workspaces.map(async (workspace) => {
      if (workspace.worktree !== null) return workspace;
      const path = paths.get(workspace.id);
      if (path === undefined) return workspace;
      const repo = await read.readRepo(path).catch(() => null);
      if (repo === null) return workspace;
      return {
        ...workspace,
        worktree: {
          repoName: repo.repoName,
          repoRoot: repo.repoRoot,
          checkoutPath: path,
          isLinkedWorktree: repo.isLinkedWorktree,
          managed: false,
        },
      };
    }),
  );
  return { ...state, workspaces };
}

// ブランチは Herdr が返さないので、ワークツリーの置き場所から読んで足す。
// 読めなくても状態そのものは流す（ブランチが出ないだけ）。
async function withBranches(
  state: SnapshotState,
  read: BranchReader | undefined,
  paths: Map<string, string>,
): Promise<SnapshotState> {
  if (read === undefined) return state;
  const workspaces = await Promise.all(
    state.workspaces.map(async (workspace) => {
      const path = paths.get(workspace.id);
      if (path === undefined) return workspace;
      // 読めないブランチで状態そのものを止めない。
      const branch = await read(path).catch(() => null);
      return { ...workspace, branch };
    }),
  );
  return { ...state, workspaces };
}

// 上流ブランチとの差は、ブランチが読めたスペースだけに足す。git の失敗で状態を止めない。
async function withSync(
  state: SnapshotState,
  read: GitClient | undefined,
  paths: Map<string, string>,
): Promise<SnapshotState> {
  if (read === undefined) return state;
  const workspaces = await Promise.all(
    state.workspaces.map(async (workspace) => {
      const path = paths.get(workspace.id);
      const branch = workspace.branch ?? null;
      if (path === undefined || branch === null) return { ...workspace, sync: null };
      const sync = await read.read({ checkoutPath: path, branch }).catch(() => null);
      return { ...workspace, sync };
    }),
  );
  return { ...state, workspaces };
}

export function createStateStore(options: {
  load: () => Promise<HerdrSnapshot>;
  retryDelayMs?: number;
  branch?: BranchReader;
  git?: GitClient;
  // 経過時間の起点と終了時刻の保存先。無ければメモリ上だけで動く。
  times?: PaneTimesFile;
  // アクティブ一覧の並び。Herdr の並びとは別に hwc が持つ表示順。
  activeOrder?: { get: () => readonly string[] };
  // 足元の Usage の表示。Herdr の状態とは別に hwc が持つ設定。
  usageProviders?: { get: () => UsageProviders };
  // 設定画面の MCP の有効無効。Herdr の状態とは別に hwc が持つ設定。
  mcpSettings?: { get: () => McpSettings };
  // 取得済みの利用枠。取得そのものは service が持ち、store は公開するときに読むだけ。
  usage?: { get: () => readonly ProviderUsage[] };
  // 画面から読んだ背景タスク数。Herdr の snapshot には無いので、公開する直前にペインへ
  // 足す（background-tasks.ts）。
  background?: { get: () => Readonly<Record<string, number>> };
}): StateStore {
  const retryDelayMs = options.retryDelayMs ?? 1_000;
  const listeners = new Set<(state: AppState, observed: boolean) => void>();
  let current: AppState | null = null;
  // スナップショットから作れる部分。遷移の判定にはこちらだけを使う。
  let snapshotState: SnapshotState | null = null;
  // 最後に購読者へ流した状態。cwd とブランチを追う取り直しでは、内容が変わらないことが
  // 多い。同じ状態を SSE に流し直すと、端末が間隔ごとに全体を描き直す（docs/adr/herdr-socket.md）。
  let published: string | null = null;
  let version = 0;
  let times: PaneTimes = NO_TIMES;
  // ターンの観測状態。クライアントへは渡さず、永続化もしない（docs/adr/claude-integration.md）。
  let turns = new Map<string, PaneTurn>();
  // 起動時に 1 回だけ読む。最初の publish で現在のスナップショットに突き合わせる。
  let restored: SavedPaneTimes | null = parseSavedPaneTimes(
    options.times?.read() ?? null,
    Date.now(),
  );
  let savedTimes = options.times === undefined ? null : JSON.stringify(restored);
  let reportedSaveFailure = false;
  // 観測の切れ目。次の publish が 1 回だけ消費する。
  let breakPending = true;
  let sources = new Map<string, ChatSource>();
  let workspacePaths = new Map<string, string>();
  let paneRoots = new Map<string, string>();
  let running: Promise<AppState> | null = null;
  let pending = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const scheduleRetry = () => {
    if (retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      refresh().catch(() => {
        // 再取得も失敗したら次に要求が来るまで待つ。
      });
    }, retryDelayMs);
  };

  // 保存した時刻を書く。失敗しても表示は続け、ログは 1 回だけ出す。
  const saveTimes = (next: SnapshotState) => {
    const file = options.times;
    if (file === undefined) return;
    // 状態も保存するので、done → idle の変化でも書く。中身が変わったときだけ書き直す。
    const serialized = JSON.stringify(toSavedPaneTimes(next, times));
    if (serialized === savedTimes) return;
    try {
      file.write(serialized);
      savedTimes = serialized;
    } catch (error) {
      if (reportedSaveFailure) return;
      reportedSaveFailure = true;
      console.error(`pane times: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  // 一覧に出ていないスペースの id は載せない。閉じたスペースを並びに残したままでも、
  // 一覧は state にあるものだけで描ける。
  const readOrder = (state: SnapshotState): readonly string[] => {
    const order = options.activeOrder?.get() ?? [];
    if (order.length === 0) return order;
    const known = new Set(state.workspaces.map((workspace) => workspace.id));
    return order.filter((id) => known.has(id));
  };

  const readUsageProviders = (): UsageProviders =>
    options.usageProviders?.get() ?? DEFAULT_USAGE_PROVIDERS;

  const readMcp = (): McpSettings => options.mcpSettings?.get() ?? DEFAULT_MCP_SETTINGS;

  const readUsage = (): readonly ProviderUsage[] => options.usage?.get() ?? [];

  // 背景タスク数はペイン単位で、Herdr の snapshot には無い。公開する直前にだけ足し、
  // 0 になったら消す（前回の写しに残っていても消える）。
  const withBackground = (state: SnapshotState): SnapshotState => {
    const counts = options.background?.get() ?? {};
    return {
      ...state,
      workspaces: state.workspaces.map((workspace) => ({
        ...workspace,
        tabs: workspace.tabs.map((tab) => ({
          ...tab,
          panes: tab.panes.map((pane) => {
            const count = counts[pane.id] ?? 0;
            if (count <= 0) {
              if (pane.backgroundTasks === undefined) return pane;
              const { backgroundTasks: _dropped, ...rest } = pane;
              return rest;
            }
            return pane.backgroundTasks === count ? pane : { ...pane, backgroundTasks: count };
          }),
        })),
      })),
    };
  };

  // 版は中身と対で決める。同じ中身なら前に公開した版を使い、送るときに数え直さない。
  const stamp = (content: Omit<AppState, "version">): { state: AppState; changed: boolean } => {
    const serialized = JSON.stringify(content);
    const changed = serialized !== published;
    if (changed) {
      published = serialized;
      version += 1;
    }
    return { state: { ...content, version }, changed };
  };

  const publish = async (): Promise<AppState> => {
    // 切れ目は取得の前に消費する。取得中に立った切れ目は、次の取得が消費する。
    const observing = !breakPending;
    breakPending = false;
    const snapshot = await options.load();
    // 遷移の時刻は取得直後の時刻で決める。ブランチや上流を読む待ちを挟むと観測時刻が遅れる。
    const observedAt = Date.now();
    const roots = checkoutPaths(snapshot);
    const next = toAppState(snapshot, roots);
    if (restored !== null) {
      times = restorePaneTimes(restored, next);
      restored = null;
    }
    times = trackPaneTimes(snapshotState, times, next, observedAt, observing);
    turns = trackPaneTurns(snapshotState, turns, next);
    saveTimes(next);
    const repo = await withRepo(next, options.git, roots);
    const branched = await withBranches(repo, options.branch, roots);
    const { state, changed } = stamp({
      ...withBackground(await withSync(branched, options.git, roots)),
      times,
      activeOrder: readOrder(next),
      usageProviders: readUsageProviders(),
      mcp: readMcp(),
      usage: readUsage(),
    });
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    current = state;
    snapshotState = next;
    sources = toChatSources(snapshot);
    workspacePaths = roots;
    paneRoots = toPaneRoots(snapshot, roots);
    if (!changed) return state;
    for (const listener of listeners) listener(state, observing);
    return state;
  };

  const refresh = (): Promise<AppState> => {
    // 取得中に届いた要求は 1 つに畳み、取得が終わってから 1 回だけ取り直す。
    if (running) {
      pending = true;
      return running;
    }
    pending = false;
    running = (async () => {
      try {
        let latest = await publish();
        while (pending) {
          pending = false;
          latest = await publish();
        }
        return latest;
      } catch (error) {
        // 次に取得できても、落ちた遷移は観測していない。終了時刻を捏造しない。
        breakPending = true;
        // 失敗しても、取得中に届いた要求は捨てずに 1 回だけ取り直す。
        if (pending) {
          pending = false;
          scheduleRetry();
        }
        throw error;
      } finally {
        running = null;
      }
    })();
    return running;
  };

  return {
    get: () => current,
    refresh,
    republish: () => {
      if (current === null) return null;
      // 中身は同じで、並びや設定だけが変わる。遷移を観測していないものとして流す。
      const { version: _version, ...content } = current;
      const { state, changed } = stamp({
        ...withBackground(content),
        times: content.times,
        activeOrder: readOrder(current),
        usageProviders: readUsageProviders(),
        mcp: readMcp(),
        usage: readUsage(),
      });
      current = state;
      if (changed) for (const listener of listeners) listener(state, false);
      return state;
    },
    breakObservation: () => {
      breakPending = true;
    },
    chatSource: (paneId) => sources.get(paneId) ?? null,
    workspaceRoot: (paneId) => paneRoots.get(paneId) ?? null,
    workspacePath: (workspaceId) => workspacePaths.get(workspaceId) ?? null,
    invalidateGit: (workspaceId) => {
      const path = workspacePaths.get(workspaceId);
      if (path === undefined) return;
      options.git?.invalidate(path);
      options.branch?.invalidate?.(path);
    },
    claimTurn: (paneId, promptId) => claimPaneTurn(turns, paneId, promptId),
    onChange: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

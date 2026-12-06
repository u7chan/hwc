import { DEFAULT_USAGE_PROVIDERS } from "../shared/usage-providers";
import { DEFAULT_MCP_SETTINGS } from "../shared/mcp";
import { expect, test } from "bun:test";
import { type AppState, NO_TIMES, type WorkspaceState } from "../server/herdr/state";
import { pullRequestKey, pullRequestTargets } from "./pull-request-store";

// 取得・購読の振る舞いは DOM を伴うので unit テストにはしない（docs/adr/test-strategy.md）。
// ここは鍵と対象の導出だけを確かめ、共有・可視復帰・切り捨ては docs/e2e.md の
// 「PR のチップ」で確認する。

const target = {
  workspaceId: "w1",
  branch: "feat/empty-state",
  upstreamBranch: "feat/empty-state",
};

test("the key tells spaces, local branches, and upstream branches apart", () => {
  const key = pullRequestKey(target);
  expect(key).not.toBe(pullRequestKey({ ...target, workspaceId: "w2" }));
  expect(key).not.toBe(pullRequestKey({ ...target, branch: "feat/other" }));
  // 上流が変われば同じブランチ名でも PR の引き先が変わる。
  expect(key).not.toBe(pullRequestKey({ ...target, upstreamBranch: "main" }));
  expect(key).not.toBe(pullRequestKey({ ...target, upstreamBranch: null }));
  // 同じ条件の鍵は同じ。並びに依存しない文字列にする。
  expect(pullRequestKey({ ...target })).toBe(key);
});

test("targets come from the snapshot and skip spaces without a branch", () => {
  const workspace = (overrides: Partial<WorkspaceState>): WorkspaceState => ({
    id: "w1",
    label: "acme-dashboard",
    agentStatus: "idle",
    focused: false,
    worktree: null,
    path: "/home/example/acme-dashboard",
    branch: "feat/empty-state",
    sync: {
      upstream: "origin/feat/empty-state",
      upstreamBranch: "feat/empty-state",
      ahead: 0,
      behind: 0,
      hasRemote: true,
      repoUrl: null,
    },
    tabs: [],
    ...overrides,
  });
  const state: AppState = {
    focusedWorkspaceId: "w1",
    focusedTabId: null,
    focusedPaneId: null,
    activeOrder: [],
    usageProviders: DEFAULT_USAGE_PROVIDERS,
    mcp: DEFAULT_MCP_SETTINGS,
    usage: [],
    version: 1,
    times: NO_TIMES,
    workspaces: [
      workspace({}),
      // git 管理外・detached HEAD のスペースには PR が無い。
      workspace({ id: "w2", branch: null, sync: null }),
      workspace({ id: "w3", branch: "worktree/review-checks", sync: null }),
    ],
  };

  expect(pullRequestTargets(state)).toEqual([
    { workspaceId: "w1", branch: "feat/empty-state", upstreamBranch: "feat/empty-state" },
    { workspaceId: "w3", branch: "worktree/review-checks", upstreamBranch: null },
  ]);
  expect(pullRequestTargets(null)).toEqual([]);
});

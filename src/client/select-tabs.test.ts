import { expect, test } from "bun:test";
import type { WorkspaceState, WorktreeState } from "../server/herdr/state";
import { findPaneContext, tabListEntries } from "./select-tabs";
import { state } from "./select.test-helpers";

test("findPaneContext names the workspace, tab, and branch of a pane", () => {
  expect(findPaneContext(state, "w1:p1")).toEqual({
    workspaceId: "w1",
    workspaceLabel: "hwc",
    workspaceName: "hwc",
    parentSpaceLabel: null,
    parentSpaceName: null,
    workspacePath: "/home/example/hwc",
    tabLabel: "main",
    branch: "feat/board",
    sync: {
      upstream: "origin/feat/board",
      upstreamBranch: "feat/board",
      ahead: 1,
      behind: 0,
      hasRemote: true,
      repoUrl: "https://github.com/o/r",
    },
    repoName: null,
  });
  // git 管理外のスペースはブランチを持たない。
  expect(findPaneContext(state, "w2:p1")).toEqual({
    workspaceId: "w2",
    workspaceLabel: "hwc-verify",
    workspaceName: "hwc-verify",
    parentSpaceLabel: null,
    parentSpaceName: null,
    workspacePath: "/home/example/hwc-verify",
    tabLabel: "main",
    branch: null,
    sync: null,
    repoName: null,
  });
  expect(findPaneContext(state, "w9:p9")).toBeNull();
  expect(findPaneContext(state, null)).toBeNull();
});

test("a linked worktree takes the space it was created from", () => {
  const worktree: WorktreeState = {
    repoName: "hwc",
    repoRoot: "/srv/hwc",
    checkoutPath: "/srv/worktrees/hwc/silver-harbor-4da7",
    isLinkedWorktree: true,
    managed: true,
  };
  const host: WorkspaceState = {
    ...state.workspaces[0],
    id: "w1",
    label: "hwc",
    worktree: { ...worktree, checkoutPath: "/srv/hwc", isLinkedWorktree: false },
  };
  const linked: WorkspaceState = {
    ...state.workspaces[1],
    id: "w2",
    label: "worktree-silver-harbor-4da7",
    worktree,
  };

  expect(findPaneContext({ ...state, workspaces: [host, linked] }, "w2:p1")).toMatchObject({
    workspaceName: "silver-harbor-4da7",
    parentSpaceLabel: "hwc",
    parentSpaceName: "hwc",
  });
  // 作成元はスペースの名前。リポジトリ名ではなく、Herdr で付けたラベルを使う。
  const renamed = { ...host, label: "hwc-main" };
  expect(findPaneContext({ ...state, workspaces: [renamed, linked] }, "w2:p1")).toMatchObject({
    workspaceName: "silver-harbor-4da7",
    parentSpaceLabel: "hwc-main",
    parentSpaceName: "hwc-main",
  });
  // 作成元のスペースが閉じていればラベルは読めない。自動ラベルの元になるリポジトリ名で代える。
  expect(findPaneContext({ ...state, workspaces: [linked] }, "w2:p1")).toMatchObject({
    parentSpaceLabel: "hwc",
    parentSpaceName: "hwc",
  });
  // リポジトリ本体は、自分自身を作成元にしない。
  expect(findPaneContext({ ...state, workspaces: [host, linked] }, "w1:p1")).toMatchObject({
    parentSpaceLabel: null,
    parentSpaceName: null,
  });
});

test("only multi-pane tabs in a multi-tab workspace get a tab row", () => {
  const [multiTab, singleTab] = state.workspaces;

  // 複数タブのうち、2 ペインある t1 だけタブ見出しを出し、1 ペインの t2 は直接並べる。
  expect(tabListEntries(multiTab)).toEqual([
    { kind: "tab", tab: multiTab.tabs[0] },
    { kind: "panes", panes: multiTab.tabs[1].panes },
  ]);
  // 単一タブはペインが何枚でもタブ見出しを出さない。
  expect(tabListEntries(singleTab)).toEqual([{ kind: "panes", panes: singleTab.tabs[0].panes }]);
  // 複数タブがすべて 1 ペインずつなら、タブ見出しを省いて 1 つの並びへまとめる。
  const onePerTab: WorkspaceState = {
    ...multiTab,
    tabs: [
      { ...multiTab.tabs[0], panes: [multiTab.tabs[0].panes[0]] },
      { ...multiTab.tabs[1], panes: [multiTab.tabs[1].panes[0]] },
    ],
  };
  expect(tabListEntries(onePerTab)).toEqual([
    { kind: "panes", panes: [multiTab.tabs[0].panes[0], multiTab.tabs[1].panes[0]] },
  ]);
});

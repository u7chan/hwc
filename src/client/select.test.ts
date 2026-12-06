import { DEFAULT_USAGE_PROVIDERS } from "../shared/usage-providers";
import { DEFAULT_MCP_SETTINGS } from "../shared/mcp";
import { expect, test } from "bun:test";
import {
  type AppState,
  NO_TIMES,
  type PaneState,
  type WorkspaceState,
  type WorktreeState,
} from "../server/herdr/state";
import { paneDisplayName } from "./labels";
import {
  canCloseSpace,
  countPanes,
  countTabAgents,
  countWorkspaceAgents,
  countWorkspacePanes,
  findPane,
  findPaneContext,
  findPaneRow,
  groupIds,
  groupMembers,
  groupWorkspaces,
  initialExpanded,
  isShellPane,
  markedParentPaneIds,
  mostUrgentStatus,
  paneNameById,
  tabListEntries,
} from "./select";
import { state } from "./select.test-helpers";

test("findPane resolves a pane from its id", () => {
  expect(findPane(state, "w1:p2")?.id).toBe("w1:p2");
  expect(findPane(state, "w9:p9")).toBeNull();
  expect(findPane(state, null)).toBeNull();
});

test("findPaneRow returns the original pane and its containing tab and workspace", () => {
  const workspace = state.workspaces[1];
  const tab = workspace.tabs[0];
  const pane = tab.panes[0];
  const row = findPaneRow(state, pane.id);

  expect(row?.workspace).toBe(workspace);
  expect(row?.tab).toBe(tab);
  expect(row?.pane).toBe(pane);
  expect(findPaneRow(state, "w9:p9")).toBeNull();
  expect(findPaneRow(state, null)).toBeNull();
  expect(findPaneRow({ ...state, workspaces: [] }, pane.id)).toBeNull();
});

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

test("the counts follow the nesting", () => {
  expect(countPanes(state)).toBe(4);
  expect(countWorkspacePanes("w1", state)).toBe(3);
});

test("agents are counted apart from shells", () => {
  const [multiTab, singleTab] = state.workspaces;

  expect(countWorkspaceAgents(multiTab)).toBe(1);
  expect(countTabAgents(multiTab.tabs[0])).toBe(1);
  expect(countTabAgents(multiTab.tabs[1])).toBe(0);
  // シェルだけのスペース。ペインの agentStatus が blocked でも、エージェントはいない。
  expect(countWorkspaceAgents(singleTab)).toBe(0);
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

test("the focused workspace and the focused tab start expanded", () => {
  expect([...initialExpanded(state)]).toEqual(["w1", "w1:t1"]);
});

test("workspaces of the same repo are grouped under the repo", () => {
  const root = {
    ...state.workspaces[0],
    worktree: {
      repoName: "hwc",
      repoRoot: "/repo",
      checkoutPath: "/repo",
      isLinkedWorktree: false,
      managed: true,
    },
  };
  const linked = {
    ...state.workspaces[1],
    worktree: {
      repoName: "hwc",
      repoRoot: "/repo",
      checkoutPath: "/repo-wt",
      isLinkedWorktree: true,
      managed: true,
    },
  };
  const flat = { ...state, workspaces: [root, linked, state.workspaces[1]] };
  const groups = groupWorkspaces(flat.workspaces);

  // 本体を親に、linked worktree と git 管理外はそれぞれの位置に残す。
  expect(groups.map((group) => [group.repoName, group.host?.id ?? null])).toEqual([
    ["hwc", "w1"],
    [null, "w2"],
  ]);
  expect(groups[0].linked.map((workspace) => workspace.id)).toEqual(["w2"]);
});

test("a repo without a main checkout still forms one group", () => {
  const linked = {
    ...state.workspaces[1],
    worktree: {
      repoName: "hwc",
      repoRoot: "/repo",
      checkoutPath: "/repo-wt",
      isLinkedWorktree: true,
      managed: true,
    },
  };
  const groups = groupWorkspaces([linked]);

  expect(groups).toHaveLength(1);
  expect(groups[0].host).toBeNull();
  expect(groups[0].linked.map((workspace) => workspace.id)).toEqual(["w2"]);
  expect([...initialExpanded({ ...state, workspaces: [linked] })]).toContain("repo:hwc");
});

const PLACE_KEY = "place:%2Fwork%2Fmypi:mypi";

function duplicateState(): AppState {
  return {
    ...state,
    workspaces: ["w4", "w5"].map((id, index) => ({
      ...state.workspaces[1]!,
      id,
      label: "mypi",
      path: "/work/mypi",
      focused: index === 0,
      tabs: [],
    })),
  };
}

function unmanagedDuplicateState(): AppState {
  const duplicate = duplicateState();
  return {
    ...duplicate,
    workspaces: duplicate.workspaces.map((workspace) => ({
      ...workspace,
      worktree: {
        repoName: "mypi",
        repoRoot: "/work",
        checkoutPath: "/work/mypi",
        isLinkedWorktree: false,
        managed: false,
      },
    })),
  };
}

test("native spaces with the same path and label are grouped as one place", () => {
  const duplicate = duplicateState();
  const groups = groupWorkspaces(duplicate.workspaces);

  expect(groups).toHaveLength(1);
  expect(groups[0].place).toEqual({
    key: PLACE_KEY,
    path: "/work/mypi",
    label: "mypi",
  });
  expect(groups[0].host?.id).toBe("w4");
  expect(groups[0].linked.map((workspace) => workspace.id)).toEqual(["w5"]);
  expect(groupMembers(groups[0]).map((workspace) => workspace.id)).toEqual(["w4", "w5"]);
});

test("unmanaged git duplicates are grouped as a place, not a repo", () => {
  const duplicate = unmanagedDuplicateState();
  const groups = groupWorkspaces(duplicate.workspaces);

  expect(groups).toHaveLength(1);
  expect(groups[0].place?.key).toBe(PLACE_KEY);
  expect(groups[0].repoName).toBeNull();
});

test("unmanaged git spaces at different places still group by repo", () => {
  const duplicate = duplicateState();
  const worktree = {
    repoName: "mypi",
    repoRoot: "/work",
    checkoutPath: "/work/mypi",
    isLinkedWorktree: false,
    managed: false,
  };
  const first = { ...duplicate.workspaces[0]!, path: "/work/a", worktree };
  const second = { ...duplicate.workspaces[1]!, id: "w5", path: "/work/b", worktree };
  const groups = groupWorkspaces([first, second]);

  expect(groups).toHaveLength(1);
  expect(groups[0].repoName).toBe("mypi");
  expect(groups[0].place).toBeNull();
  expect(groupMembers(groups[0]).map((workspace) => workspace.id)).toEqual(["w4", "w5"]);
});

test("the same path with a different label stays separate", () => {
  const duplicate = duplicateState();
  const first = duplicate.workspaces[0]!;
  const groups = groupWorkspaces([first, { ...duplicate.workspaces[1]!, label: "mypi review" }]);

  expect(groups).toHaveLength(2);
  expect(groups.every((group) => group.place === null)).toBe(true);
});

test("the same label at a different path stays separate", () => {
  const duplicate = duplicateState();
  const first = duplicate.workspaces[0]!;
  const groups = groupWorkspaces([
    first,
    { ...duplicate.workspaces[1]!, path: "/work/other/mypi" },
  ]);

  expect(groups).toHaveLength(2);
  expect(groups.every((group) => group.place === null)).toBe(true);
});

test("a single native space is not a place group", () => {
  const groups = groupWorkspaces([duplicateState().workspaces[0]!]);

  expect(groups).toHaveLength(1);
  expect(groups[0].place).toBeNull();
});

test("any space except the last one can be closed", () => {
  const duplicate = duplicateState();
  expect(canCloseSpace(duplicate, "w4")).toBe(true);
  expect(canCloseSpace(duplicate, "w5")).toBe(true);
  expect(canCloseSpace(unmanagedDuplicateState(), "w4")).toBe(true);
  expect(canCloseSpace({ ...duplicate, workspaces: [duplicate.workspaces[0]!] }, "w4")).toBe(false);
  expect(canCloseSpace({ ...state, workspaces: [state.workspaces[0]!] }, "w1")).toBe(false);
  expect(canCloseSpace({ ...state, workspaces: [state.workspaces[0]!] }, "w9")).toBe(false);
});

test("a native space that is not duplicated can be closed while another space exists", () => {
  const single = { ...state, workspaces: [state.workspaces[0]!, state.workspaces[1]!] };

  expect(canCloseSpace(single, "w1")).toBe(true);
  expect(canCloseSpace(single, "w2")).toBe(true);
});

test("a linked worktree managed by herdr is left to removal", () => {
  const linked: WorkspaceState = {
    ...state.workspaces[0]!,
    id: "w3",
    worktree: {
      repoName: "hwc",
      repoRoot: "/repo",
      checkoutPath: "/repo-wt",
      isLinkedWorktree: true,
      managed: true,
    },
  };
  const withLinked = { ...state, workspaces: [state.workspaces[0]!, linked] };

  expect(canCloseSpace(withLinked, "w3")).toBe(false);
  expect(canCloseSpace(withLinked, "w1")).toBe(true);
});

test("a linked checkout that herdr does not manage can be closed", () => {
  const linked: WorkspaceState = {
    ...state.workspaces[0]!,
    id: "w3",
    worktree: {
      repoName: "hwc",
      repoRoot: "/repo",
      checkoutPath: "/repo-wt",
      isLinkedWorktree: true,
      managed: false,
    },
  };
  const withLinked = { ...state, workspaces: [state.workspaces[0]!, linked] };

  expect(canCloseSpace(withLinked, "w3")).toBe(true);
});

test("a place group opens when a member is focused and is known to the tree", () => {
  const duplicate = duplicateState();
  expect(initialExpanded(duplicate).has(PLACE_KEY)).toBe(true);
  expect(groupIds(duplicate).has(PLACE_KEY)).toBe(true);

  const single = { ...duplicate, workspaces: [duplicate.workspaces[0]!] };
  expect(groupIds(single).has(PLACE_KEY)).toBe(false);
});

test("the place status is the most urgent member status", () => {
  expect(mostUrgentStatus(["idle", "working"])).toBe("working");
  expect(mostUrgentStatus(["done", "blocked"])).toBe("blocked");
  expect(mostUrgentStatus(["unknown", "idle"])).toBe("idle");
  expect(mostUrgentStatus([])).toBe("unknown");
});

test("a pane without an agent is a shell", () => {
  expect(
    isShellPane({
      id: "w1:p3",
      title: "bash",
      label: null,
      agent: null,
      agentStatus: "idle",
      focused: false,
      chat: false,
    }),
  ).toBe(true);
  expect(
    isShellPane({
      id: "w1:p1",
      title: "π - hwc",
      label: null,
      agent: "pi",
      agentStatus: "idle",
      focused: false,
      chat: true,
    }),
  ).toBe(false);
});

// 会話に出す別のペインの名前は、一覧やタブと同じ。閉じたペインは状態に無いので、ID のまま見せる側に任せる。
test("a pane is looked up by id and named as the list names it, and a pane that is gone has no name", () => {
  expect(paneNameById(state, "w1:p1")).toBe(paneDisplayName(findPane(state, "w1:p1")!));
  expect(paneNameById(state, "w9:p9")).toBeNull();
});

function parentPane(
  id: string,
  agent: string | null,
  agentStatus: PaneState["agentStatus"] = "idle",
): PaneState {
  return {
    id,
    title: null,
    label: null,
    agent,
    agentStatus,
    focused: false,
    chat: false,
  };
}

function parentWorkspace(id: string, tabs: readonly (readonly PaneState[])[]): WorkspaceState {
  return {
    id,
    label: id,
    agentStatus: "unknown",
    focused: false,
    worktree: null,
    tabs: tabs.map((panes, index) => ({
      id: `${id}:t${index + 1}`,
      label: String(index + 1),
      agentStatus: "unknown" as const,
      focused: false,
      panes: [...panes],
    })),
  };
}

test("the parent mark is only needed when the space has more than one agent", () => {
  const state: AppState = {
    focusedWorkspaceId: null,
    focusedTabId: null,
    focusedPaneId: null,
    activeOrder: [],
    usageProviders: DEFAULT_USAGE_PROVIDERS,
    mcp: DEFAULT_MCP_SETTINGS,
    usage: [],
    version: 1,
    times: NO_TIMES,
    workspaces: [
      parentWorkspace("w1", [
        [parentPane("w1:p1", "pi", "done"), parentPane("w1:p2", "codex", "working")],
      ]),
      parentWorkspace("w2", [[parentPane("w2:p1", "pi", "working")]]),
      parentWorkspace("w3", [
        [parentPane("w3:p1", null, "idle"), parentPane("w3:p2", "pi", "done")],
        [parentPane("w3:p3", "codex", "idle")],
      ]),
      parentWorkspace("w4", [[parentPane("w4:p1", null, "idle")]]),
    ],
  };

  // 1 枚だけのスペースは親が自明なので出さない。シェルは親にならない。
  expect([...markedParentPaneIds(state)]).toEqual(["w1:p1", "w3:p2"]);
});

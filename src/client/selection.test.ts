import { DEFAULT_USAGE_PROVIDERS } from "../shared/usage-providers";
import { DEFAULT_MCP_SETTINGS } from "../shared/mcp";
import { expect, test } from "bun:test";
import { type AppState, NO_TIMES } from "../server/herdr/state";
import {
  defaultPaneOf,
  expandForPane,
  expandForWorkspace,
  revealPane,
  revealPaneGroups,
  workspaceGroupIds,
} from "./selection";

const state: AppState = {
  focusedWorkspaceId: "w1",
  focusedTabId: "w1:t1",
  focusedPaneId: "w1:p1",
  activeOrder: [],
  usageProviders: DEFAULT_USAGE_PROVIDERS,
  mcp: DEFAULT_MCP_SETTINGS,
  usage: [],
  version: 1,
  times: NO_TIMES,
  workspaces: [
    {
      id: "w1",
      label: "hwc",
      agentStatus: "idle",
      focused: true,
      worktree: null,
      tabs: [
        {
          id: "w1:t1",
          label: "1",
          agentStatus: "idle" as const,
          focused: true,
          panes: [pane("w1:p1"), pane("w1:p2")],
        },
      ],
    },
    {
      id: "w2",
      label: "u7agent",
      agentStatus: "working",
      focused: false,
      worktree: {
        repoName: "u7agent",
        repoRoot: null,
        checkoutPath: null,
        isLinkedWorktree: true,
        managed: true,
      },
      tabs: [
        {
          id: "w2:t1",
          label: "",
          agentStatus: "idle" as const,
          focused: false,
          panes: [pane("w2:p1")],
        },
      ],
    },
  ],
};

function pane(id: string) {
  return {
    id,
    title: null,
    label: null,
    agent: "pi",
    agentStatus: "idle" as const,
    focused: false,
    chat: true,
  };
}

const PLACE_KEY = "place:%2Fwork%2Fmypi:mypi";

// 同じ場所を指す Herdr ネイティブのスペース。worktree を持たないので、パスと
// ラベルで 1 つの場所に束ねる。
const duplicateState: AppState = {
  ...state,
  workspaces: ["w3", "w4"].map((id, index) => ({
    ...state.workspaces[0]!,
    id,
    label: "mypi",
    path: "/work/mypi",
    focused: index === 0,
    tabs: [
      {
        ...state.workspaces[0]!.tabs[0]!,
        id: `${id}:t1`,
        focused: index === 0,
        panes: [pane(`${id}:p1`)],
      },
    ],
  })),
};

test("a pane selected from a tab, a cell or the list opens its place", () => {
  const open = revealPane(state, "w2:p1", new Set(["w1"]));
  expect([...open].sort()).toEqual(["repo:u7agent", "w1", "w2", "w2:t1"]);
  expect(revealPaneGroups(state, "w2:p1").sort()).toEqual(["repo:u7agent", "w2", "w2:t1"]);
});

// タブ・セル・一覧からの移動は「いまこのペインを見たい」という指示。自分で畳んでいた
// 記憶より優先する（expandForPane は初期表示の復元だけが使う）。
test("an explicit move opens a folded group", () => {
  const folded = new Set(["w1"]);
  expect([...revealPane(state, "w2:p1", folded)].sort()).toEqual([
    "repo:u7agent",
    "w1",
    "w2",
    "w2:t1",
  ]);
  expect(revealPaneGroups(state, "w9:p1")).toEqual([]);
});

test("the reopened pane has its workspace and tab open", () => {
  const open = expandForPane(state, "w2:p1", new Set(["w1"]), new Map());
  expect([...open].sort()).toEqual(["repo:u7agent", "w1", "w2", "w2:t1"]);
});

test("a group the user folded stays folded", () => {
  const closed = expandForPane(state, "w2:p1", new Set(["w1"]), new Map([["w2", false]]));
  expect([...closed].sort()).toEqual(["repo:u7agent", "w1", "w2:t1"]);

  const tabClosed = expandForPane(state, "w2:p1", new Set(["w1"]), new Map([["w2:t1", false]]));
  expect([...tabClosed].sort()).toEqual(["repo:u7agent", "w1", "w2"]);
});

test("a pane outside the tree opens nothing extra", () => {
  const open = new Set(["w1"]);
  expect([...expandForPane(state, "w9:p1", open, new Map())]).toEqual(["w1"]);
});

test("the default pane is the first pane of the leftmost non-empty tab", () => {
  expect(defaultPaneOf(state.workspaces[1])?.tab.id).toBe("w2:t1");
  expect(defaultPaneOf(state.workspaces[1])?.pane.id).toBe("w2:p1");

  const workspace = state.workspaces[1];
  const emptyFirst = {
    ...workspace,
    tabs: [{ ...workspace.tabs[0], id: "w2:t0", panes: [] }, ...workspace.tabs],
  };
  expect(defaultPaneOf(emptyFirst)?.tab.id).toBe("w2:t1");
});

test("moving from a band opens the space, its tab and the repo group", () => {
  const open = expandForWorkspace(state, "w2", new Set(["w1"]));
  expect(open === null ? [] : [...open].sort()).toEqual(["repo:u7agent", "w1", "w2", "w2:t1"]);
  expect(workspaceGroupIds(state, state.workspaces[1])).toEqual(["w2", "w2:t1", "repo:u7agent"]);
  expect(expandForWorkspace(state, "w9", new Set(["w1"]))).toBeNull();
});

test("a native duplicate opens its place along with its own space", () => {
  expect([...revealPane(duplicateState, "w4:p1", new Set())].sort()).toEqual([
    PLACE_KEY,
    "w4",
    "w4:t1",
  ]);
  expect(revealPaneGroups(duplicateState, "w4:p1").sort()).toEqual([PLACE_KEY, "w4", "w4:t1"]);
  const open = expandForWorkspace(duplicateState, "w4", new Set());
  expect(open === null ? [] : [...open].sort()).toEqual([PLACE_KEY, "w4", "w4:t1"]);
  expect(workspaceGroupIds(duplicateState, duplicateState.workspaces[1]!)).toEqual([
    "w4",
    "w4:t1",
    PLACE_KEY,
  ]);
});

test("a folded place stays folded on restore", () => {
  expect([...expandForPane(duplicateState, "w4:p1", new Set(), new Map())].sort()).toEqual([
    PLACE_KEY,
    "w4",
    "w4:t1",
  ]);
  expect(
    [...expandForPane(duplicateState, "w4:p1", new Set(), new Map([[PLACE_KEY, false]]))].sort(),
  ).toEqual(["w4", "w4:t1"]);
});

import { expect, test } from "bun:test";
import {
  type HerdrSnapshot,
  parsePaneRead,
  parseSnapshot,
  parseWorkspaceCreated,
  parseWorktreeCreated,
} from "./contract";

const snapshot: HerdrSnapshot = {
  focused_workspace_id: "w1",
  focused_tab_id: "w1:t1",
  focused_pane_id: "w1:p2",
  workspaces: [
    {
      workspace_id: "w1",
      label: "hwc",
      agent_status: "working",
      focused: true,
      worktree: {
        repo_name: "hwc",
        repo_root: "/home/dev/workspaces/hwc",
        checkout_path: "/home/dev/worktrees/hwc-ui",
        is_linked_worktree: true,
      },
    },
  ],
  tabs: [
    { tab_id: "w1:t1", workspace_id: "w1", label: "main", agent_status: "working", focused: true },
  ],
  panes: [
    {
      pane_id: "w1:p2",
      workspace_id: "w1",
      tab_id: "w1:t1",
      label: "impl-client-api",
      agent_status: "working",
      focused: true,
      agent_session: null,
      cwd: null,
    },
  ],
  agents: [
    {
      pane_id: "w1:p2",
      workspace_id: null,
      cwd: null,
      agent: "pi",
      name: "hwc-w1-p2",
      terminal_title_stripped: "π - hwc",
    },
  ],
};

test("parseSnapshot keeps the fields the state needs", () => {
  expect(parseSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
});

test("parseSnapshot accepts a snapshot without the optional collections", () => {
  expect(parseSnapshot({ focused_workspace_id: "w1" })).toMatchObject({
    focused_workspace_id: "w1",
    focused_tab_id: null,
    workspaces: [],
    tabs: [],
    panes: [],
    agents: [],
  });
});

test("parseSnapshot maps an unknown agent status to unknown", () => {
  const parsed = parseSnapshot({
    panes: [{ pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1", agent_status: "sleeping" }],
  });

  expect(parsed.panes?.[0]?.agent_status).toBe("unknown");
});

test("parseSnapshot keeps a pane label and folds an unset one into null", () => {
  const parsed = parseSnapshot({
    panes: [
      { pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1", label: "impl-client-api" },
      { pane_id: "w1:p2", workspace_id: "w1", tab_id: "w1:t1", label: "" },
      { pane_id: "w1:p3", workspace_id: "w1", tab_id: "w1:t1" },
      { pane_id: "w1:p4", workspace_id: "w1", tab_id: "w1:t1", label: null },
    ],
  });

  expect(parsed.panes?.map((pane) => pane.label)).toEqual(["impl-client-api", null, null, null]);
});

test("parseSnapshot rejects a payload that is not a snapshot", () => {
  expect(() => parseSnapshot(null)).toThrow("must be an object");
  expect(() => parseSnapshot([{ workspaces: [] }])).toThrow("must be an object");
  expect(() => parseSnapshot({ workspaces: "w1" })).toThrow("must be an array");
});

test("parseSnapshot keeps workspaces that are not in git without a worktree", () => {
  const parsed = parseSnapshot({ workspaces: [{ workspace_id: "w1", label: "notes" }] });

  expect(parsed.workspaces?.[0]?.worktree).toBeNull();
});

test("a worktree without paths keeps nulls for them", () => {
  const parsed = parseSnapshot({
    workspaces: [{ workspace_id: "w1", worktree: { repo_name: "hwc" } }],
  });

  expect(parsed.workspaces?.[0].worktree).toEqual({
    repo_name: "hwc",
    repo_root: null,
    checkout_path: null,
    is_linked_worktree: false,
  });
});

test("parseSnapshot rejects a worktree without a repo name", () => {
  expect(() => parseSnapshot({ workspaces: [{ workspace_id: "w1", worktree: {} }] })).toThrow(
    "snapshot.workspaces[0].worktree.repo_name",
  );
});

test("parseSnapshot rejects a record without its id", () => {
  expect(() => parseSnapshot({ workspaces: [{ label: "hwc" }] })).toThrow(
    "snapshot.workspaces[0].workspace_id",
  );
  expect(() => parseSnapshot({ tabs: [{ tab_id: "w1:t1" }] })).toThrow(
    "snapshot.tabs[0].workspace_id",
  );
  expect(() => parseSnapshot({ panes: [{ pane_id: "w1:p1", workspace_id: "w1" }] })).toThrow(
    "snapshot.panes[0].tab_id",
  );
});

function paneRead(overrides: Record<string, unknown> = {}, read: Record<string, unknown> = {}) {
  return {
    type: "pane_read",
    ...overrides,
    read: {
      pane_id: "w1:p1",
      text: "hello\n",
      truncated: true,
      revision: 7,
      format: "ansi",
      source: "recent",
      ...read,
    },
  };
}

test("parsePaneRead keeps the output text and how much was cut off", () => {
  expect(parsePaneRead(paneRead(), "w1:p1")).toEqual({
    paneId: "w1:p1",
    text: "hello\n",
    truncated: true,
    revision: 7,
  });
});

test("parsePaneRead rejects a result without the read record", () => {
  expect(() => parsePaneRead({ type: "pane_read" }, "w1:p1")).toThrow("pane_read.read");
  expect(() => parsePaneRead(paneRead({}, { text: 1 }), "w1:p1")).toThrow(
    "pane_read.read.text must be a string",
  );
  expect(() => parsePaneRead(paneRead({}, { truncated: "no" }), "w1:p1")).toThrow(
    "pane_read.read.truncated must be a boolean",
  );
});

test("parsePaneRead rejects a revision that is not a non-negative integer", () => {
  for (const revision of [null, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2, "7"]) {
    expect(() => parsePaneRead(paneRead({}, { revision }), "w1:p1")).toThrow(
      "pane_read.read.revision must be a non-negative safe integer",
    );
  }
});

test("parsePaneRead rejects another pane than the one that was asked for", () => {
  expect(() => parsePaneRead(paneRead(), "w1:p9")).toThrow("pane_read.read.pane_id must be w1:p9");
});

test("parsePaneRead rejects a result that is not a pane read", () => {
  expect(() => parsePaneRead({ type: "ok" }, "w1:p1")).toThrow(
    "pane_read.type must be pane_read, got ok",
  );
  expect(() => parsePaneRead(null, "w1:p1")).toThrow("pane_read must be an object");
});

test("parseSnapshot reads the agent session of a pane", () => {
  const parsed = parseSnapshot({
    panes: [
      {
        pane_id: "w1:p1",
        workspace_id: "w1",
        tab_id: "w1:t1",
        agent_session: {
          agent: "pi",
          source: "herdr:pi",
          kind: "path",
          value: "/sessions/--home-dev--/2026-01-01.jsonl",
        },
      },
    ],
  });

  expect(parsed.panes?.[0]?.agent_session).toEqual({
    agent: "pi",
    source: "herdr:pi",
    kind: "path",
    value: "/sessions/--home-dev--/2026-01-01.jsonl",
  });
});

test("parseSnapshot keeps a broken agent session as null instead of failing", () => {
  const parsed = parseSnapshot({
    panes: [
      { pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1", agent_session: "pi" },
      { pane_id: "w1:p2", workspace_id: "w1", tab_id: "w1:t1", agent_session: null },
      {
        pane_id: "w1:p3",
        workspace_id: "w1",
        tab_id: "w1:t1",
        agent_session: { agent: "pi", kind: "path" },
      },
    ],
  });

  expect(parsed.panes?.map((pane) => pane.agent_session)).toEqual([
    null,
    null,
    { agent: "pi", source: null, kind: "path", value: null },
  ]);
});

test("parseSnapshot leaves a pane without an agent session as null", () => {
  const parsed = parseSnapshot({
    panes: [{ pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" }],
  });

  expect(parsed.panes?.[0]?.agent_session).toBeNull();
});

test("parseWorktreeCreated reads the new workspace and its first pane", () => {
  expect(
    parseWorktreeCreated({
      type: "worktree_created",
      workspace: { workspace_id: "w2", label: "hwc worktree/api" },
      tab: { tab_id: "w2:t1" },
      root_pane: { pane_id: "w2:p1", workspace_id: "w2" },
      worktree: { repo_name: "hwc", is_linked_worktree: true },
    }),
  ).toEqual({ workspaceId: "w2", paneId: "w2:p1" });
});

test.each([
  ["a result that is not a creation", { type: "worktree_opened" }],
  ["a creation without the workspace", { type: "worktree_created", root_pane: {} }],
  [
    "a creation without the root pane",
    { type: "worktree_created", workspace: { workspace_id: "w2" } },
  ],
  [
    "a creation with an empty pane id",
    { type: "worktree_created", workspace: { workspace_id: "w2" }, root_pane: { pane_id: "" } },
  ],
])("parseWorktreeCreated rejects %s", (_label, value) => {
  expect(() => parseWorktreeCreated(value)).toThrow();
});

test("parseWorkspaceCreated reads the new workspace and its first pane", () => {
  expect(
    parseWorkspaceCreated({
      type: "workspace_created",
      workspace: { workspace_id: "w3", label: "web" },
      tab: { tab_id: "w3:t1" },
      root_pane: { pane_id: "w3:p1", workspace_id: "w3" },
    }),
  ).toEqual({ workspaceId: "w3", paneId: "w3:p1" });
});

test("parseWorkspaceCreated rejects a worktree creation", () => {
  expect(() =>
    parseWorkspaceCreated({
      type: "worktree_created",
      workspace: { workspace_id: "w3" },
      root_pane: { pane_id: "w3:p1" },
    }),
  ).toThrow();
});

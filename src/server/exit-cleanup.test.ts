import { DEFAULT_USAGE_PROVIDERS } from "../shared/usage-providers";
import { DEFAULT_MCP_SETTINGS } from "../shared/mcp";
import { expect, test } from "bun:test";
import { createExitCleanup } from "./exit-cleanup";
import { type AppState, NO_TIMES, type PaneState, type StateStore } from "./herdr/state";

function pane(agent: string | null): PaneState {
  return {
    id: "w1:p1",
    title: null,
    label: null,
    agent,
    agentStatus: agent === null ? "unknown" : "idle",
    focused: true,
    chat: agent !== null,
  };
}

function stateWith(agent: string | null): AppState {
  return {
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
        agentStatus: agent === null ? "unknown" : "idle",
        focused: true,
        worktree: null,
        tabs: [
          {
            id: "w1:t1",
            label: "main",
            agentStatus: agent === null ? "unknown" : "idle",
            focused: true,
            panes: [pane(agent)],
          },
        ],
      },
    ],
  };
}

const empty: AppState = {
  focusedWorkspaceId: null,
  focusedTabId: null,
  focusedPaneId: null,
  activeOrder: [],
  usageProviders: DEFAULT_USAGE_PROVIDERS,
  mcp: DEFAULT_MCP_SETTINGS,
  usage: [],
  version: 1,
  times: NO_TIMES,
  workspaces: [],
};

function createFakeStore(initial: AppState) {
  let current = initial;
  const listeners = new Set<(state: AppState, observed: boolean) => void>();
  const store: Pick<StateStore, "get" | "onChange"> & {
    push: (next: AppState, observed: boolean) => void;
    listening: () => number;
  } = {
    get: () => current,
    onChange: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    push: (next, observed) => {
      current = next;
      for (const listener of listeners) listener(next, observed);
    },
    listening: () => listeners.size,
  };
  return store;
}

function createFakePanes() {
  const clearCalls: string[] = [];
  const clear = async ({ paneId }: { paneId: string }) => {
    clearCalls.push(paneId);
  };
  return { panes: { clear }, clearCalls };
}

const noop = () => {};

// 短い上限で、テストの間にタイマーを残さない。
const SHORT_TIMEOUT_MS = 20;

test("clears the old agent screen once the pane is a shell", () => {
  const store = createFakeStore(stateWith("opencode"));
  const { panes, clearCalls } = createFakePanes();
  const exitCleanup = createExitCleanup(store, panes, noop);

  exitCleanup("w1:p1", "opencode");
  store.push(stateWith(null), true);

  expect(clearCalls).toEqual(["w1:p1"]);
  // 消した後は購読も外す。状態が届くたびに同じペインを消さない。
  expect(store.listening()).toBe(0);
  store.push(stateWith(null), true);
  expect(clearCalls).toEqual(["w1:p1"]);
});

test("waits while the agent is still running", () => {
  const store = createFakeStore(stateWith("opencode"));
  const { panes, clearCalls } = createFakePanes();
  const exitCleanup = createExitCleanup(store, panes, noop);

  exitCleanup("w1:p1", "opencode");
  store.push(stateWith("opencode"), true);

  expect(clearCalls).toEqual([]);
  expect(store.listening()).toBe(1);
});

// 画面は、あとから別の操作の出力が載るので期限を置く。預かりは、エージェントが終わるまで残す方針。
test("past the limit it stops clearing the screen but still drops what hwc holds", async () => {
  const store = createFakeStore(stateWith("pi"));
  const { panes, clearCalls } = createFakePanes();
  const exited: string[] = [];
  const exitCleanup = createExitCleanup(
    store,
    panes,
    (paneId) => exited.push(paneId),
    SHORT_TIMEOUT_MS,
  );

  exitCleanup("w1:p1", "pi");
  await Bun.sleep(SHORT_TIMEOUT_MS * 2);
  expect(store.listening()).toBe(1);

  store.push(stateWith(null), true);
  expect(clearCalls).toEqual([]);
  expect(exited).toEqual(["w1:p1"]);
  expect(store.listening()).toBe(0);
});

test("asking again after the limit clears the screen when the agent then leaves", async () => {
  const store = createFakeStore(stateWith("pi"));
  const { panes, clearCalls } = createFakePanes();
  const exitCleanup = createExitCleanup(store, panes, noop, SHORT_TIMEOUT_MS);

  exitCleanup("w1:p1", "pi");
  await Bun.sleep(SHORT_TIMEOUT_MS * 2);
  exitCleanup("w1:p1", "pi");
  expect(store.listening()).toBe(1);

  store.push(stateWith(null), true);
  expect(clearCalls).toEqual(["w1:p1"]);
});

test("does not register for an agent that is not the one asked to quit", () => {
  const store = createFakeStore(stateWith("pi"));
  const { panes, clearCalls } = createFakePanes();
  const exited: string[] = [];

  createExitCleanup(store, panes, (paneId) => exited.push(paneId))("w1:p1", "agy");
  store.push(stateWith(null), true);

  expect(store.listening()).toBe(0);
  expect(clearCalls).toEqual([]);
  expect(exited).toEqual([]);
});

test("drops what hwc holds for the pane once the agent has left, and not before", () => {
  const store = createFakeStore(stateWith("pi"));
  const { panes } = createFakePanes();
  const exited: string[] = [];
  const exitCleanup = createExitCleanup(store, panes, (paneId) => exited.push(paneId));

  exitCleanup("w1:p1", "pi");
  store.push(stateWith("pi"), true);
  expect(exited).toEqual([]);

  store.push(stateWith(null), true);
  expect(exited).toEqual(["w1:p1"]);
});

test("keeps what hwc holds when another agent took over the pane or the pane is gone", () => {
  for (const next of [stateWith("codex"), empty]) {
    const store = createFakeStore(stateWith("pi"));
    const { panes } = createFakePanes();
    const exited: string[] = [];
    createExitCleanup(store, panes, (paneId) => exited.push(paneId))("w1:p1", "pi");

    store.push(next, true);

    expect(exited).toEqual([]);
  }
});

test("clears immediately when the exit is already visible", () => {
  const store = createFakeStore(stateWith(null));
  const { panes, clearCalls } = createFakePanes();

  createExitCleanup(store, panes, noop)("w1:p1", "opencode");

  expect(clearCalls).toEqual(["w1:p1"]);
});

test("does not clear a pane that is gone or was replaced by another agent", () => {
  const gone = createFakeStore(stateWith("opencode"));
  const first = createFakePanes();
  const cleanupGone = createExitCleanup(gone, first.panes, noop);
  cleanupGone("w1:p1", "opencode");
  gone.push(empty, true);
  expect(first.clearCalls).toEqual([]);
  expect(gone.listening()).toBe(0);

  const replaced = createFakeStore(stateWith("opencode"));
  const second = createFakePanes();
  const cleanupReplaced = createExitCleanup(replaced, second.panes, noop);
  cleanupReplaced("w1:p1", "opencode");
  replaced.push(stateWith("codex"), true);
  expect(second.clearCalls).toEqual([]);
  expect(replaced.listening()).toBe(0);
});

test("ignores panes that are not in the state", () => {
  const store = createFakeStore(stateWith("opencode"));
  const { panes, clearCalls } = createFakePanes();

  createExitCleanup(store, panes, noop)("w1:p9", "opencode");

  expect(clearCalls).toEqual([]);
  expect(store.listening()).toBe(0);
});

test("does not repeat a pending exit request", () => {
  const store = createFakeStore(stateWith("opencode"));
  const { panes, clearCalls } = createFakePanes();
  const exitCleanup = createExitCleanup(store, panes, noop);

  exitCleanup("w1:p1", "opencode");
  exitCleanup("w1:p1", "opencode");
  expect(store.listening()).toBe(1);

  store.push(stateWith(null), true);
  expect(clearCalls).toEqual(["w1:p1"]);
});

test("ignores a failed clear", async () => {
  const store = createFakeStore(stateWith("opencode"));
  const clear = async () => {
    throw new Error("socket closed");
  };

  createExitCleanup(store, { clear }, noop)("w1:p1", "opencode");
  store.push(stateWith(null), true);
  await Bun.sleep(0);

  expect(store.listening()).toBe(0);
});

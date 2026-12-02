import { expect, test } from "bun:test";
import { HerdrError } from "./herdr/socket";
import type { AppState } from "./herdr/state";
import {
  state,
  workingState,
  chatPane,
  chatState,
  twoChatPanesState,
  createFakeStore,
  createTestApp,
  removeAgent,
} from "./app.test-helpers";

test("POST /api/panes/:id/close closes the pane by id", async () => {
  const seen: unknown[] = [];
  const { app } = createTestApp({
    state: twoChatPanesState,
    panes: {
      close: async (options) => {
        seen.push(options);
      },
    },
  });
  const response = await app.request("/api/panes/w1:p1/close", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(seen).toEqual([{ paneId: "w1:p1" }]);
});

test.each([state, chatState, workingState])(
  "close refuses the last pane without closing or exiting it",
  async (initial) => {
    const seen: string[] = [];
    const { app } = createTestApp({
      state: initial,
      panes: {
        close: async () => {
          seen.push("close");
        },
        exit: async () => {
          seen.push("exit");
        },
      },
    });
    const response = await app.request("/api/panes/w1:p1/close", {
      method: "POST",
      headers: { "content-type": "application/json" },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "pane_action_changed" });
    expect(seen).toEqual([]);
  },
);

test("close refreshes before checking the action, but not after sending it", async () => {
  let refreshes = 0;
  const store = createFakeStore(twoChatPanesState);
  const { app } = createTestApp({
    store: {
      ...store,
      refresh: async () => {
        refreshes += 1;
        return twoChatPanesState;
      },
    },
  });
  const response = await app.request("/api/panes/w1:p1/close", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  expect(response.status).toBe(200);
  expect(refreshes).toBe(1);
});

test("exit refreshes before checking the action, then once more to see the agent gone", async () => {
  const store = createFakeStore(chatState);
  const { app } = createTestApp({ store });
  const response = await app.request("/api/panes/w1:p1/exit", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  expect(response.status).toBe(200);
  expect(store.refreshCount()).toBe(2);
});

test("close rechecks a stale snapshot and refuses what is now the last pane", async () => {
  const seen: string[] = [];
  const { app } = createTestApp({
    store: { ...createFakeStore(twoChatPanesState), refresh: async () => chatState },
    panes: {
      close: async () => {
        seen.push("close");
      },
    },
  });
  const response = await app.request("/api/panes/w1:p1/close", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  expect(response.status).toBe(409);
  expect(seen).toEqual([]);
});

test.each(["close", "exit"])(
  "%s never uses a cached snapshot when refreshing fails",
  async (action) => {
    const seen: string[] = [];
    const { app } = createTestApp({
      state: action === "close" ? twoChatPanesState : chatState,
      storeFailure: new Error("socket closed"),
      panes: {
        close: async () => {
          seen.push("close");
        },
        exit: async () => {
          seen.push("exit");
        },
      },
    });
    const response = await app.request(`/api/panes/w1:p1/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
    });
    expect(response.status).toBe(502);
    expect(seen).toEqual([]);
  },
);

test("a failed close does not prevent subsequent requests from being checked", async () => {
  let attempts = 0;
  const { app } = createTestApp({
    state: twoChatPanesState,
    panes: {
      close: async () => {
        attempts += 1;
        if (attempts === 1) throw new HerdrError("socket_closed", "socket closed");
      },
    },
  });
  const statuses: number[] = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await app.request("/api/panes/w1:p1/close", {
      method: "POST",
      headers: { "content-type": "application/json" },
    });
    statuses.push(response.status);
  }
  expect(statuses).toEqual([502, 200]);
});

test("simultaneous closes cannot both remove the two remaining panes", async () => {
  const store = createFakeStore(twoChatPanesState);
  const seen: string[] = [];
  const { app } = createTestApp({
    store,
    panes: {
      close: async ({ paneId }) => {
        seen.push(paneId);
        store.push(
          {
            ...chatState,
            workspaces: [
              {
                ...chatState.workspaces[0]!,
                tabs: [
                  {
                    ...chatState.workspaces[0]!.tabs[0]!,
                    panes: [{ ...chatPane, id: "w1:p2" }],
                  },
                ],
              },
            ],
          },
          true,
        );
      },
    },
  });
  const responses = await Promise.all(
    ["w1:p1", "w1:p2"].map((id) =>
      app.request(`/api/panes/${id}/close`, {
        method: "POST",
        headers: { "content-type": "application/json" },
      }),
    ),
  );
  expect(responses.map((response) => response.status)).toEqual([200, 409]);
  expect(seen).toEqual(["w1:p1"]);
});

test("exit requests agent shutdown while leaving the last pane and selection intact", async () => {
  const store = createFakeStore(chatState);
  const seen: unknown[] = [];
  const { app } = createTestApp({
    store,
    panes: {
      exit: async (options) => {
        seen.push(options);
        removeAgent(store, options.paneId);
      },
    },
  });
  const response = await app.request("/api/panes/w1:p1/exit", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  expect(response.status).toBe(200);
  expect(seen).toEqual([{ paneId: "w1:p1" }]);
  const after = store.get()!;
  expect(after.focusedPaneId).toBe(chatState.focusedPaneId);
  expect(after.workspaces[0]!.tabs[0]!.panes.map((item) => [item.id, item.agent])).toEqual([
    ["w1:p1", null],
  ]);
});

test("exit clears the old agent screen once the agent has left", async () => {
  const cleared: string[] = [];
  const { app } = createTestApp({
    state: chatState,
    panes: {
      clear: async ({ paneId }) => {
        cleared.push(paneId);
      },
    },
  });
  const response = await app.request("/api/panes/w1:p1/exit", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  expect(response.status).toBe(200);
  expect(cleared).toEqual(["w1:p1"]);
});

test("an exit that could not be confirmed is a 504", async () => {
  const { app } = createTestApp({
    state: chatState,
    panes: {
      exit: async () => {
        throw new HerdrError("agent_exit_unconfirmed", "still running");
      },
    },
  });
  const response = await app.request("/api/panes/w1:p1/exit", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  expect(response.status).toBe(504);
  expect(await response.json()).toEqual({ error: "agent_exit_unconfirmed" });
});

test("an accepted /quit still clears the old screen when reading the state to confirm fails", async () => {
  const store = createFakeStore(chatState);
  let readable = true;
  const cleared: string[] = [];
  const { app } = createTestApp({
    store: {
      ...store,
      refresh: async () => {
        if (!readable) throw new Error("socket closed");
        return store.refresh();
      },
    },
    panes: {
      exit: async () => {
        readable = false;
      },
      clear: async ({ paneId }) => {
        cleared.push(paneId);
      },
    },
  });
  const response = await app.request("/api/panes/w1:p1/exit", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  expect(response.status).toBe(502);
  expect(cleared).toEqual([]);

  removeAgent(store, "w1:p1");
  expect(cleared).toEqual(["w1:p1"]);
});

// 終了を頼んだ相手が消えて別のエージェントが起動したなら、あとでその画面を消さない。
test("an exit does not watch an agent that took over the pane while /quit was being answered", async () => {
  const withAgent = (agent: string | null): AppState => ({
    ...chatState,
    workspaces: chatState.workspaces.map((workspace) => ({
      ...workspace,
      tabs: workspace.tabs.map((tab) => ({
        ...tab,
        panes: tab.panes.map((item) => ({ ...item, agent, chat: agent !== null })),
      })),
    })),
  });
  const store = createFakeStore(withAgent("agy"));
  const cleared: string[] = [];
  const { app } = createTestApp({
    store,
    panes: {
      exit: async () => {
        store.push(withAgent("pi"), true);
      },
      clear: async ({ paneId }) => {
        cleared.push(paneId);
      },
    },
  });
  const response = await app.request("/api/panes/w1:p1/exit", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  expect(response.status).toBe(200);

  // 終了を頼んでいない pi が、あとで終了しても画面は消さない。
  store.push(withAgent(null), true);
  expect(cleared).toEqual([]);
});

test.each([state, twoChatPanesState])(
  "exit rejects a shell or an action that no longer matches the space",
  async (initial) => {
    const seen: string[] = [];
    const { app } = createTestApp({
      state: initial,
      panes: {
        exit: async () => {
          seen.push("exit");
        },
      },
    });
    const response = await app.request("/api/panes/w1:p1/exit", {
      method: "POST",
      headers: { "content-type": "application/json" },
    });
    expect(response.status).toBe(409);
    expect(seen).toEqual([]);
  },
);

test.each([
  ["agent_exit_unsafe", 409],
  ["pane_not_found", 404],
  ["agent_not_ready", 502],
  ["agent_blocked", 502],
] as const)("exit maps %s without falling back to close", async (code, status) => {
  const seen: string[] = [];
  const { app } = createTestApp({
    state: chatState,
    panes: {
      exit: async () => {
        throw new HerdrError(code, "cannot exit");
      },
      close: async () => {
        seen.push("close");
      },
    },
  });
  const response = await app.request("/api/panes/w1:p1/exit", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  expect(response.status).toBe(status);
  expect(seen).toEqual([]);
});

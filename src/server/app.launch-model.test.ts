import { expect, test } from "bun:test";
import type { AppState } from "./herdr/state";
import { createFakeStore, createTestApp, state, twoChatPanesState } from "./app.test-helpers";
import { createModelAllowlistStore } from "./model-allowlist";

const claudePanesState: AppState = {
  ...twoChatPanesState,
  workspaces: twoChatPanesState.workspaces.map((workspace) => ({
    ...workspace,
    tabs: workspace.tabs.map((tab) => ({
      ...tab,
      panes: tab.panes.map((pane) => ({ ...pane, agent: "claude" as const })),
    })),
  })),
};

function post(app: ReturnType<typeof createTestApp>["app"], path: string, body: unknown) {
  return app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function launchModelApp(options: { state?: AppState } = {}) {
  return createTestApp({
    state: options.state ?? claudePanesState,
    panes: { createTab: async () => ({ paneId: "w1:p2" }) },
    models: {
      list: async () => [],
      efforts: async () => ["low", "medium", "high"],
      startArgs: async (_agent, model, _directory, effort) => [
        "--model",
        model.id,
        ...(effort == null ? [] : ["--effort", effort]),
      ],
    },
  });
}

test.each(["create-tab", "agent"] as const)(
  "%s refuses a model taken off the list before touching Herdr",
  async (route) => {
    const created: unknown[] = [];
    const started: unknown[] = [];
    const { app } = createTestApp({
      modelAllowlist: createModelAllowlistStore({
        read: () => JSON.stringify({ pi: ["example/beam"] }),
        write: () => {},
      }),
      panes: {
        createTab: async (options) => {
          created.push(options);
          return { paneId: "w1:p2" };
        },
        startAgent: async (options) => {
          started.push(options);
        },
      },
      models: {
        list: async () => [],
        efforts: async () => [],
        startArgs: async () => [],
      },
    });

    const response = await post(app, `/api/panes/w1:p1/${route}`, {
      agent: "pi",
      model: { provider: "other", id: "beam" },
      effort: null,
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "model_not_allowed" });
    expect(created).toEqual([]);
    expect(started).toEqual([]);
  },
);

test("a model on the list still starts", async () => {
  const started: unknown[] = [];
  const { app } = createTestApp({
    modelAllowlist: createModelAllowlistStore({
      read: () => JSON.stringify({ pi: ["example/beam"] }),
      write: () => {},
    }),
    panes: {
      startAgent: async (options) => {
        started.push(options);
      },
    },
    models: {
      list: async () => [{ provider: "example", id: "beam" }],
      efforts: async () => [],
      startArgs: async (_agent, model) => ["--model", `${model.provider}/${model.id}`],
    },
  });

  const response = await post(app, "/api/panes/w1:p1/agent", {
    agent: "pi",
    model: { provider: "example", id: "beam" },
    effort: null,
  });

  expect(response.status).toBe(200);
  expect(started).toHaveLength(1);
});

test("the two-step create checks the planned model before making a tab", async () => {
  const created: unknown[] = [];
  const started: unknown[] = [];
  const { app } = createTestApp({
    modelAllowlist: createModelAllowlistStore({
      read: () => JSON.stringify({ pi: ["example/beam"] }),
      write: () => {},
    }),
    panes: {
      createTab: async (options) => {
        created.push(options);
        return { paneId: "w1:p2" };
      },
      startAgent: async (options) => {
        started.push(options);
      },
      rename: async () => {},
    },
    models: {
      list: async () => [],
      efforts: async () => [],
      startArgs: async () => [],
    },
  });

  const response = await post(app, "/api/panes/w1:p1/create-tab", {
    name: "新しいペイン",
    agent: "pi",
    model: { provider: "other", id: "beam" },
    effort: null,
    deferStart: true,
  });

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "model_not_allowed" });
  expect(created).toEqual([]);
  expect(started).toEqual([]);
});

test("a deferred create makes the named tab without starting the agent", async () => {
  const created: unknown[] = [];
  const started: unknown[] = [];
  const renamed: unknown[] = [];
  const { app } = createTestApp({
    modelAllowlist: createModelAllowlistStore({
      read: () => JSON.stringify({ pi: ["example/beam"] }),
      write: () => {},
    }),
    panes: {
      createTab: async (options) => {
        created.push(options);
        return { paneId: "w1:p2" };
      },
      startAgent: async (options) => {
        started.push(options);
      },
      rename: async (options) => {
        renamed.push(options);
      },
    },
    models: {
      list: async () => [{ provider: "example", id: "beam" }],
      efforts: async () => [],
      startArgs: async () => [],
    },
  });

  const response = await post(app, "/api/panes/w1:p1/create-tab", {
    name: "新しいペイン",
    agent: "pi",
    model: { provider: "example", id: "beam" },
    effort: null,
    deferStart: true,
  });

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ paneId: "w1:p2" });
  expect(created).toEqual([{ workspaceId: "w1" }]);
  expect(started).toEqual([]);
  expect(renamed).toEqual([{ paneId: "w1:p2", label: "新しいペイン" }]);
});

const AGY_MCP_ARGS = [
  "--add-dir",
  "/state/agy-mcp/31000",
  "--settings",
  '{"permissions":{"allow":["mcp(hwc_hwc/*)"]}}',
];

test.each([
  ["create-tab", "enabled"],
  ["agent", "enabled"],
  ["create-tab", "disabled"],
  ["agent", "unwritable"],
] as const)("agy %s keeps the selected model with MCP %s", async (route, mcp) => {
  const starts: Array<string[] | undefined> = [];
  const { app } = createTestApp({
    models: {
      list: async () => [],
      efforts: async () => [],
      startArgs: async (_agent, model, _directory, effort) => ["--model", `${model.id}-${effort}`],
    },
    agyMcp: async () => {
      if (mcp === "unwritable") throw new Error("MCP config is not writable");
      return mcp === "enabled" ? AGY_MCP_ARGS : null;
    },
    panes: { startAgent: async ({ args }) => void starts.push(args) },
  });
  const response = await post(app, `/api/panes/w1:p1/${route}`, {
    agent: "agy",
    model: { provider: "agy", id: "beam-small" },
    effort: "low",
  });

  expect(response.status).toBe(200);
  expect(starts).toEqual([
    [...(mcp === "enabled" ? AGY_MCP_ARGS : []), "--model", "beam-small-low"],
  ]);
});

test("a model chosen at launch is readable after the chat is not available", async () => {
  const { app } = launchModelApp();
  expect(
    (
      await post(app, "/api/panes/w1:p1/create-tab", {
        agent: "claude",
        model: { provider: "claude", id: "sonnet" },
        effort: "medium",
      })
    ).status,
  ).toBe(200);

  const response = await app.request("/api/panes/w1:p2/launch-model");
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    model: "sonnet",
    effort: "medium",
    autoReview: false,
  });
});

test("a launch without a model keeps no launch model", async () => {
  const { app } = launchModelApp();
  expect((await post(app, "/api/panes/w1:p1/create-tab", { agent: "claude" })).status).toBe(200);

  expect(await (await app.request("/api/panes/w1:p2/launch-model")).json()).toEqual({
    model: null,
    effort: null,
    autoReview: false,
  });
});

test("a shell pane has no launch model", async () => {
  const { app } = launchModelApp({ state });
  expect(await (await app.request("/api/panes/w1:p1/launch-model")).json()).toEqual({
    model: null,
    effort: null,
    autoReview: false,
  });
});

test("closing the pane drops the remembered launch model", async () => {
  const { app } = launchModelApp();
  expect(
    (
      await post(app, "/api/panes/w1:p1/create-tab", {
        agent: "claude",
        model: { provider: "claude", id: "sonnet" },
        effort: "medium",
      })
    ).status,
  ).toBe(200);

  expect((await post(app, "/api/panes/w1:p2/close", {})).status).toBe(200);
  expect(await (await app.request("/api/panes/w1:p2/launch-model")).json()).toEqual({
    model: null,
    effort: null,
    autoReview: false,
  });
});

// 終了を確かめられなかった要求でも、エージェントが消えたら預かりは捨てる。同じ種類を
// TUI から起動し直すと、種類の照合では前のモデルと区別できない。
test("the launch model does not outlive an agent that exited after an unconfirmed /quit", async () => {
  const store = createFakeStore(claudePanesState);
  let readable = true;
  const { app } = createTestApp({
    store: {
      ...store,
      refresh: async () => {
        if (!readable) throw new Error("socket closed");
        return store.refresh();
      },
    },
    panes: {
      createTab: async () => ({ paneId: "w1:p2" }),
      exit: async () => {
        readable = false;
      },
    },
    models: {
      list: async () => [],
      efforts: async () => ["low", "medium", "high"],
      startArgs: async (_agent, model) => ["--model", model.id],
    },
  });
  expect(
    (
      await post(app, "/api/panes/w1:p1/create-tab", {
        agent: "claude",
        model: { provider: "claude", id: "sonnet" },
        effort: "medium",
      })
    ).status,
  ).toBe(200);

  // p1 が閉じて、p2 がスペースの最後のペインになった。
  const onlyP2 = (agent: string | null): AppState => ({
    ...claudePanesState,
    workspaces: claudePanesState.workspaces.map((workspace) => ({
      ...workspace,
      tabs: workspace.tabs.map((tab) => ({
        ...tab,
        panes: tab.panes
          .filter((pane) => pane.id === "w1:p2")
          .map((pane) => ({ ...pane, agent, chat: agent !== null })),
      })),
    })),
  });
  store.push(onlyP2("claude"), true);

  expect((await post(app, "/api/panes/w1:p2/exit", {})).status).toBe(502);
  expect(await (await app.request("/api/panes/w1:p2/launch-model")).json()).toEqual({
    model: "sonnet",
    effort: "medium",
    autoReview: false,
  });

  store.push(onlyP2(null), true);
  store.push(onlyP2("claude"), true);
  expect(await (await app.request("/api/panes/w1:p2/launch-model")).json()).toEqual({
    model: null,
    effort: null,
    autoReview: false,
  });
});

test("another agent in the same pane does not inherit the launch model", async () => {
  const { app, store } = launchModelApp();
  expect(
    (
      await post(app, "/api/panes/w1:p1/create-tab", {
        agent: "claude",
        model: { provider: "claude", id: "sonnet" },
        effort: "medium",
      })
    ).status,
  ).toBe(200);

  // hwc の外で前のエージェントを終了し、同じペインで agy を起動した状態。
  store.push(
    {
      ...claudePanesState,
      workspaces: claudePanesState.workspaces.map((workspace) => ({
        ...workspace,
        tabs: workspace.tabs.map((tab) => ({
          ...tab,
          panes: tab.panes.map((pane) =>
            pane.id === "w1:p2" ? { ...pane, agent: "agy", chat: false } : pane,
          ),
        })),
      })),
    },
    true,
  );

  expect(await (await app.request("/api/panes/w1:p2/launch-model")).json()).toEqual({
    model: null,
    effort: null,
    autoReview: false,
  });
});

test("the launch model endpoint rejects a missing pane and a missing state", async () => {
  const { app } = launchModelApp();
  expect((await app.request("/api/panes/w1:p9/launch-model")).status).toBe(404);

  const { app: unavailable } = createTestApp({
    store: createFakeStore(null, new Error("socket closed")),
  });
  const response = await unavailable.request("/api/panes/w1:p1/launch-model");
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "herdr_unavailable" });
});

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentModelsClient } from "./agent-models";
import { createFakeStore, createTestApp, emptyChat, pane, state } from "./app.test-helpers";
import { recordEndpointSession } from "./chat/claude-endpoint";
import type { ChatSnapshot } from "./chat/contract";
import type { ClaudeSettingsProvider } from "./create-pane";
import type { EndpointLaunch } from "./endpoint-launch";
import { createEndpointsStore, type EndpointsStore } from "./endpoints";
import type { AppState } from "./herdr/state";
import { createModelAllowlistStore } from "./model-allowlist";
import type { StateFile } from "./state-file";

function memoryFile(): StateFile {
  let current: string | null = null;
  return {
    read: () => current,
    write: (raw) => {
      current = raw;
    },
  };
}

function registered(): { endpoints: EndpointsStore; id: string } {
  const endpoints = createEndpointsStore({ data: memoryFile(), secret: memoryFile() });
  endpoints.create({
    name: "テスト接続先",
    url: "https://api.example.com",
    key: "sk-example-plaintext-0001",
    models: [{ id: "deepseek-v4.1-flash", efforts: ["low", "high"] }],
  });
  return { endpoints, id: endpoints.list()[0]!.id };
}

function launchApp(options: { settings?: ClaudeSettingsProvider } = {}) {
  const { endpoints, id } = registered();
  const created: unknown[] = [];
  const started: { args?: string[] }[] = [];
  const settings: (EndpointLaunch | null | undefined)[] = [];
  const { app } = createTestApp({
    endpoints,
    claudeSettings:
      options.settings ??
      (async (endpoint) => {
        settings.push(endpoint);
        return { settings: "/state/endpoint.json", pluginDir: null, mcpConfig: null };
      }),
    // 許可リストは CLI の候補に対するもので、接続先のモデルは含まない。
    modelAllowlist: createModelAllowlistStore({
      read: () => JSON.stringify({ claude: ["claude/opus"] }),
      write: () => {},
    }),
    panes: {
      createTab: async (request) => {
        created.push(request);
        return { paneId: "w1:p2" };
      },
      startAgent: async (request) => {
        started.push(request);
      },
    },
  });
  return { app, id, created, started, settings };
}

function post(app: ReturnType<typeof createTestApp>["app"], path: string, body: unknown) {
  return app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const selection = (endpoint: string, effort: string | null = "high") => ({
  agent: "claude",
  model: { provider: "claude", id: "deepseek-v4.1-flash" },
  effort,
  endpoint,
});

test("an endpoint launch starts Claude with the endpoint's settings and model", async () => {
  const { app, id, started, settings } = launchApp();

  const response = await post(app, "/api/panes/w1:p1/agent", selection(id));

  expect(response.status).toBe(200);
  expect(settings).toEqual([
    {
      endpointId: id,
      url: "https://api.example.com",
      model: "deepseek-v4.1-flash",
      effort: "high",
    },
  ]);
  expect(started.map((request) => request.args)).toEqual([
    ["--settings", "/state/endpoint.json", "--model", "deepseek-v4.1-flash"],
  ]);
});

test("an endpoint launch fails when its settings cannot be prepared", async () => {
  const { app, id, started } = launchApp({
    settings: async () => {
      throw new Error("read-only state directory");
    },
  });

  const response = await post(app, "/api/panes/w1:p1/agent", selection(id));

  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "agent_start_failed" });
  expect(started).toEqual([]);
});

test.each(["create-tab", "agent"] as const)(
  "%s refuses an unusable endpoint selection before touching Herdr",
  async (route) => {
    const { app, id, created, started } = launchApp();

    const missing = await post(app, `/api/panes/w1:p1/${route}`, selection("0000"));
    const effort = await post(app, `/api/panes/w1:p1/${route}`, selection(id, "max"));

    expect(missing.status).toBe(409);
    expect(await missing.json()).toEqual({ error: "endpoint_not_found" });
    expect(effort.status).toBe(409);
    expect(await effort.json()).toEqual({ error: "endpoint_model_unavailable" });
    expect(created).toEqual([]);
    expect(started).toEqual([]);
  },
);

test.each([
  { agent: "pi", model: { provider: "claude", id: "a" }, effort: null, endpoint: "abc" },
  { agent: "claude", model: null, effort: null, endpoint: "abc" },
  { agent: "claude", model: { provider: "claude", id: "a" }, effort: null, endpoint: "../x" },
])("%p is not a launch request", async (body) => {
  const { app, started } = launchApp();

  const response = await post(app, "/api/panes/w1:p1/agent", body);

  expect(response.status).toBe(400);
  expect(started).toEqual([]);
});

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "hwc-endpoint-route-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function sessionApp() {
  const target = { ...pane, agent: "claude" as const, agentStatus: "idle" as const, chat: true };
  const single: AppState = {
    ...state,
    workspaces: [
      {
        ...state.workspaces[0]!,
        tabs: [{ ...state.workspaces[0]!.tabs[0]!, panes: [target] }],
      },
    ],
  };
  const store = createFakeStore(single);
  store.setChatSource(target.id, { agent: "claude", sessionId: "session-1" } as never);
  const sent: string[] = [];
  const snapshot = async (): Promise<ChatSnapshot> => emptyChat;
  const { app } = createTestApp({
    store,
    models: createAgentModelsClient(),
    claude: { snapshot, localCommandOutputs: async () => [] },
    claudeSwitchRoot: join(root, "switch"),
    claudeEndpointRoot: join(root, "endpoints"),
    panes: {
      send: async ({ text }) => {
        sent.push(text);
      },
    },
  });
  return { app, paneId: target.id, sent };
}

test("an endpoint pane is marked in its chat and refuses model switching", async () => {
  const { app, paneId, sent } = sessionApp();
  const before = await app.request(`/api/panes/${paneId}/chat`);
  await recordEndpointSession(join(root, "endpoints"), {
    hook_event_name: "SessionStart",
    session_id: "session-1",
  });

  const after = await app.request(`/api/panes/${paneId}/chat`, {
    headers: { "if-none-match": before.headers.get("etag") ?? "" },
  });
  const switched = await post(app, `/api/panes/${paneId}/switch-model`, {
    model: { provider: "claude", id: "opus" },
    effort: "high",
  });

  expect(await before.json()).not.toHaveProperty("endpointSession");
  expect(after.status).toBe(200);
  expect(await after.json()).toHaveProperty("endpointSession", true);
  expect(switched.status).toBe(409);
  expect(sent).toEqual([]);
});

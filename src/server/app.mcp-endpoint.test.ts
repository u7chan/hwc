import { expect, test } from "bun:test";
import { CLAUDE_TRUST_SCREEN } from "../../e2e/fixtures/folder-trust";
import { createTestApp, pane, state } from "./app.test-helpers";
import type { AppState, PaneState } from "./herdr/state";
import { createMcpSettingsStore } from "./mcp-settings";

function enabledSettings() {
  const settings = createMcpSettingsStore({ read: () => null, write: () => {} });
  settings.set("hwc", true);
  return settings;
}

function post(body: unknown, headers: Record<string, string> = {}): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  };
}

const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18" },
};

test("POST /mcp answers initialize and tools/list while the switch is on", async () => {
  const { app } = createTestApp({ mcpSettings: enabledSettings() });

  const initialize = await app.request("/mcp", post(INITIALIZE));
  expect(initialize.status).toBe(200);
  expect(initialize.headers.get("content-type")).toContain("application/json");
  expect(await initialize.json()).toMatchObject({
    id: 1,
    result: { protocolVersion: "2025-06-18", serverInfo: { name: "hwc" } },
  });

  const list = await app.request("/mcp", post({ jsonrpc: "2.0", id: 2, method: "tools/list" }));
  expect(await list.json()).toMatchObject({
    id: 2,
    result: {
      tools: [
        { name: "delegate" },
        { name: "delegate_reply" },
        { name: "launch_agent" },
        { name: "list_roles" },
      ],
    },
  });
});

test("POST /mcp accepts a notification with no body in the answer", async () => {
  const { app } = createTestApp({ mcpSettings: enabledSettings() });

  const response = await app.request(
    "/mcp",
    post({ jsonrpc: "2.0", method: "notifications/initialized" }),
  );

  expect(response.status).toBe(202);
  expect(await response.text()).toBe("");
});

test("POST /mcp refuses every call while the switch is off, whatever it carries", async () => {
  const { app } = createTestApp();

  const response = await app.request("/mcp", post(INITIALIZE));

  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: "mcp_disabled" });
});

test("turning the switch off stops the next call, without a restart", async () => {
  const mcpSettings = enabledSettings();
  const { app } = createTestApp({ mcpSettings });
  expect((await app.request("/mcp", post(INITIALIZE))).status).toBe(200);

  mcpSettings.set("hwc", false);

  expect((await app.request("/mcp", post(INITIALIZE))).status).toBe(403);
});

test("POST /mcp refuses a request that carries an Origin header, even with the switch on", async () => {
  const { app } = createTestApp({ mcpSettings: enabledSettings() });

  // ブラウザの要求。DNS rebinding でも Origin は消せない。
  const response = await app.request("/mcp", post(INITIALIZE, { origin: "http://example.com" }));

  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: "forbidden_origin" });
});

test("POST /mcp answers a body that is not JSON with a parse error", async () => {
  const { app } = createTestApp({ mcpSettings: enabledSettings() });

  const response = await app.request("/mcp", post("{not json"));

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({
    jsonrpc: "2.0",
    id: null,
    error: { code: -32700, message: "parse error" },
  });
});

test("POST /mcp refuses a batch, which the protocol no longer has", async () => {
  const { app } = createTestApp({ mcpSettings: enabledSettings() });

  const response = await app.request("/mcp", post([INITIALIZE]));

  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: { code: -32600 } });
});

test.each(["GET", "DELETE", "PUT"])(
  "%s /mcp is not allowed, because the server never pushes",
  async (method) => {
    const { app } = createTestApp({ mcpSettings: enabledSettings() });

    const response = await app.request("/mcp", { method });

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  },
);

const CALL_DELEGATE = {
  jsonrpc: "2.0",
  id: 3,
  method: "tools/call",
  params: { name: "delegate", arguments: { target: "w1:p2", prompt: "テストを直して" } },
};

function twoPanes(settings = enabledSettings()) {
  const sent: Array<{ paneId: string; text: string }> = [];
  const workspace = state.workspaces[0]!;
  const tab = workspace.tabs[0]!;
  const panes = [
    { ...pane, id: "w1:p1", agent: "claude" },
    { ...pane, id: "w1:p2", agent: "pi", chat: true },
  ];
  const app = createTestApp({
    mcpSettings: settings,
    state: { ...state, workspaces: [{ ...workspace, tabs: [{ ...tab, panes }] }] },
    panes: { promptNow: async (input) => void sent.push(input) },
  }).app;
  return { app, sent };
}

test("tools/call delegate sends to the pane the X-Hwc-Pane header names, with no PIN", async () => {
  const { app, sent } = twoPanes();

  const response = await app.request("/mcp", post(CALL_DELEGATE, { "x-hwc-pane": "w1:p1" }));

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    result: { content: [{ type: "text" }] },
  });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ paneId: "w1:p2" });
  expect(sent[0]!.text.startsWith("[hwc:delegate from=w1:p1] ")).toBe(true);
});

test("tools/call delegate_reply sends the result to the pane that delegated, with no PIN", async () => {
  const { app, sent } = twoPanes();
  const call = {
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: {
      name: "delegate_reply",
      arguments: { target: "w1:p1", status: "completed", body: "直しました" },
    },
  };

  const response = await app.request("/mcp", post(call, { "x-hwc-pane": "w1:p2" }));

  expect(response.status).toBe(200);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ paneId: "w1:p1" });
  expect(sent[0]!.text.startsWith("[hwc:delegate_reply from=w1:p2 status=completed] ")).toBe(true);
});

// launch_agent の直後の Claude は、フォルダの信頼確認で止まっていても、Herdr には idle と見える。
function claudeOnTrustDialog() {
  const sent: Array<{ paneId: string; text: string }> = [];
  const workspace = state.workspaces[0]!;
  const tab = workspace.tabs[0]!;
  const panes = [
    { ...pane, id: "w1:p1", agent: "claude" },
    { ...pane, id: "w1:p2", agent: "claude", chat: false },
  ];
  const app = createTestApp({
    mcpSettings: enabledSettings(),
    state: { ...state, workspaces: [{ ...workspace, tabs: [{ ...tab, panes }] }] },
    panes: {
      promptNow: async (input) => void sent.push(input),
      read: async ({ paneId, source }) => ({
        paneId,
        text: source === "detection" ? CLAUDE_TRUST_SCREEN : "terminal output",
        truncated: false,
        revision: 0,
      }),
    },
  }).app;
  return { app, sent };
}

test.each([
  ["delegate", "w1:p1", { target: "w1:p2", prompt: "自己紹介して" }],
  ["delegate_reply", "w1:p1", { target: "w1:p2", status: "completed", body: "済みました" }],
])(
  "tools/call %s does not send to a Claude that shows the folder trust dialog, though Herdr says it is idle",
  async (name, caller, args) => {
    const { app, sent } = claudeOnTrustDialog();
    const call = { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name, arguments: args } };

    const response = await app.request("/mcp", post(call, { "x-hwc-pane": caller }));
    const body = (await response.json()) as {
      result: { isError: boolean; content: [{ text: string }] };
    };

    expect(body.result.isError).toBe(true);
    expect(JSON.parse(body.result.content[0].text)).toMatchObject({
      sent: false,
      code: "target_blocked",
    });
    expect(sent).toEqual([]);
  },
);

function launchState(agent: PaneState["agent"], workspaceId = "w7"): AppState {
  const workspace = state.workspaces[0]!;
  const tab = workspace.tabs[0]!;
  return {
    ...state,
    workspaces: [
      {
        ...workspace,
        id: workspaceId,
        tabs: [{ ...tab, panes: [{ ...pane, id: "w1:p1", agent }] }],
      },
    ],
  };
}

test.each(["claude", "pi"] as const)(
  "tools/call launch_agent makes a tab in the caller's workspace and starts %s there, with no PIN",
  async (agent) => {
    const created: string[] = [];
    const started: Array<{ paneId: string; kind: string }> = [];
    const { app } = createTestApp({
      mcpSettings: enabledSettings(),
      state: launchState(agent),
      panes: {
        createTab: async ({ workspaceId }) => {
          created.push(workspaceId);
          return { paneId: "w7:p9" };
        },
        startAgent: async ({ paneId, kind }) => void started.push({ paneId, kind }),
      },
    });
    const call = {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "launch_agent", arguments: {} },
    };

    const response = await app.request("/mcp", post(call, { "x-hwc-pane": "w1:p1" }));
    const body = (await response.json()) as { result: { content: [{ text: string }] } };

    expect(response.status).toBe(200);
    expect(JSON.parse(body.result.content[0].text)).toMatchObject({
      launched: true,
      target: "w7:p9",
      agent,
      role: null,
    });
    expect(created).toEqual(["w7"]);
    expect(started).toEqual([{ paneId: "w7:p9", kind: agent }]);
  },
);

test("tools/call launch_agent refuses callers without a supported agent and creates nothing", async () => {
  const created: string[] = [];
  const { app } = createTestApp({
    mcpSettings: enabledSettings(),
    state: launchState("codex"),
    panes: {
      createTab: async ({ workspaceId }) => {
        created.push(workspaceId);
        return { paneId: "w7:p9" };
      },
    },
  });
  const call = {
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: { name: "launch_agent", arguments: {} },
  };

  const response = await app.request("/mcp", post(call, { "x-hwc-pane": "w1:p1" }));
  const body = (await response.json()) as {
    result: { isError: boolean; content: [{ text: string }] };
  };

  expect(body.result.isError).toBe(true);
  expect(JSON.parse(body.result.content[0].text)).toMatchObject({ code: "unsupported_agent" });
  expect(created).toEqual([]);
});

test("tools/call launch_agent without the header creates nothing and says the caller is unknown", async () => {
  const created: string[] = [];
  const { app } = createTestApp({
    mcpSettings: enabledSettings(),
    panes: {
      createTab: async ({ workspaceId }) => {
        created.push(workspaceId);
        return { paneId: "w1:p9" };
      },
    },
  });
  const call = {
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: { name: "launch_agent" },
  };

  const response = await app.request("/mcp", post(call));
  const body = (await response.json()) as {
    result: { isError: boolean; content: [{ text: string }] };
  };

  expect(body.result.isError).toBe(true);
  expect(JSON.parse(body.result.content[0].text)).toMatchObject({ code: "caller_unknown" });
  expect(created).toEqual([]);
});

test("tools/call launch_agent is refused while the switch is off, even from a known pane", async () => {
  const created: string[] = [];
  const { app } = createTestApp({
    mcpSettings: createMcpSettingsStore({ read: () => null, write: () => {} }),
    panes: {
      createTab: async ({ workspaceId }) => {
        created.push(workspaceId);
        return { paneId: "w1:p9" };
      },
    },
  });
  const call = { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "launch_agent" } };

  const response = await app.request("/mcp", post(call, { "x-hwc-pane": "w1:p1" }));

  expect(response.status).toBe(403);
  expect(created).toEqual([]);
});

test("tools/call delegate without the header does not send and says the caller is unknown", async () => {
  const { app, sent } = twoPanes();

  const response = await app.request("/mcp", post(CALL_DELEGATE));
  const body = (await response.json()) as {
    result: { isError: boolean; content: [{ text: string }] };
  };

  expect(body.result.isError).toBe(true);
  expect(JSON.parse(body.result.content[0].text)).toMatchObject({ code: "caller_unknown" });
  expect(sent).toEqual([]);
});

test("tools/call delegate is refused while the switch is off, even from a known pane", async () => {
  const { app, sent } = twoPanes(createMcpSettingsStore({ read: () => null, write: () => {} }));

  const response = await app.request("/mcp", post(CALL_DELEGATE, { "x-hwc-pane": "w1:p1" }));

  expect(response.status).toBe(403);
  expect(sent).toEqual([]);
});

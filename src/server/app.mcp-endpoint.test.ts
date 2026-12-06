import { expect, test } from "bun:test";
import { createTestApp } from "./app.test-helpers";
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
  expect(await list.json()).toEqual({ jsonrpc: "2.0", id: 2, result: { tools: [] } });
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

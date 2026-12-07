import { expect, test } from "bun:test";
import { DEFAULT_MCP_SETTINGS } from "../shared/mcp";
import { createTestApp } from "./app.test-helpers";
import { MCP_TOOLS } from "./mcp-protocol";
import { createMcpSettingsStore } from "./mcp-settings";

function createFakeSettings(fail: () => boolean = () => false) {
  return createMcpSettingsStore({
    read: () => null,
    write: () => {
      if (fail()) throw new Error("disk full");
    },
  });
}

function putJson(body: unknown): RequestInit {
  return {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

test("PUT /api/mcp saves the setting and shares it with every client", async () => {
  const mcpSettings = createFakeSettings();
  const { app, store } = createTestApp({ mcpSettings });

  const response = await app.request("/api/mcp", putJson({ server: "hwc", enabled: true }));

  expect(response.status).toBe(200);
  // 応答は状態ではない。新しい設定は SSE の状態で届く。
  expect(await response.json()).toEqual({ ok: true });
  expect(mcpSettings.get()).toEqual({ hwc: true });
  // Herdr の状態ではないので読み直さず、手元の状態を配り直す。
  expect(store.republishCount()).toBe(1);
  expect(store.refreshCount()).toBe(0);
});

test("PUT /api/mcp turns a server back off", async () => {
  const mcpSettings = createFakeSettings();
  mcpSettings.set("hwc", true);
  const { app } = createTestApp({ mcpSettings });

  await app.request("/api/mcp", putJson({ server: "hwc", enabled: false }));

  expect(mcpSettings.get()).toEqual({ hwc: false });
});

test.each([
  { server: "docs", enabled: true },
  { server: "hwc" },
  { server: "hwc", enabled: "true" },
  { enabled: true },
  null,
])("PUT /api/mcp refuses %j and changes nothing", async (body) => {
  const mcpSettings = createFakeSettings();
  const { app, store } = createTestApp({ mcpSettings });

  const response = await app.request("/api/mcp", putJson(body));

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_request" });
  expect(mcpSettings.get()).toEqual(DEFAULT_MCP_SETTINGS);
  expect(store.republishCount()).toBe(0);
});

test("PUT /api/mcp reports a failed write, keeps the saved setting and shares nothing", async () => {
  let fail = false;
  const mcpSettings = createFakeSettings(() => fail);
  const { app, store } = createTestApp({ mcpSettings });
  await app.request("/api/mcp", putJson({ server: "hwc", enabled: true }));
  expect(store.republishCount()).toBe(1);

  fail = true;
  const response = await app.request("/api/mcp", putJson({ server: "hwc", enabled: false }));

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "settings_unavailable" });
  expect(mcpSettings.get()).toEqual({ hwc: true });
  expect(store.republishCount()).toBe(1);
});

test("GET /api/mcp/tools lists the tools that tools/list offers, for each MCP", async () => {
  const { app } = createTestApp();

  const response = await app.request("/api/mcp/tools");

  expect(response.status).toBe(200);
  const body = (await response.json()) as Record<
    string,
    Array<{ name: string; description: string }>
  >;
  expect(Object.keys(body)).toEqual(["hwc"]);
  // 画面用に写さず、入口が返す定義から作る。
  expect(body.hwc).toEqual(MCP_TOOLS.map(({ name, description }) => ({ name, description })));
  expect(body.hwc!.map((tool) => tool.name)).toEqual([
    "delegate",
    "delegate_reply",
    "launch_agent",
    "list_roles",
  ]);
});

test("GET /api/mcp/tools answers whether the MCP is on or off", async () => {
  const mcpSettings = createFakeSettings();
  const { app } = createTestApp({ mcpSettings });

  const off = await app.request("/api/mcp/tools");
  mcpSettings.set("hwc", true);
  const on = await app.request("/api/mcp/tools");

  expect(await off.json()).toEqual(await on.json());
});

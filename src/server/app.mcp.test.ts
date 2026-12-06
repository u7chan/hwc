import { expect, test } from "bun:test";
import { createTestApp } from "./app.test-helpers";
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

test("GET /api/mcp returns every server as off before anything is saved", async () => {
  const { app } = createTestApp({ mcpSettings: createFakeSettings() });

  const response = await app.request("/api/mcp");

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ hwc: false });
});

test("PUT /api/mcp turns a server on and returns the whole setting", async () => {
  const mcpSettings = createFakeSettings();
  const { app, store } = createTestApp({ mcpSettings });

  const response = await app.request("/api/mcp", putJson({ server: "hwc", enabled: true }));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ hwc: true });
  expect(mcpSettings.get()).toEqual({ hwc: true });
  // Herdr の状態ではなく、状態の配信にも載せない。
  expect(store.republishCount()).toBe(0);
  expect(store.refreshCount()).toBe(0);

  const off = await app.request("/api/mcp", putJson({ server: "hwc", enabled: false }));
  expect(await off.json()).toEqual({ hwc: false });
});

test.each([
  { server: "docs", enabled: true },
  { server: "hwc" },
  { server: "hwc", enabled: "true" },
  { enabled: true },
  null,
])("PUT /api/mcp refuses %j and changes nothing", async (body) => {
  const mcpSettings = createFakeSettings();
  const { app } = createTestApp({ mcpSettings });

  const response = await app.request("/api/mcp", putJson(body));

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_request" });
  expect(mcpSettings.get()).toEqual({ hwc: false });
});

test("PUT /api/mcp reports a failed write and keeps the saved setting", async () => {
  let fail = false;
  const mcpSettings = createFakeSettings(() => fail);
  const { app } = createTestApp({ mcpSettings });
  await app.request("/api/mcp", putJson({ server: "hwc", enabled: true }));

  fail = true;
  const response = await app.request("/api/mcp", putJson({ server: "hwc", enabled: false }));

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "settings_unavailable" });
  expect(mcpSettings.get()).toEqual({ hwc: true });
});

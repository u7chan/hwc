import { expect, test } from "bun:test";
import { DEFAULT_USAGE_PROVIDERS } from "../shared/usage-providers";
import { createTestApp } from "./app.test-helpers";
import { createUsageProvidersStore } from "./usage-providers";

function createFakeProviders(fail: () => boolean = () => false) {
  return createUsageProvidersStore({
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

test("PUT /api/usage-providers saves the setting and shares it with every client", async () => {
  const usageProviders = createFakeProviders();
  const { app, store } = createTestApp({ usageProviders });

  const response = await app.request(
    "/api/usage-providers",
    putJson({ agent: "codex", enabled: false }),
  );

  expect(response.status).toBe(200);
  // 応答は状態ではない。新しい設定は SSE の状態で届く。
  expect(await response.json()).toEqual({ ok: true });
  expect(usageProviders.get()).toEqual({ ...DEFAULT_USAGE_PROVIDERS, codex: false });
  // Herdr の状態ではないので読み直さず、手元の状態を配り直す。
  expect(store.republishCount()).toBe(1);
  expect(store.refreshCount()).toBe(0);
});

test("PUT /api/usage-providers turns a provider back on and leaves the others as they were", async () => {
  const usageProviders = createFakeProviders();
  usageProviders.set("codex", false);
  usageProviders.set("agy", false);
  const { app } = createTestApp({ usageProviders });

  await app.request("/api/usage-providers", putJson({ agent: "codex", enabled: true }));

  expect(usageProviders.get()).toEqual({ ...DEFAULT_USAGE_PROVIDERS, agy: false });
});

test.each([
  { agent: "pi", enabled: false },
  { agent: "shell", enabled: false },
  { agent: "claude" },
  { agent: "claude", enabled: "false" },
  { enabled: false },
  null,
])("PUT /api/usage-providers refuses %j and changes nothing", async (body) => {
  const usageProviders = createFakeProviders();
  usageProviders.set("claude", false);
  const { app, store } = createTestApp({ usageProviders });

  const response = await app.request("/api/usage-providers", putJson(body));

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_request" });
  expect(usageProviders.get()).toEqual({ ...DEFAULT_USAGE_PROVIDERS, claude: false });
  expect(store.republishCount()).toBe(0);
});

test("PUT /api/usage-providers reports a failed write and keeps the saved setting", async () => {
  let fail = false;
  const usageProviders = createFakeProviders(() => fail);
  fail = true;
  const { app, store } = createTestApp({ usageProviders });

  const response = await app.request(
    "/api/usage-providers",
    putJson({ agent: "claude", enabled: false }),
  );

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "settings_unavailable" });
  expect(usageProviders.get()).toEqual(DEFAULT_USAGE_PROVIDERS);
  expect(store.republishCount()).toBe(0);
});

test("PUT /api/usage-providers requires a JSON body", async () => {
  const { app } = createTestApp({ usageProviders: createFakeProviders() });
  const response = await app.request("/api/usage-providers", {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: JSON.stringify({ agent: "claude", enabled: false }),
  });
  expect(response.status).toBe(415);
});

test("the Usage setting is not served on its own: the state is the only way to read it", async () => {
  const { app } = createTestApp({ usageProviders: createFakeProviders() });
  const response = await app.request("/api/usage-providers");
  expect(response.status).toBe(404);
});

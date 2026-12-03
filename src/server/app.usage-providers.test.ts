import { expect, test } from "bun:test";
import { createTestApp } from "./app.test-helpers";
import { createUsageProvidersStore } from "./usage-providers";

const allOn = { claude: true, codex: true, opencode: true, agy: true };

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

test("GET /api/usage-providers shows every provider before anything is saved, without caching", async () => {
  const { app } = createTestApp({ usageProviders: createFakeProviders() });

  const response = await app.request("/api/usage-providers");

  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ providers: allOn });
});

test("PUT /api/usage-providers turns one provider off and returns the whole snapshot", async () => {
  const usageProviders = createFakeProviders();
  const { app } = createTestApp({ usageProviders });

  const response = await app.request(
    "/api/usage-providers",
    putJson({ agent: "codex", enabled: false }),
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ providers: { ...allOn, codex: false } });
  expect(usageProviders.get()).toEqual({ ...allOn, codex: false });
});

test("PUT /api/usage-providers turns a provider back on", async () => {
  const usageProviders = createFakeProviders();
  usageProviders.set("codex", false);
  usageProviders.set("agy", false);
  const { app } = createTestApp({ usageProviders });

  const response = await app.request(
    "/api/usage-providers",
    putJson({ agent: "codex", enabled: true }),
  );

  expect(await response.json()).toEqual({ providers: { ...allOn, agy: false } });
});

test.each([
  { agent: "pi", enabled: false },
  { agent: "shell", enabled: false },
  { agent: "claude" },
  { agent: "claude", enabled: "false" },
  { enabled: false },
  null,
])("PUT /api/usage-providers refuses %j and keeps the saved settings", async (body) => {
  const usageProviders = createFakeProviders();
  usageProviders.set("claude", false);
  const { app } = createTestApp({ usageProviders });

  const response = await app.request("/api/usage-providers", putJson(body));

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_request" });
  expect(usageProviders.get()).toEqual({ ...allOn, claude: false });
});

test("PUT /api/usage-providers reports a failed write and keeps the saved settings", async () => {
  let fail = false;
  const usageProviders = createFakeProviders(() => fail);
  fail = true;
  const { app } = createTestApp({ usageProviders });

  const response = await app.request(
    "/api/usage-providers",
    putJson({ agent: "claude", enabled: false }),
  );

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "settings_unavailable" });
  expect(usageProviders.get()).toEqual(allOn);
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

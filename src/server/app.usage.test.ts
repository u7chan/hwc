import { expect, test } from "bun:test";
import type { UsageRefreshMode } from "../shared/usage";
import { createTestApp } from "./app.test-helpers";
import type { UsageService } from "./usage/service";

function createFakeUsage() {
  const requests: UsageRefreshMode[] = [];
  const usage: UsageService = {
    get: () => [],
    refresh: (mode) => {
      requests.push(mode);
      // 応答は取得の完了を待たない。解決しない Promise で、待っていないことを固定する。
      return new Promise<void>(() => {});
    },
  };
  return { usage, requests };
}

function postJson(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

test("POST /api/usage/refresh asks for a read and answers without waiting for it", async () => {
  const { usage, requests } = createFakeUsage();
  const { app, store } = createTestApp({ usage });

  const response = await app.request("/api/usage/refresh", postJson({ mode: "manual" }));

  expect(response.status).toBe(200);
  // 応答は状態ではない。取得の結果は SSE の状態で届く。
  expect(await response.json()).toEqual({ ok: true });
  expect(requests).toEqual(["manual"]);
  // Herdr の状態の取り直しは起こさない。
  expect(store.refreshCount()).toBe(0);
});

test("POST /api/usage/refresh takes both modes and rejects anything else", async () => {
  const { usage, requests } = createFakeUsage();
  const { app } = createTestApp({ usage });

  expect((await app.request("/api/usage/refresh", postJson({ mode: "auto" }))).status).toBe(200);
  for (const body of [{}, { mode: "now" }, { mode: 1 }, null, "auto"]) {
    const response = await app.request("/api/usage/refresh", postJson(body));
    expect(response.status).toBe(400);
  }
  expect(requests).toEqual(["auto"]);
});

test("POST /api/usage/refresh only takes JSON, like every other state-changing request", async () => {
  const { usage, requests } = createFakeUsage();
  const { app } = createTestApp({ usage });

  const response = await app.request("/api/usage/refresh", {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: JSON.stringify({ mode: "auto" }),
  });

  expect(response.status).toBe(415);
  expect(requests).toEqual([]);
});

test("reading the state, refreshing it, or subscribing never starts a usage read", async () => {
  const { usage, requests } = createFakeUsage();
  const { app } = createTestApp({ usage });

  await app.request("/api/state");
  await app.request("/api/state/refresh", postJson({}));
  const events = await app.request("/api/events");
  await events.body?.cancel();

  expect(requests).toEqual([]);
});

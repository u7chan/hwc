import { expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createAuth, MIN_LOGIN_INTERVAL_MS, SESSION_MAX_AGE_MS } from "./auth";
import { chatState, createFakeStore, createTestApp, withCheckout } from "./app.test-helpers";

const PIN = "123456";

function lockedApp() {
  const clock = { at: Date.parse("2026-12-03T00:00:00.000Z") };
  const auth = createAuth({
    file: { read: () => JSON.stringify({ pin: PIN, secret: "secret" }), write: () => {} },
    now: () => clock.at,
    log: () => {},
  });
  const { app } = createTestApp({ auth });
  const login = (pin: string) =>
    app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pin }),
    });
  // 試行の間隔を空けて、正しい PIN で入った端末の Cookie ヘッダを返す。
  const signIn = async () => {
    clock.at += MIN_LOGIN_INTERVAL_MS;
    const response = await login(PIN);
    return { cookie: response.headers.get("set-cookie")!.split(";")[0]! };
  };
  return { app, clock, login, signIn };
}

test("every /api route except the auth ones refuses a request without a session", async () => {
  const { app } = lockedApp();
  const json = { "content-type": "application/json" };

  const responses = await Promise.all([
    app.request("/api/state"),
    app.request("/api/health"),
    app.request("/api/events"),
    app.request("/api/restart"),
    app.request("/api/panes/w1:p1/input", { method: "POST", headers: json, body: "{}" }),
    app.request("/api/no-such-route"),
  ]);

  for (const response of responses) {
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  }
});

test("the cookie from logging in with the PIN opens the API", async () => {
  const { app, signIn } = lockedApp();

  const { cookie } = await signIn();
  const response = await app.request("/api/state", { headers: { cookie } });

  expect(response.status).toBe(200);
});

test("the session cookie is not readable from script, not sent cross-site and lasts 30 days", async () => {
  const { login } = lockedApp();

  const response = await login(PIN);
  const setCookie = response.headers.get("set-cookie")!;

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(setCookie).toContain("HttpOnly");
  expect(setCookie).toContain("SameSite=Strict");
  expect(setCookie).toContain("Path=/");
  expect(setCookie).toContain(`Max-Age=${SESSION_MAX_AGE_MS / 1000}`);
  // LAN は平文 HTTP。Secure を付けるとブラウザが Cookie を捨てる。
  expect(setCookie).not.toContain("Secure");
});

test("a wrong PIN is refused without a cookie", async () => {
  const { login } = lockedApp();

  const response = await login("000000");

  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ error: "wrong_pin" });
  expect(response.headers.get("set-cookie")).toBeNull();
});

test("a second attempt within a second gets 429 and a retry hint", async () => {
  const { login, clock } = lockedApp();

  await login("000000");
  const response = await login(PIN);

  expect(response.status).toBe(429);
  expect(response.headers.get("retry-after")).toBe("1");
  expect(await response.json()).toEqual({ error: "too_many_attempts" });

  clock.at += MIN_LOGIN_INTERVAL_MS;
  expect((await login(PIN)).status).toBe(200);
});

test("the login route takes JSON with a string PIN and nothing else", async () => {
  const { app, login } = lockedApp();

  const form = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: `pin=${PIN}`,
  });
  const malformed = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  });
  const number = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pin: 123456 }),
  });

  expect(form.status).toBe(415);
  expect(malformed.status).toBe(400);
  expect(number.status).toBe(400);
  // 形の違う要求は PIN の試行に数えない。
  expect((await login(PIN)).status).toBe(200);
});

test("the session route tells a browser whether it is signed in without needing a session", async () => {
  const { app, signIn } = lockedApp();

  const before = await app.request("/api/auth/session");
  const { cookie } = await signIn();
  const after = await app.request("/api/auth/session", { headers: { cookie } });
  const forged = await app.request("/api/auth/session", {
    headers: { cookie: "hwc_session=9999999999999.abc" },
  });

  expect(await before.json()).toEqual({ authenticated: false });
  expect(await after.json()).toEqual({ authenticated: true });
  expect(await forged.json()).toEqual({ authenticated: false });
});

test("an expired cookie is sent back to the PIN screen", async () => {
  const { app, clock, signIn } = lockedApp();
  const { cookie } = await signIn();

  clock.at += SESSION_MAX_AGE_MS;
  const response = await app.request("/api/state", { headers: { cookie } });

  expect(response.status).toBe(401);
});

test("the preview route serves without a session, while the file listing stays behind it", async () => {
  await withCheckout(async (root) => {
    await mkdir(join(root, "preview"), { recursive: true });
    await writeFile(join(root, "preview", "app.css"), "body{}");
    const auth = createAuth({
      file: { read: () => JSON.stringify({ pin: PIN, secret: "secret" }), write: () => {} },
      log: () => {},
    });
    const { app } = createTestApp({
      auth,
      store: { ...createFakeStore(chatState), workspaceRoot: () => root },
    });

    const asset = await app.request("/api/panes/w1:p1/preview/0/preview/app.css");
    const listing = await app.request("/api/panes/w1:p1/tree");

    expect(asset.status).toBe(200);
    expect(await asset.text()).toBe("body{}");
    expect(listing.status).toBe(401);
  });
});

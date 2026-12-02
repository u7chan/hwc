import { expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createAuth } from "./auth";
import {
  chatState,
  createFakeStore,
  createSseReader,
  createTestApp,
  withCheckout,
  type TestAppOptions,
} from "./app.test-helpers";

// 仕様の値。実装の定数を期待値に流用すると、定数を書き換えても通ってしまう。
const ONE_SECOND = 1_000;
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

const PIN = "123456";

function lockedApp(options: Omit<TestAppOptions, "auth"> = {}) {
  const clock = { at: Date.parse("2026-12-03T00:00:00.000Z") };
  const auth = createAuth({
    file: {
      path: "memory",
      read: () => JSON.stringify({ pin: PIN, secret: "secret" }),
      write: () => {},
    },
    now: () => clock.at,
    monotonic: () => clock.at,
    log: () => {},
  });
  const { app } = createTestApp({ auth, ...options });
  const login = (pin: string) =>
    app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pin }),
    });
  // 試行の間隔を空けて、正しい PIN で入った端末の Cookie ヘッダを返す。
  const signIn = async () => {
    clock.at += ONE_SECOND;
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
    app.request("/api/panes/w1:p1/tree"),
    app.request("/api/panes/w1:p1/files?path=a.png"),
    app.request("/api/panes/w1:p1/attachments/a.png"),
    app.request("/api/panes/w1:p1/attachments", { method: "POST", body: "bytes" }),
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
  expect(setCookie).toContain("Max-Age=2592000");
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

  clock.at += ONE_SECOND;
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

  clock.at += THIRTY_DAYS;
  const response = await app.request("/api/state", { headers: { cookie } });

  expect(response.status).toBe(401);
});

test("the preview route serves without a session, while the file listing stays behind it", async () => {
  await withCheckout(async (root) => {
    await mkdir(join(root, "preview"), { recursive: true });
    await writeFile(join(root, "preview", "app.css"), "body{}");
    const { app } = lockedApp({
      store: { ...createFakeStore(chatState), workspaceRoot: () => root },
    });

    const asset = await app.request("/api/panes/w1:p1/preview/0/preview/app.css");
    const listing = await app.request("/api/panes/w1:p1/tree");

    expect(asset.status).toBe(200);
    expect(await asset.text()).toBe("body{}");
    expect(listing.status).toBe(401);
  });
});

test("two logins sent at once are not both evaluated", async () => {
  const { login } = lockedApp();

  const statuses = (await Promise.all([login(PIN), login(PIN)])).map((r) => r.status);

  expect(statuses.sort()).toEqual([200, 429]);
});

test("a stream opened before the cookie expires stops when it does", async () => {
  const { app, clock, signIn } = lockedApp({ sseHeartbeatMs: 5 });
  const { cookie } = await signIn();
  const response = await app.request("/api/events", { headers: { cookie } });
  const stream = createSseReader(response.body!);

  await stream.next();
  clock.at += THIRTY_DAYS;

  // 閉じなければ読み続けて固まるので、待つ時間を区切り、最後に必ず切る。
  const outcome = await Promise.race([
    stream.nextEvent().then(
      () => "message",
      () => "closed",
    ),
    Bun.sleep(1_000).then(() => "still open"),
  ]);
  await stream.cancel();

  expect(outcome).toBe("closed");
});

test("nothing under the state directory is served, even when it sits inside a preview root", async () => {
  await withCheckout(async (root) => {
    const stateRoot = join(root, "state");
    await mkdir(stateRoot, { recursive: true });
    await writeFile(join(stateRoot, "auth.json"), '{"pin":"123456","secret":"s"}');
    await writeFile(join(root, "data.json"), '{"ok":true}');
    const { app } = lockedApp({
      stateRoot,
      store: { ...createFakeStore(chatState), workspaceRoot: () => root },
    });

    const credentials = await app.request("/api/panes/w1:p1/preview/0/state/auth.json");
    const sibling = await app.request("/api/panes/w1:p1/preview/0/data.json");

    expect(credentials.status).toBe(404);
    expect(sibling.status).toBe(200);
  });
});

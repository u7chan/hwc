import { expect, test } from "bun:test";
import { createAuth, MIN_LOGIN_INTERVAL_MS, SESSION_MAX_AGE_MS, type AuthFile } from "./auth";

const START = Date.parse("2026-12-03T00:00:00.000Z");

function memoryFile(initial: string | null = null): AuthFile & { raw: () => string | null } {
  let raw = initial;
  return {
    read: () => raw,
    write: (next) => {
      raw = next;
    },
    raw: () => raw,
  };
}

function storedFile(pin = "123456", secret = "secret-a") {
  return memoryFile(JSON.stringify({ pin, secret }));
}

function setup(file: AuthFile = storedFile()) {
  const clock = { at: START };
  const lines: string[] = [];
  const auth = createAuth({ file, now: () => clock.at, log: (line) => lines.push(line) });
  return { auth, clock, lines };
}

test("a first start makes a six-digit PIN, keeps it in the file and reports it once", () => {
  const file = memoryFile();
  const { auth } = setup(file);

  expect(auth.generatedPin).toMatch(/^\d{6}$/);
  expect(JSON.parse(file.raw()!)).toMatchObject({ pin: auth.generatedPin });

  const restarted = setup(file).auth;
  expect(restarted.generatedPin).toBeNull();
  expect(restarted.login(auth.generatedPin!).ok).toBe(true);
});

test("a file that cannot be read as a PIN is replaced with new credentials", () => {
  for (const broken of ["not json", "null", '{"pin":"12345","secret":"s"}', '{"pin":"123456"}']) {
    const file = memoryFile(broken);
    const { auth } = setup(file);

    expect(auth.generatedPin).toMatch(/^\d{6}$/);
    expect(JSON.parse(file.raw()!)).toMatchObject({ pin: auth.generatedPin });
  }
});

test("the correct PIN issues a cookie that authenticates, a wrong PIN does not", () => {
  const { auth, clock } = setup();

  expect(auth.login("000000")).toEqual({ ok: false, reason: "wrong_pin" });

  clock.at += MIN_LOGIN_INTERVAL_MS;
  const result = auth.login("123456");
  expect(result.ok).toBe(true);
  expect(auth.isAuthenticated(result.ok ? result.cookie : undefined)).toBe(true);
  expect(auth.isAuthenticated(undefined)).toBe(false);
});

test("a PIN that is not six digits is wrong, not an error", () => {
  const { auth, clock } = setup();

  for (const pin of ["", "12345", "1234567", "abcdef", "123456 "]) {
    clock.at += MIN_LOGIN_INTERVAL_MS;
    expect(auth.login(pin)).toEqual({ ok: false, reason: "wrong_pin" });
  }
});

test("attempts closer than the minimum interval are refused, even with the correct PIN", () => {
  const { auth, clock } = setup();

  expect(auth.login("000000")).toEqual({ ok: false, reason: "wrong_pin" });

  clock.at += MIN_LOGIN_INTERVAL_MS - 1;
  expect(auth.login("123456")).toEqual({ ok: false, reason: "too_fast" });

  // 遮断した試行は間隔を延ばさない。数えるのは評価した最後の試行から。
  clock.at += 1;
  expect(auth.login("123456").ok).toBe(true);
});

test("a cookie works for 30 days from the login", () => {
  const { auth, clock } = setup();
  const result = auth.login("123456");
  const cookie = result.ok ? result.cookie : "";

  clock.at = START + SESSION_MAX_AGE_MS - 1;
  expect(auth.isAuthenticated(cookie)).toBe(true);

  clock.at = START + SESSION_MAX_AGE_MS;
  expect(auth.isAuthenticated(cookie)).toBe(false);
});

test("a cookie that was altered or never issued is refused", () => {
  const { auth } = setup();
  const result = auth.login("123456");
  const cookie = result.ok ? result.cookie : "";
  const [expires, signature] = cookie.split(".") as [string, string];

  expect(auth.isAuthenticated(`${Number(expires) + 1}.${signature}`)).toBe(false);
  expect(auth.isAuthenticated(`${expires}.${"0".repeat(signature.length)}`)).toBe(false);
  expect(auth.isAuthenticated(`${expires}.`)).toBe(false);
  expect(auth.isAuthenticated(expires)).toBe(false);
  expect(auth.isAuthenticated(`${cookie}.extra`)).toBe(false);
  expect(auth.isAuthenticated("")).toBe(false);
});

test("deleting the file invalidates every cookie issued before", () => {
  const { auth } = setup(storedFile("123456", "secret-a"));
  const result = auth.login("123456");
  const cookie = result.ok ? result.cookie : "";

  const reset = setup(storedFile("123456", "secret-b")).auth;

  expect(reset.isAuthenticated(cookie)).toBe(false);
});

test("the log records when a login failed or succeeded, never the PIN", () => {
  const { auth, clock, lines } = setup();

  auth.login("999999");
  clock.at += 1;
  auth.login("123456");
  clock.at += MIN_LOGIN_INTERVAL_MS;
  auth.login("123456");

  expect(lines).toEqual([
    "auth: login failed at 2026-12-03T00:00:00.000Z",
    "auth: login ok at 2026-12-03T00:00:01.001Z",
  ]);
  expect(lines.join("\n")).not.toContain("999999");
});

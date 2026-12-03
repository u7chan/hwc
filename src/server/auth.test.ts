import { expect, test } from "bun:test";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { authPath, createAuth, createAuthFile, type AuthFile } from "./auth";

// 仕様の値。実装の定数を期待値に流用すると、定数を書き換えても通ってしまう。
const ONE_SECOND = 1_000;
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

const START = Date.parse("2026-12-03T00:00:00.000Z");

// put は、このプロセスの外で誰かがファイルを置いた状態を作る。
function memoryFile(
  initial: string | null = null,
): AuthFile & { raw: () => string | null; put: (raw: string) => void } {
  let raw = initial;
  return {
    path: "memory",
    read: () => raw,
    create: (next) => {
      if (raw !== null) return false;
      raw = next;
      return true;
    },
    raw: () => raw,
    put: (next) => {
      raw = next;
    },
  };
}

function storedFile(pin = "123456", secret = "secret-a") {
  return memoryFile(JSON.stringify({ pin, secret }));
}

// wall は Cookie の期限とログの時刻、mono は試行の間隔。別々に動かせる。
function setup(file: AuthFile = storedFile()) {
  const clock = { wall: START, mono: 0 };
  const lines: string[] = [];
  const auth = createAuth({
    file,
    now: () => clock.wall,
    monotonic: () => clock.mono,
    log: (line) => lines.push(line),
  });
  const advance = (ms: number) => {
    clock.wall += ms;
    clock.mono += ms;
  };
  return { auth, clock, advance, lines };
}

test("a start without the file has no PIN and makes none, so nobody can log in", () => {
  const file = memoryFile();
  const { auth } = setup(file);

  expect(auth.registered()).toBe(false);
  expect(file.raw()).toBeNull();
  expect(auth.login("123456")).toEqual({ ok: false, reason: "not_registered" });
  expect(auth.session("1.abc")).toBeNull();
});

test("registering keeps the PIN in the file, opens a session and survives a restart", () => {
  const file = memoryFile();
  const { auth } = setup(file);

  const result = auth.register("246810");

  expect(result.ok).toBe(true);
  expect(auth.registered()).toBe(true);
  expect(auth.session(result.ok ? result.cookie : undefined)).not.toBeNull();
  expect(JSON.parse(file.raw()!)).toMatchObject({ pin: "246810" });

  const restarted = setup(file).auth;
  expect(restarted.registered()).toBe(true);
  expect(restarted.login("246810").ok).toBe(true);
});

test("the PIN can be set once; a later attempt neither replaces it nor says what it is", () => {
  const file = memoryFile();
  const { auth, advance } = setup(file);
  auth.register("246810");
  const stored = file.raw();

  expect(auth.register("135790")).toEqual({ ok: false, reason: "already_registered" });

  expect(file.raw()).toBe(stored);
  advance(ONE_SECOND);
  expect(auth.login("246810").ok).toBe(true);
});

test("a PIN that is not six digits is not registered", () => {
  const file = memoryFile();
  const { auth } = setup(file);

  for (const pin of ["", "12345", "1234567", "abcdef", "123456 ", "12 456"]) {
    expect(auth.register(pin)).toEqual({ ok: false, reason: "invalid_pin" });
  }

  expect(auth.registered()).toBe(false);
  expect(file.raw()).toBeNull();
});

test("a PIN that could not be saved is not registered, and can be tried again", () => {
  let failing = true;
  const file = memoryFile();
  const flaky: AuthFile = {
    ...file,
    create: (raw) => {
      if (failing) throw new Error("disk full");
      return file.create(raw);
    },
  };
  const { auth } = setup(flaky);

  expect(() => auth.register("246810")).toThrow("disk full");
  expect(auth.registered()).toBe(false);
  expect(auth.login("246810")).toEqual({ ok: false, reason: "not_registered" });

  failing = false;
  expect(auth.register("246810").ok).toBe(true);
});

test("a file that appeared after the start is kept: registering is refused and its PIN is the one that works", () => {
  const file = memoryFile();
  const { auth, advance } = setup(file);
  expect(auth.registered()).toBe(false);

  const theirs = JSON.stringify({ pin: "424242", secret: "theirs" });
  file.put(theirs);

  expect(auth.register("246810")).toEqual({ ok: false, reason: "already_registered" });
  expect(file.raw()).toBe(theirs);
  expect(auth.registered()).toBe(true);
  advance(ONE_SECOND);
  expect(auth.login("246810")).toEqual({ ok: false, reason: "wrong_pin" });
  advance(ONE_SECOND);
  expect(auth.login("424242").ok).toBe(true);
});

test("a file that appeared after the start and is not credentials stops the registration without replacing it", () => {
  const file = memoryFile();
  const { auth } = setup(file);

  file.put("not json");

  expect(() => auth.register("246810")).toThrow("appeared after the start");
  expect(file.raw()).toBe("not json");
  expect(auth.registered()).toBe(false);
});

test("a PIN registered again after the file was deleted does not accept the cookies from before", () => {
  const before = setup(memoryFile()).auth;
  const first = before.register("246810");

  const after = setup(memoryFile()).auth;
  after.register("246810");

  expect(after.session(first.ok ? first.cookie : undefined)).toBeNull();
});

test("a file that exists but is not usable credentials stops the start without being overwritten", () => {
  for (const broken of ["not json", "null", '{"pin":"12345","secret":"s"}', '{"pin":"123456"}']) {
    const file = memoryFile(broken);

    expect(() => setup(file)).toThrow("memory");
    // 手で直せる状態のまま残す。作り直すと PIN と署名鍵が無断で入れ替わる。
    expect(file.raw()).toBe(broken);
  }
});

test("a file that cannot be read stops the start, while a missing one is just unregistered", async () => {
  const root = await mkdtemp(join(tmpdir(), "hwc-auth-"));
  try {
    expect(createAuthFile(root).read()).toBeNull();

    // ファイルの場所がディレクトリなら EISDIR。「無い」ではないので null にしない。
    await mkdir(authPath(root));
    expect(() => createAuthFile(root).read()).toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the credentials file is made only where there is none, whole and without leftovers", async () => {
  const root = await mkdtemp(join(tmpdir(), "hwc-auth-"));
  try {
    const file = createAuthFile(root);

    expect(file.create('{"first":true}')).toBe(true);
    expect(file.create('{"second":true}')).toBe(false);

    expect(await readFile(authPath(root), "utf8")).toBe('{"first":true}');
    expect(await readdir(root)).toEqual(["auth.json"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a link to a file that does not exist is not a missing file: the start stops and the link stays", async () => {
  const root = await mkdtemp(join(tmpdir(), "hwc-auth-"));
  try {
    await symlink(join(root, "missing.json"), authPath(root));
    const file = createAuthFile(root);

    expect(() => file.read()).toThrow("link");
    expect(() => setup(file)).toThrow("link");
    // 作らせない。置き換えると、リンクの先に置くはずだった PIN と署名鍵を失う。
    expect(file.create("{}")).toBe(false);
    expect((await lstat(authPath(root))).isSymbolicLink()).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the credentials file is created readable by its owner only", async () => {
  const root = await mkdtemp(join(tmpdir(), "hwc-auth-"));
  try {
    const file = createAuthFile(root);
    createAuth({ file, log: () => {} }).register("246810");

    expect((await Bun.file(authPath(root)).stat()).mode & 0o777).toBe(0o600);
    expect(JSON.parse(file.read()!)).toMatchObject({ pin: "246810" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the correct PIN issues a cookie that opens a session, a wrong PIN does not", () => {
  const { auth, advance } = setup();

  expect(auth.login("000000")).toEqual({ ok: false, reason: "wrong_pin" });

  advance(ONE_SECOND);
  const result = auth.login("123456");
  expect(result.ok).toBe(true);
  expect(auth.session(result.ok ? result.cookie : undefined)).not.toBeNull();
  expect(auth.session(undefined)).toBeNull();
});

test("a PIN that is not six digits is wrong, not an error", () => {
  const { auth, advance } = setup();

  for (const pin of ["", "12345", "1234567", "abcdef", "123456 "]) {
    advance(ONE_SECOND);
    expect(auth.login(pin)).toEqual({ ok: false, reason: "wrong_pin" });
  }
});

test("attempts closer than a second are refused, even with the correct PIN", () => {
  const { auth, advance } = setup();

  expect(auth.login("000000")).toEqual({ ok: false, reason: "wrong_pin" });

  advance(ONE_SECOND - 1);
  expect(auth.login("123456")).toEqual({ ok: false, reason: "too_fast" });

  // 遮断した試行は間隔を延ばさない。数えるのは評価した最後の試行から。
  advance(1);
  expect(auth.login("123456").ok).toBe(true);
});

test("a step of the wall clock does not change the interval between attempts", () => {
  const { auth, clock } = setup();

  auth.login("000000");

  // 時刻合わせで壁時計が 1 時間進んでも、実際に経った時間は 0.5 秒。
  clock.wall += 60 * 60 * 1000;
  clock.mono += ONE_SECOND / 2;
  expect(auth.login("123456")).toEqual({ ok: false, reason: "too_fast" });

  // 壁時計が戻っても、1 秒経てば評価する。
  clock.wall -= 2 * 60 * 60 * 1000;
  clock.mono += ONE_SECOND / 2;
  expect(auth.login("123456").ok).toBe(true);
});

test("a cookie works for 30 days from the login", () => {
  const { auth, clock } = setup();
  const result = auth.login("123456");
  const cookie = result.ok ? result.cookie : "";

  clock.wall = START + THIRTY_DAYS - 1;
  expect(auth.session(cookie)).not.toBeNull();

  clock.wall = START + THIRTY_DAYS;
  expect(auth.session(cookie)).toBeNull();
});

test("a session stops being active when its cookie expires, even if it was opened before", () => {
  const { auth, clock } = setup();
  const result = auth.login("123456");
  const session = auth.session(result.ok ? result.cookie : undefined)!;

  clock.wall = START + THIRTY_DAYS - 1;
  expect(session.isActive()).toBe(true);

  clock.wall = START + THIRTY_DAYS;
  expect(session.isActive()).toBe(false);
});

test("a cookie that was altered or never issued is refused", () => {
  const { auth } = setup();
  const result = auth.login("123456");
  const cookie = result.ok ? result.cookie : "";
  const [expires, signature] = cookie.split(".") as [string, string];

  expect(auth.session(`${Number(expires) + 1}.${signature}`)).toBeNull();
  expect(auth.session(`${expires}.${"0".repeat(signature.length)}`)).toBeNull();
  expect(auth.session(`${expires}.`)).toBeNull();
  expect(auth.session(expires)).toBeNull();
  expect(auth.session(`${cookie}.extra`)).toBeNull();
  expect(auth.session("")).toBeNull();
});

test("deleting the file invalidates every cookie issued before", () => {
  const { auth } = setup(storedFile("123456", "secret-a"));
  const result = auth.login("123456");
  const cookie = result.ok ? result.cookie : "";

  const reset = setup(storedFile("123456", "secret-b")).auth;

  expect(reset.session(cookie)).toBeNull();
});

test("the log records when a login failed or succeeded, never the PIN", () => {
  const { auth, advance, lines } = setup();

  auth.login("999999");
  advance(1);
  auth.login("123456");
  advance(ONE_SECOND);
  auth.login("123456");

  expect(lines).toEqual([
    "auth: login failed at 2026-12-03T00:00:00.000Z",
    "auth: login ok at 2026-12-03T00:00:01.001Z",
  ]);
  expect(lines.join("\n")).not.toContain("999999");
});

test("the log records when the PIN was registered, so a registration nobody made can be noticed", () => {
  const { auth, lines } = setup(memoryFile());

  auth.register("246810");
  auth.register("135790");

  expect(lines).toEqual(["auth: pin registered at 2026-12-03T00:00:00.000Z"]);
  expect(lines.join("\n")).not.toContain("246810");
  expect(lines.join("\n")).not.toContain("135790");
});

test("credentials written by a file the owner edited by hand are accepted", async () => {
  const root = await mkdtemp(join(tmpdir(), "hwc-auth-"));
  try {
    await writeFile(authPath(root), JSON.stringify({ pin: "424242", secret: "mine" }));
    const { auth } = setup(createAuthFile(root));

    expect(auth.registered()).toBe(true);
    expect(auth.login("424242").ok).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

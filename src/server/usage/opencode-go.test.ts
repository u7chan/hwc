import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_USAGE_PROVIDERS } from "../../shared/usage-providers";
import { createOpencodeGoUsageReader, parseOpencodeGoUsage } from "./opencode-go";
import { createUsageService } from "./service";

// 実機の応答の形は usage-portal のテストに揃える（値は架空）。
const window = (percent: unknown, resetsAt: unknown = "2026-12-04T09:36:43Z") => ({
  status: "ok",
  percent,
  resetsAt,
});
const body = (usage: Record<string, unknown>) => ({ usage });
const BOTH = body({
  rolling: window(35),
  weekly: window(62, "2026-12-08T00:00:00Z"),
  monthly: window(12, "2026-12-31T00:00:00Z"),
});

const KEY = "sk-example-SECRET-opencode-go-key";
const OTHER_TOKEN = "other-provider-SECRET-token";

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true });
});

async function tempDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "hwc-opencode-go-"));
  directories.push(directory);
  return directory;
}

const authFile = (entry: unknown) =>
  JSON.stringify({
    anthropic: { type: "oauth", refresh: OTHER_TOKEN },
    ...(entry === undefined ? {} : { "opencode-go": entry }),
  });
const GOOD_AUTH = authFile({ type: "api", key: KEY });

type Call = { url: string; init: RequestInit };

// 本番と同じ規則で、XDG_DATA_HOME の下の auth.json を読む構成。
async function setup(
  options: {
    auth?: string | null;
    respond?: (call: Call) => Response | Promise<Response>;
    env?: Record<string, string | undefined>;
    timeoutMs?: number;
  } = {},
) {
  const dataHome = await tempDirectory();
  if (options.auth !== null) {
    await mkdir(join(dataHome, "opencode"));
    await writeFile(join(dataHome, "opencode", "auth.json"), options.auth ?? GOOD_AUTH);
  }
  const calls: Call[] = [];
  const read = createOpencodeGoUsageReader({
    env: { XDG_DATA_HOME: dataHome, ...options.env },
    home: join(dataHome, "no-home"),
    timeoutMs: options.timeoutMs,
    fetch: async (url, init) => {
      const call = { url, init };
      calls.push(call);
      return (options.respond ?? (() => Response.json(BOTH)))(call);
    },
  });
  return { read, calls, dataHome };
}

const outcomeOf = (read: () => Promise<unknown>) =>
  read().then(
    (windows) => JSON.stringify(windows),
    (reason: unknown) => String((reason as Error).message),
  );

test("rolling is the five-hour window and weekly the week; monthly is left out", () => {
  expect(parseOpencodeGoUsage(BOTH)).toEqual({
    fiveHour: { kind: "limited", percent: 35, resetsAt: Date.UTC(2026, 11, 4, 9, 36, 43) },
    week: { kind: "limited", percent: 62, resetsAt: Date.UTC(2026, 11, 8) },
  });
});

test("a window the response does not have is unlimited, and the other one is still read", () => {
  expect(parseOpencodeGoUsage(body({ rolling: window(10) }))).toMatchObject({
    fiveHour: { kind: "limited", percent: 10 },
    week: { kind: "unlimited" },
  });
  expect(parseOpencodeGoUsage(body({ weekly: window(10), monthly: window(5) }))).toMatchObject({
    fiveHour: { kind: "unlimited" },
    week: { kind: "limited", percent: 10 },
  });
});

test("the percent stays a percentage, so 0.5 is half a percent, and is kept within 0 to 100", () => {
  const percentOf = (percent: number) =>
    parseOpencodeGoUsage(body({ rolling: window(percent) })).fiveHour;
  expect(percentOf(0.5)).toMatchObject({ percent: 0.5 });
  expect(percentOf(0)).toMatchObject({ percent: 0 });
  expect(percentOf(100)).toMatchObject({ percent: 100 });
  expect(percentOf(130)).toMatchObject({ percent: 100 });
  expect(percentOf(-3)).toMatchObject({ percent: 0 });
});

test("a window that is null is absent like a missing one, so the other window is still read", () => {
  expect(parseOpencodeGoUsage(body({ rolling: null, weekly: window(47) }))).toMatchObject({
    fiveHour: { kind: "unlimited" },
    week: { kind: "limited", percent: 47 },
  });
  expect(parseOpencodeGoUsage(body({ rolling: window(12), weekly: null }))).toMatchObject({
    fiveHour: { kind: "limited", percent: 12 },
    week: { kind: "unlimited" },
  });
});

test("a window whose percent is not a number fails the whole response, not just that window", () => {
  for (const percent of ["35", null, undefined, {}, Number.NaN]) {
    expect(() =>
      parseOpencodeGoUsage(body({ rolling: window(percent), weekly: window(1) })),
    ).toThrow();
  }
  // 窓があるのに読めないものは、無い窓とは区別する。
  for (const unreadable of ["35", 35, [], {}]) {
    expect(() => parseOpencodeGoUsage(body({ rolling: window(1), weekly: unreadable }))).toThrow();
  }
});

test("a reset time that cannot be read leaves the window and drops only the time", () => {
  // 既定の resetsAt が入らないよう、窓は書き下す。
  for (const resetsAt of ["soon", 1_800_000_000, null, "2026-02-30T00:00:00Z"]) {
    expect(parseOpencodeGoUsage(body({ rolling: { percent: 20, resetsAt } })).fiveHour).toEqual({
      kind: "limited",
      percent: 20,
      resetsAt: null,
    });
  }
  expect(parseOpencodeGoUsage(body({ rolling: { percent: 20 } })).fiveHour).toMatchObject({
    resetsAt: null,
  });
});

test("a response without a usable window is a failure, not unlimited", () => {
  for (const unusable of [
    null,
    "ok",
    [],
    {},
    { usage: null },
    { usage: [] },
    { usage: {} },
    { usage: { rolling: null, weekly: null } },
    { usage: { rolling: null, monthly: window(10) } },
    { usage: { monthly: window(10) } },
    { usage: { daily: window(10) } },
  ]) {
    expect(() => parseOpencodeGoUsage(unusable)).toThrow();
  }
});

test("the status is not read, so a window that is not ok is still its percent", () => {
  const exceeded = { status: "exceeded", percent: 40, resetsAt: "2026-12-04T09:36:43Z" };
  expect(parseOpencodeGoUsage(body({ rolling: exceeded })).fiveHour).toMatchObject({ percent: 40 });
});

test("the request carries the bare key, a fixed client name, and a deadline, and never follows a redirect", async () => {
  const { read, calls } = await setup();
  expect(await read()).toEqual(parseOpencodeGoUsage(BOTH));
  expect(calls).toHaveLength(1);
  const [{ url, init }] = calls as [Call];
  expect(url).toBe("https://opencode.ai/inference/go/v1/usage");
  expect(init.method).toBe("GET");
  expect(init.redirect).toBe("manual");
  const headers = new Headers(init.headers);
  expect(headers.get("authorization")).toBe(KEY);
  expect(headers.get("accept")).toBe("application/json");
  // 版・ホスト名・ユーザー名を含めない。
  expect(headers.get("user-agent")).toBe("hwc-usage");
  expect([...headers.keys()].sort()).toEqual(["accept", "authorization", "user-agent"]);
  expect(init.signal?.aborted).toBe(false);
});

test("a request that outlasts its deadline is a failure", async () => {
  const { read } = await setup({
    timeoutMs: 20,
    respond: ({ init }) =>
      new Promise((_, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error(`aborted with ${KEY}`)));
      }),
  });
  expect(await outcomeOf(read)).toBe("opencode go usage request failed");
});

test("401, a redirect, and a server error are failures, and a connection error too", async () => {
  for (const status of [401, 301, 302, 307, 308, 404, 429, 500, 503]) {
    const { read, calls } = await setup({
      respond: () =>
        new Response("ignored", { status, headers: { Location: "https://opencode.ai/other" } }),
    });
    await expect(read()).rejects.toThrow(`HTTP ${status}`);
    expect(calls).toHaveLength(1);
  }
  const { read } = await setup({
    respond: () => {
      throw new TypeError(`connect failed for ${KEY}`);
    },
  });
  await expect(read()).rejects.toThrow("opencode go usage request failed");
});

test("403 means no subscription, so it is not listed instead of failing", async () => {
  const { read, calls } = await setup({ respond: () => new Response("denied", { status: 403 }) });
  expect(await read()).toBeNull();
  expect(calls).toHaveLength(1);
});

test("the body of a response that is not 200 is never read", async () => {
  for (const status of [401, 403, 302, 500]) {
    let cancelled = false;
    const { read } = await setup({
      respond: () =>
        ({
          status,
          body: {
            cancel: async () => {
              cancelled = true;
            },
          },
          json: () => {
            throw new Error("the body must not be read");
          },
          text: () => {
            throw new Error("the body must not be read");
          },
        }) as unknown as Response,
    });
    await read().catch(() => {});
    expect(cancelled).toBe(true);
  }
});

test("a 200 that is not JSON or not the expected shape is a failure", async () => {
  for (const respond of [
    () => new Response("<html>login</html>"),
    () => new Response(""),
    () => Response.json({ usage: {} }),
    () => Response.json({ usage: { rolling: window("35") } }),
  ]) {
    const { read } = await setup({ respond });
    await expect(read()).rejects.toThrow();
  }
});

test("a service keeps the last value on 401, a redirect, 500 and a connection error, and drops it on 403", async () => {
  let respond: () => Response = () => Response.json(BOTH);
  const { read } = await setup({ respond: () => respond() });
  let tick = 0;
  const service = createUsageService({
    readers: { opencode: read },
    enabled: () => DEFAULT_USAGE_PROVIDERS,
    installed: () => ({ pi: true, claude: true, codex: true, opencode: true, agy: true }),
    onChange: () => {},
    now: () => 1_000,
    tick: () => tick,
  });
  const refresh = async () => {
    tick += 16 * 60_000;
    service.refresh("auto");
    await new Promise((resolve) => setTimeout(resolve, 0));
    return service.get().map((entry) => [entry.failed, entry.reading?.fiveHour]);
  };
  const reading = {
    kind: "limited",
    percent: 35,
    resetsAt: Date.UTC(2026, 11, 4, 9, 36, 43),
  } as const;
  const kept = [false, reading];
  expect(await refresh()).toEqual([kept]);
  for (const failing of [
    () => new Response(null, { status: 401 }),
    () => new Response(null, { status: 302, headers: { Location: "/elsewhere" } }),
    () => new Response(null, { status: 500 }),
    () => {
      throw new TypeError("offline");
    },
  ]) {
    respond = failing;
    expect(await refresh()).toEqual([[true, reading]]);
  }
  respond = () => new Response(null, { status: 403 });
  expect(await refresh()).toEqual([]);
  respond = () => Response.json(BOTH);
  expect(await refresh()).toEqual([kept]);
});

test("an account without a usable key is not listed, and nothing is sent", async () => {
  for (const auth of [
    null,
    authFile(undefined),
    authFile(null),
    authFile("not an object"),
    authFile({ type: "oauth", key: KEY }),
    authFile({ key: KEY }),
    authFile({ type: "api" }),
    authFile({ type: "api", key: "" }),
    authFile({ type: "api", key: "   " }),
    authFile({ type: "api", key: 1234 }),
    authFile({ type: "api", key: null }),
  ]) {
    const { read, calls } = await setup({ auth });
    expect(await read()).toBeNull();
    expect(calls).toHaveLength(0);
  }
});

test("a file that exists but cannot be read is a failure, not a missing key, and nothing is sent", async () => {
  for (const auth of ["{ broken", "", "[]", "null", '"text"']) {
    const { read, calls } = await setup({ auth });
    await expect(read()).rejects.toThrow();
    expect(calls).toHaveLength(0);
  }
  // 読み出しの I/O のエラー（ここではファイルがディレクトリ）。
  const { read, calls, dataHome } = await setup({ auth: null });
  await mkdir(join(dataHome, "opencode", "auth.json"), { recursive: true });
  await expect(read()).rejects.toThrow("opencode auth file could not be read");
  expect(calls).toHaveLength(0);
});

test("only the opencode-go key is read, and another provider's token is never sent", async () => {
  const { read, calls } = await setup();
  await read();
  const sent = JSON.stringify([...new Headers(calls[0]?.init.headers).entries()]);
  expect(sent).toContain(KEY);
  expect(sent).not.toContain(OTHER_TOKEN);
});

test("the auth file is under XDG_DATA_HOME, or the home directory when that is empty or not absolute", async () => {
  const home = await tempDirectory();
  await mkdir(join(home, ".local", "share", "opencode"), { recursive: true });
  await writeFile(join(home, ".local", "share", "opencode", "auth.json"), GOOD_AUTH);
  for (const dataHome of [undefined, "", "relative/data"]) {
    const calls: Call[] = [];
    const read = createOpencodeGoUsageReader({
      env: { XDG_DATA_HOME: dataHome },
      home,
      fetch: async (url, init) => {
        calls.push({ url, init });
        return Response.json(BOTH);
      },
    });
    expect(await read()).not.toBeNull();
    expect(calls).toHaveLength(1);
  }
  const { read, calls } = await setup({ auth: null });
  expect(await read()).toBeNull();
  expect(calls).toHaveLength(0);
});

test("with neither override set, an XDG_DATA_HOME pointing at an empty directory sends nothing", async () => {
  const empty = await tempDirectory();
  const { read, calls } = await setup({
    auth: null,
    env: { XDG_DATA_HOME: empty, HWC_OPENCODE_USAGE_URL: undefined, HWC_OPENCODE_AUTH: undefined },
  });
  expect(await read()).toBeNull();
  expect(calls).toHaveLength(0);
});

test("an override that is set to an empty string is a defect, not unset, and the real auth file is not read", async () => {
  const loopback = "http://127.0.0.1:31001/inference/go/v1/usage";
  for (const env of [
    { HWC_OPENCODE_USAGE_URL: "", HWC_OPENCODE_AUTH: "" },
    { HWC_OPENCODE_USAGE_URL: "" },
    { HWC_OPENCODE_AUTH: "" },
    { HWC_OPENCODE_USAGE_URL: loopback, HWC_OPENCODE_AUTH: "" },
    { HWC_OPENCODE_USAGE_URL: "", HWC_OPENCODE_AUTH: "/nonexistent/auth.json" },
  ]) {
    // 本物の場所に有効なキーがあっても、そこへ戻らない。
    const { read, calls } = await setup({ env });
    await expect(read()).rejects.toThrow("opencode go usage override is incomplete");
    expect(calls).toHaveLength(0);
  }
});

async function override(urlText: string | undefined, auth: string | undefined | null) {
  const directory = await tempDirectory();
  const authPath = join(directory, "fixture-auth.json");
  if (typeof auth === "string") await writeFile(authPath, auth);
  const calls: Call[] = [];
  const read = createOpencodeGoUsageReader({
    // 本物の場所にも有効なキーがある状態で、そこへ戻らないことを確かめる。
    env: {
      XDG_DATA_HOME: join(directory, "real"),
      HWC_OPENCODE_USAGE_URL: urlText,
      HWC_OPENCODE_AUTH: auth === undefined ? undefined : authPath,
    },
    home: directory,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return Response.json(BOTH);
    },
  });
  await mkdir(join(directory, "real", "opencode"), { recursive: true });
  await writeFile(join(directory, "real", "opencode", "auth.json"), GOOD_AUTH);
  return { read, calls };
}

test("both overrides on a loopback http url use that url and that auth file", async () => {
  for (const url of [
    "http://127.0.0.1:31001/inference/go/v1/usage",
    "http://localhost:31001/inference/go/v1/usage",
    "http://[::1]:31001/inference/go/v1/usage",
  ]) {
    const { read, calls } = await override(url, authFile({ type: "api", key: "e2e-only-key" }));
    expect(await read()).toEqual(parseOpencodeGoUsage(BOTH));
    expect(calls.map((call) => call.url)).toEqual([url]);
    expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe("e2e-only-key");
  }
});

test("an override that is only half set, off loopback, or missing its fixture fails and sends nothing", async () => {
  const loopback = "http://127.0.0.1:31001/inference/go/v1/usage";
  const cases: [string | undefined, string | undefined | null][] = [
    [loopback, undefined],
    ["", GOOD_AUTH],
    [undefined, GOOD_AUTH],
    ["https://opencode.ai/inference/go/v1/usage", GOOD_AUTH],
    ["https://127.0.0.1:31001/inference/go/v1/usage", GOOD_AUTH],
    ["http://192.0.2.10:31001/inference/go/v1/usage", GOOD_AUTH],
    ["http://example.com/inference/go/v1/usage", GOOD_AUTH],
    ["not a url", GOOD_AUTH],
    [loopback, null],
  ];
  for (const [url, auth] of cases) {
    const { read, calls } = await override(url, auth);
    await expect(read()).rejects.toThrow();
    expect(calls).toHaveLength(0);
  }
});

test("an override whose fixture has no opencode-go entry is not listed, and nothing is sent", async () => {
  const { read, calls } = await override(
    "http://127.0.0.1:31001/inference/go/v1/usage",
    authFile(undefined),
  );
  expect(await read()).toBeNull();
  expect(calls).toHaveLength(0);
});

test("the key is in no result, error message, or log, whichever way the read fails", async () => {
  const logs = [spyOn(console, "log"), spyOn(console, "error"), spyOn(console, "warn")];
  const leaking = (message: string) => () => {
    throw new Error(`${message} ${KEY}`);
  };
  const outcomes: string[] = [];
  for (const respond of [
    () => Response.json(BOTH),
    () => new Response(KEY, { status: 401 }),
    () => new Response(KEY, { status: 403 }),
    () => new Response(KEY, { status: 302, headers: { Location: `/${KEY}` } }),
    () => new Response(KEY, { status: 500 }),
    () => new Response(KEY),
    () => Response.json({ usage: { rolling: window(KEY) } }),
    () => Response.json({ usage: { [KEY]: window(1) } }),
    leaking("connect"),
    () =>
      ({
        status: 200,
        json: leaking("json"),
      }) as unknown as Response,
  ]) {
    const { read } = await setup({ respond });
    outcomes.push(await outcomeOf(read));
  }
  for (const auth of ["{ broken " + KEY, `[${JSON.stringify(KEY)}]`]) {
    const { read } = await setup({ auth });
    outcomes.push(await outcomeOf(read));
  }
  const { read: overridden } = await override(`http://example.com/${KEY}`, GOOD_AUTH);
  outcomes.push(await outcomeOf(overridden));
  const printed = logs.flatMap((log) => log.mock.calls.flat().map(String));
  for (const spy of logs) spy.mockRestore();
  expect(outcomes.join("\n")).not.toContain(KEY);
  expect(outcomes.join("\n")).not.toContain(OTHER_TOKEN);
  expect(printed.join("\n")).not.toContain(KEY);
});

test("while Bun's fetch tracing would print the headers, the key is not sent", async () => {
  for (const value of ["curl", "1", "true", "headers"]) {
    const { read, calls } = await setup({ env: { BUN_CONFIG_VERBOSE_FETCH: value } });
    await expect(read()).rejects.toThrow("opencode go usage is not sent while fetch tracing is on");
    expect(calls).toHaveLength(0);
  }
  for (const value of [undefined, "", "0", "false"]) {
    const { read, calls } = await setup({ env: { BUN_CONFIG_VERBOSE_FETCH: value } });
    expect(await read()).not.toBeNull();
    expect(calls).toHaveLength(1);
  }
  // 送るものが無いときは、トレースの有無に関わらず何も出ない。
  const { read, calls } = await setup({ auth: null, env: { BUN_CONFIG_VERBOSE_FETCH: "curl" } });
  expect(await read()).toBeNull();
  expect(calls).toHaveLength(0);
});

test("a real request to a loopback server carries the bare key and stops at a redirect", async () => {
  const seen: { path: string; authorization: string | null }[] = [];
  let respond = (path: string): Response =>
    path === "/inference/go/v1/usage"
      ? new Response(null, { status: 302, headers: { Location: "/inference/go/v1/elsewhere" } })
      : Response.json(BOTH);
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const path = new URL(request.url).pathname;
      seen.push({ path, authorization: request.headers.get("authorization") });
      return respond(path);
    },
  });
  try {
    const directory = await tempDirectory();
    const authPath = join(directory, "auth.json");
    await writeFile(authPath, authFile({ type: "api", key: KEY }));
    const read = createOpencodeGoUsageReader({
      env: {
        HWC_OPENCODE_USAGE_URL: new URL("/inference/go/v1/usage", server.url).href,
        HWC_OPENCODE_AUTH: authPath,
      },
    });
    await expect(read()).rejects.toThrow("HTTP 302");
    expect(seen).toEqual([{ path: "/inference/go/v1/usage", authorization: KEY }]);
    respond = () => Response.json(BOTH);
    expect(await read()).toEqual(parseOpencodeGoUsage(BOTH));
    expect(seen.at(-1)).toEqual({ path: "/inference/go/v1/usage", authorization: KEY });
  } finally {
    await server.stop(true);
  }
});

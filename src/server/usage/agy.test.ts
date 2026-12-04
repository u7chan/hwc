import { afterEach, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgyUsageReader, parseAgyUsage } from "./agy";
import type { UsageCommand, UsageCommandResult } from "./process";

type Bucket = Record<string, unknown>;

// 実機の `/usage` の形を写す（値は架空）。name と description は自由文で、読まない。
const bucket = (
  id: string,
  window: unknown,
  remaining: unknown,
  resetTime: unknown = "2026-12-08T10:13:39Z",
): Bucket => ({
  id,
  name: `Acme secret ${id}`,
  description: "user@example.com",
  window,
  remaining_fraction: remaining,
  reset_time: resetTime,
});

const usage = (...groups: Bucket[][]) =>
  JSON.stringify({
    conversation_id: "",
    status: "SUCCESS",
    response: "acme-secret-skill\tuser@example.com",
    command: {
      name: "usage",
      data: {
        description: "acme-secret-description",
        groups: groups.map((buckets) => ({ name: "acme-secret-group", buckets })),
      },
    },
  });

const EPOCH = "1970-01-01T00:00:00Z";
const GEMINI_5H = bucket("gemini-5h", "5h", 0.75, "2026-12-04T09:05:12Z");
const GEMINI_WEEKLY = bucket("gemini-weekly", "weekly", 0.25, "2026-12-08T10:13:39Z");
const ONLY_GEMINI = usage([GEMINI_WEEKLY, GEMINI_5H]);

test("only the gemini buckets are read, and 3p buckets with an epoch reset are left out", () => {
  const windows = parseAgyUsage(
    usage([
      GEMINI_WEEKLY,
      GEMINI_5H,
      bucket("3p-weekly", "weekly", 0, EPOCH),
      bucket("3p-5h", "5h", 0, EPOCH),
    ]),
  );
  expect(windows).toEqual({
    fiveHour: { kind: "limited", percent: 25, resetsAt: Date.UTC(2026, 11, 4, 9, 5, 12) },
    week: { kind: "limited", percent: 75, resetsAt: Date.UTC(2026, 11, 8, 10, 13, 39) },
  });
});

test("buckets are found in any group, and what the CLI wrote in free text is not kept", () => {
  const windows = parseAgyUsage(usage([GEMINI_5H], [GEMINI_WEEKLY]));
  expect(windows).toMatchObject({ fiveHour: { percent: 25 }, week: { percent: 75 } });
  expect(JSON.stringify(windows)).not.toMatch(/secret|example\.com/);
});

test("the percent is the used share, kept within 0 to 100 with its fraction", () => {
  const percentOf = (remaining: unknown) =>
    parseAgyUsage(usage([bucket("gemini-5h", "5h", remaining), GEMINI_WEEKLY])).fiveHour;
  expect(percentOf(0)).toMatchObject({ percent: 100 });
  expect(percentOf(1)).toMatchObject({ percent: 0 });
  expect(percentOf(0.5)).toMatchObject({ percent: 50 });
  expect(percentOf(0.225)).toMatchObject({ percent: 77.5 });
  // 1 - 0.9 と 1 - 0.77 は 2 進数で割り切れず、そのままだと client の切り捨てで 1 ずれる。
  expect(percentOf(0.9)).toMatchObject({ percent: 10 });
  expect(percentOf(0.77)).toMatchObject({ percent: 23 });
  expect(percentOf(-0.5)).toMatchObject({ percent: 100 });
  expect(percentOf(1.5)).toMatchObject({ percent: 0 });
});

test("a difference that is not float noise is kept, so a nearly used up window is not shown as full", () => {
  const percentOf = (remaining: number) =>
    parseAgyUsage(usage([bucket("gemini-5h", "5h", remaining), GEMINI_WEEKLY])).fiveHour;
  const almostFull = percentOf(4e-9);
  const almostEmpty = percentOf(1 - 4e-9);
  if (almostFull.kind !== "limited" || almostEmpty.kind !== "limited") throw new Error("limited");
  expect(almostFull.percent).toBeGreaterThan(99.99);
  expect(almostFull.percent).toBeLessThan(100);
  expect(almostEmpty.percent).toBeGreaterThan(0);
  expect(almostEmpty.percent).toBeLessThan(0.01);
  const windows = parseAgyUsage(
    usage([
      bucket("gemini-pro-5h", "5h", 0.500000002, "2026-12-04T05:00:00Z"),
      bucket("gemini-flash-5h", "5h", 0.499999998, "2026-12-04T06:00:00Z"),
      GEMINI_WEEKLY,
    ]),
  );
  expect(windows.fiveHour).toMatchObject({ resetsAt: Date.UTC(2026, 11, 4, 6) });
});

test("with several buckets in a window, the most used one gives both the percent and the reset", () => {
  const windows = parseAgyUsage(
    usage([
      bucket("gemini-5h", "5h", 0.5, "2026-12-04T05:00:00Z"),
      bucket("gemini-pro-5h", "5h", 0.1, "2026-12-04T07:00:00Z"),
      bucket("gemini-flash-5h", "5h", 0.9, "2026-12-04T06:00:00Z"),
      GEMINI_WEEKLY,
    ]),
  );
  expect(windows.fiveHour).toEqual({
    kind: "limited",
    percent: 90,
    resetsAt: Date.UTC(2026, 11, 4, 7),
  });
});

test("a bucket that cannot be read is skipped while another one in its window can be", () => {
  const windows = parseAgyUsage(
    usage([
      bucket("gemini-pro-5h", "5h", undefined, "2026-12-04T09:00:00Z"),
      bucket("gemini-flash-5h", "5h", "0.2", "2026-12-04T09:00:00Z"),
      bucket("gemini-5h", "5h", 0.6, "2026-12-04T08:00:00Z"),
      GEMINI_WEEKLY,
    ]),
  );
  expect(windows.fiveHour).toEqual({
    kind: "limited",
    percent: 40,
    resetsAt: Date.UTC(2026, 11, 4, 8),
  });
});

test("a group whose buckets cannot be read fails, even when another group holds a readable window", () => {
  const entry = bucket("gemini-5h", "5h", 0.75);
  for (const buckets of [{ entry }, "gemini-5h", null, 3, undefined]) {
    expect(() =>
      parseAgyUsage(
        JSON.stringify({
          command: {
            data: { groups: [{ buckets: [GEMINI_WEEKLY] }, { name: "Gemini 5h", buckets }] },
          },
        }),
      ),
    ).toThrow();
  }
  for (const group of [null, "gemini-5h", 3, [GEMINI_5H], { name: "no buckets" }]) {
    expect(() =>
      parseAgyUsage(
        JSON.stringify({ command: { data: { groups: [{ buckets: [GEMINI_WEEKLY] }, group] } } }),
      ),
    ).toThrow();
  }
});

test("a window whose buckets all lack a readable remaining fraction fails instead of being unlimited", () => {
  for (const remaining of [undefined, null, "0.5", Number.NaN, {}, [0.5]]) {
    expect(() =>
      parseAgyUsage(usage([bucket("gemini-5h", "5h", remaining), GEMINI_WEEKLY])),
    ).toThrow();
    expect(() =>
      parseAgyUsage(usage([GEMINI_5H, bucket("gemini-weekly", "weekly", remaining)])),
    ).toThrow();
  }
  // JSON は無限大を持たないが、1e999 は JSON.parse が Infinity にする。
  expect(() => parseAgyUsage(usage([GEMINI_5H, GEMINI_WEEKLY]).replace("0.75", "1e999"))).toThrow();
});

test("a window that has no bucket at all is unlimited, and no window at all is a failure", () => {
  expect(parseAgyUsage(usage([GEMINI_WEEKLY]))).toMatchObject({
    fiveHour: { kind: "unlimited" },
    week: { kind: "limited", percent: 75 },
  });
  expect(parseAgyUsage(usage([GEMINI_5H]))).toMatchObject({
    fiveHour: { kind: "limited", percent: 25 },
    week: { kind: "unlimited" },
  });
  for (const text of [
    usage([]),
    usage(),
    usage([bucket("3p-5h", "5h", 0.5, EPOCH), bucket("3p-weekly", "weekly", 0.5, EPOCH)]),
  ]) {
    expect(() => parseAgyUsage(text)).toThrow();
  }
});

test("a known window id whose window label is missing or unknown fails the whole response", () => {
  for (const window of [undefined, null, "", "daily", "5H", 5]) {
    expect(() => parseAgyUsage(usage([GEMINI_WEEKLY, bucket("gemini-5h", window, 0.5)]))).toThrow();
    expect(() => parseAgyUsage(usage([GEMINI_5H, bucket("gemini-weekly", window, 0.5)]))).toThrow();
  }
});

test("another gemini id with a window that is not 5h or weekly is dropped", () => {
  for (const window of [undefined, "daily", "monthly", 5]) {
    expect(
      parseAgyUsage(usage([GEMINI_5H, GEMINI_WEEKLY, bucket("gemini-daily", window, 0)])),
    ).toEqual(parseAgyUsage(ONLY_GEMINI));
  }
});

test("a bucket is a gemini bucket only by an id that starts with gemini-", () => {
  const extra = [
    bucket("Gemini-5h", "5h", 0),
    bucket("not-gemini-5h", "5h", 0),
    bucket("3p-5h", "5h", 0, EPOCH),
    { window: "5h", remaining_fraction: 0 },
    bucket("", "5h", 0),
    "gemini-5h",
    null,
  ] as Bucket[];
  expect(parseAgyUsage(usage([GEMINI_5H, GEMINI_WEEKLY, ...extra]))).toEqual(
    parseAgyUsage(ONLY_GEMINI),
  );
});

test("a reset time that is epoch or not an ISO 8601 date keeps the window with an unknown reset", () => {
  for (const resetTime of [
    EPOCH,
    "1970-01-01T00:00:00.000+00:00",
    "tomorrow",
    "",
    "2026-12-04",
    "2026-02-30T00:00:00Z",
    "2026-12-04T25:00:00Z",
    "2026-12-04 09:05:12",
    null,
    1_796_000_000,
  ]) {
    expect(
      parseAgyUsage(usage([bucket("gemini-5h", "5h", 0.75, resetTime), GEMINI_WEEKLY])).fiveHour,
    ).toEqual({ kind: "limited", percent: 25, resetsAt: null });
  }
  const { reset_time: _, ...withoutReset } = bucket("gemini-5h", "5h", 0.75);
  expect(parseAgyUsage(usage([withoutReset, GEMINI_WEEKLY])).fiveHour).toEqual({
    kind: "limited",
    percent: 25,
    resetsAt: null,
  });
});

test("a reset time is read with fractions and with a numeric offset", () => {
  const at = (resetTime: string) =>
    parseAgyUsage(usage([bucket("gemini-5h", "5h", 0.75, resetTime), GEMINI_WEEKLY])).fiveHour;
  expect(at("2026-12-04T09:05:12.250Z")).toMatchObject({
    resetsAt: Date.UTC(2026, 11, 4, 9, 5, 12, 250),
  });
  expect(at("2026-12-04T18:05:12+09:00")).toMatchObject({
    resetsAt: Date.UTC(2026, 11, 4, 9, 5, 12),
  });
});

test("output that is not the usage JSON is a failure, never an empty list", () => {
  for (const text of [
    "",
    "not json",
    "null",
    "[]",
    JSON.stringify({}),
    JSON.stringify({ command: null }),
    JSON.stringify({ command: { data: {} } }),
    JSON.stringify({ command: { data: { groups: {} } } }),
    JSON.stringify({ command: { data: { groups: [] } } }),
    JSON.stringify({ command: { data: { groups: [{ name: "x" }, "y", null] } } }),
    JSON.stringify({ response: "gemini-5h\t25%\tgemini-weekly\t75%" }),
  ]) {
    expect(() => parseAgyUsage(text)).toThrow();
  }
});

const SIGN_IN = "⠋ Fetching available models...\nPlease sign in to view available models.\n";
const done = (
  stdout: string,
  exitCode: number | null = 0,
  stderr: string = "",
): UsageCommandResult => ({ exitCode, stdout, stderr });
const MODELS_OK = done("beam-small-low\tDemo beam-small-low\n", 0, "Fetching available models...");

let roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots = [];
});
async function tempDirectory() {
  const root = await mkdtemp(join(tmpdir(), "hwc-agy-usage-"));
  roots.push(root);
  return root;
}

async function withEnv<T>(env: Record<string, string | undefined>, run: () => Promise<T>) {
  const before: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    before[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function readWith(responses: UsageCommandResult[], options: { seen?: UsageCommand[] } = {}) {
  const stateRoot = await tempDirectory();
  const seen = options.seen ?? [];
  const queue = [...responses];
  const reader = createAgyUsageReader({
    stateRoot,
    run: async (spec) => {
      seen.push(spec);
      const next = queue.shift();
      if (next === undefined) throw new Error("unexpected command");
      return next;
    },
  });
  return { read: reader, seen, stateRoot };
}

test("the connection is decided first, and /usage is asked only after agy models succeeds", async () => {
  const { read, seen } = await readWith([MODELS_OK, done(ONLY_GEMINI)]);
  expect(await read()).toEqual({
    fiveHour: { kind: "limited", percent: 25, resetsAt: Date.UTC(2026, 11, 4, 9, 5, 12) },
    week: { kind: "limited", percent: 75, resetsAt: Date.UTC(2026, 11, 8, 10, 13, 39) },
  });
  expect(seen.map((spec) => [spec.command, ...spec.args])).toEqual([
    ["agy", "models"],
    ["agy", "-p", "/usage", "--output-format", "json"],
  ]);
});

test("an account that is not signed in is not listed, and /usage is never started", async () => {
  const { read, seen } = await readWith([done("", 1, SIGN_IN)]);
  expect(await read()).toBeNull();
  expect(seen).toHaveLength(1);
});

test("a models failure that is not the sign-in message fails, and /usage is never started", async () => {
  for (const failed of [
    done("", 1, "Error: network unreachable"),
    done("", 1, ""),
    done("", 2, SIGN_IN),
    done("", null, SIGN_IN),
    done(SIGN_IN, 1, ""),
  ]) {
    const { read, seen } = await readWith([failed]);
    await expect(read()).rejects.toThrow();
    expect(seen).toHaveLength(1);
  }
});

test("a command that cannot start or runs out of time fails, and /usage is never started", async () => {
  for (const reason of ["usage command could not start", "usage command deadline exceeded"]) {
    const stateRoot = await tempDirectory();
    const seen: UsageCommand[] = [];
    const read = createAgyUsageReader({
      stateRoot,
      run: async (spec) => {
        seen.push(spec);
        throw new Error(reason);
      },
    });
    await expect(read()).rejects.toThrow(reason);
    expect(seen).toHaveLength(1);
  }
});

test("a /usage that fails or cannot be read is a failure", async () => {
  for (const second of [
    done(ONLY_GEMINI, 1),
    done(ONLY_GEMINI, null),
    done("not json"),
    done(JSON.stringify({ command: { data: { groups: [] } } })),
    done(usage([bucket("gemini-5h", "5h", undefined), GEMINI_WEEKLY])),
  ]) {
    const { read } = await readWith([MODELS_OK, second]);
    await expect(read()).rejects.toThrow();
  }
});

test("what the CLI printed is in neither the result nor the error", async () => {
  const leaked = "acme-secret-skill user@example.com";
  const ok = await readWith([MODELS_OK, done(ONLY_GEMINI)]);
  expect(JSON.stringify(await ok.read())).not.toMatch(/secret|example\.com/);
  for (const responses of [
    [done("", 1, `${SIGN_IN}${leaked}`)],
    [done("", 1, leaked)],
    [MODELS_OK, done(leaked)],
    [MODELS_OK, done(JSON.stringify({ response: leaked }))],
    [MODELS_OK, done(usage([bucket("gemini-5h", "5h", undefined), GEMINI_WEEKLY]))],
    [MODELS_OK, done(usage([GEMINI_WEEKLY, bucket("gemini-5h", "soon", 0.5)]))],
  ]) {
    const { read } = await readWith(responses);
    const outcome = await read().then(
      (windows) => JSON.stringify(windows),
      (reason: unknown) => String((reason as Error).message),
    );
    expect(outcome).not.toMatch(/secret|example\.com/);
  }
});

test("the child gets only PATH, HOME, TZ and the auto-update switch, and both commands share one deadline", async () => {
  const seen: UsageCommand[] = [];
  const { read } = await readWith([MODELS_OK, done(ONLY_GEMINI)], { seen });
  await withEnv(
    {
      PATH: "/usr/bin:/bin",
      HOME: "/home/example",
      GEMINI_API_KEY: "key-example",
      GOOGLE_API_KEY: "key-example",
      NO_COLOR: "1",
      HERDR_ENV: "1",
      TZ: "Asia/Tokyo",
    },
    read,
  );
  expect(seen).toHaveLength(2);
  for (const spec of seen) {
    expect(spec.env).toEqual({
      PATH: "/usr/bin:/bin",
      HOME: "/home/example",
      TZ: "UTC",
      AGY_CLI_DISABLE_AUTO_UPDATE: "1",
    });
  }
  expect(seen[0]?.deadline).toBe(seen[1]?.deadline ?? Number.NaN);
  expect(seen[0]?.cwd).toBe(seen[1]?.cwd ?? "");
});

test("the reader works in an empty directory under the state root and removes it afterwards", async () => {
  const seen: UsageCommand[] = [];
  const entries: string[][] = [];
  const stateRoot = await tempDirectory();
  const read = createAgyUsageReader({
    stateRoot,
    run: async (spec) => {
      seen.push(spec);
      entries.push(await readdir(spec.cwd));
      return done("", 1, SIGN_IN);
    },
  });
  await read();
  expect(seen[0]?.cwd.startsWith(`${stateRoot}/`)).toBe(true);
  expect(entries).toEqual([[]]);
  expect(await readdir(stateRoot)).toEqual([]);
});

test("a command that cannot run leaves no scratch directory and is a failure", async () => {
  const stateRoot = await tempDirectory();
  const read = createAgyUsageReader({ stateRoot, command: "hwc-no-such-agy" });
  await expect(read()).rejects.toThrow();
  expect(await readdir(stateRoot)).toEqual([]);
});

test("a real child sees only the narrowed environment and a closed stdin", async () => {
  const directory = await tempDirectory();
  const log = join(directory, "calls.log");
  const command = join(directory, "agy");
  // stdin が開いたままなら cat が終わらず、取得は期限まで返らない。
  await writeFile(
    command,
    `#!/bin/sh
cat > /dev/null
echo "ARGS $*" >> "${log}"
env | sort | sed 's/^/ENV /' >> "${log}"
case "$1" in
  models) echo "Fetching available models..." >&2 ;;
  *) printf '%s' '${ONLY_GEMINI}' ;;
esac
`,
  );
  await chmod(command, 0o700);
  const read = createAgyUsageReader({ stateRoot: join(directory, "state"), command });
  const windows = await withEnv(
    {
      GEMINI_API_KEY: "key-example",
      NO_COLOR: "1",
      HERDR_PANE_ID: "p_example",
      TZ: "Asia/Tokyo",
    },
    read,
  );
  expect(windows).toMatchObject({ fiveHour: { percent: 25 }, week: { percent: 75 } });
  const text = await readFile(log, "utf8");
  expect(text).toContain("ARGS models");
  expect(text).toContain("ARGS -p /usage --output-format json");
  expect(text).toContain("ENV TZ=UTC");
  expect(text).toContain("ENV AGY_CLI_DISABLE_AUTO_UPDATE=1");
  expect(text).not.toMatch(/GEMINI|NO_COLOR|HERDR|key-example/);
});

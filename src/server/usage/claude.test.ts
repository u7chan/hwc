import { afterEach, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UsageCommand, UsageCommandResult } from "./process";
import {
  createClaudeUsageReader,
  parseClaudeAuth,
  parseClaudeResetDate,
  parseClaudeUsage,
} from "./claude";

// 00:50:08。表示が分の精度なので、直前に表示された 12:50am と同じ分の中にある。
const NOW = Date.UTC(2026, 11, 4, 0, 50, 8);

const session = (text: string) => `Current session: ${text}`;
const week = (text: string) => `Current week (all models): ${text}`;
const usage = (...lines: string[]) => lines.join("\n");

test("both windows are read from the lines that start with their titles, and the rest of the text is dropped", () => {
  const windows = parseClaudeUsage(
    usage(
      "Last 24 hours: 41 requests across 6 sessions",
      "Last 7 days: 230 requests across 31 sessions",
      session("27% used · resets Dec 4, 2:59am (UTC)"),
      week("80% used · resets Dec 8, 8:59pm (UTC)"),
      "Top skills: acme-secret-skill, other-skill",
      "Tip: try something with user@example.com",
    ),
    NOW,
  );
  expect(windows).toEqual({
    fiveHour: { kind: "limited", percent: 27, resetsAt: Date.UTC(2026, 11, 4, 2, 59) },
    week: { kind: "limited", percent: 80, resetsAt: Date.UTC(2026, 11, 8, 20, 59) },
  });
  expect(JSON.stringify(windows)).not.toMatch(/secret|example\.com|requests/);
});

test("titles are matched without regard to case or odd whitespace", () => {
  expect(
    parseClaudeUsage(
      usage(
        "  current SESSION:  5%  used · resets Dec 4, 3am (UTC)",
        "Current week (all models): 6% used",
      ),
      NOW,
    ),
  ).toMatchObject({ fiveHour: { percent: 5 }, week: { percent: 6 } });
});

test("a line that only mentions a title, or a model-specific window, is not a window", () => {
  expect(() =>
    parseClaudeUsage(
      usage(
        session("3% used"),
        "Note: Current week (all models): 9% used",
        "Current week (Opus): 90% used",
      ),
      NOW,
    ),
  ).toThrow();
});

test("a missing line is a failure, never an unlimited window", () => {
  for (const text of [
    usage(session("27% used · resets Dec 4, 2:59am (UTC)")),
    usage(week("80% used · resets Dec 8, 8:59pm (UTC)")),
    usage(),
    usage("Total cost: $0.00", "Total duration (API): 0s", "Usage by model: none"),
  ]) {
    expect(() => parseClaudeUsage(text, NOW)).toThrow();
  }
});

test("a line whose percent cannot be read is a failure, and no value is guessed", () => {
  expect(() =>
    parseClaudeUsage(usage(session("about half · resets Dec 4, 2am (UTC)"), week("3% used")), NOW),
  ).toThrow();
  expect(() => parseClaudeUsage(usage(session("3% used"), week("")), NOW)).toThrow();
});

test("a percent that is not at the start of the line is not read from the middle of a number", () => {
  for (const text of ["1,5% used", "about 5% used", "x5% used", "5%", "5% usedish"]) {
    expect(() => parseClaudeUsage(usage(session(text), week("3% used")), NOW)).toThrow();
    expect(() => parseClaudeUsage(usage(session("3% used"), week(text)), NOW)).toThrow();
  }
});

test("the percentage stays within 0 to 100 and keeps its fraction", () => {
  expect(parseClaudeUsage(usage(session("0% used"), week("100% used")), NOW)).toMatchObject({
    fiveHour: { percent: 0 },
    week: { percent: 100 },
  });
  expect(parseClaudeUsage(usage(session("131% used"), week("27.5% used")), NOW)).toMatchObject({
    fiveHour: { percent: 100 },
    week: { percent: 27.5 },
  });
});

test("a line whose reset time cannot be read keeps the window with an unknown reset", () => {
  for (const tail of [
    "",
    " · resets sometime (UTC)",
    " · resets Dec 4, 2:59am",
    " · resets Dec 4, 13pm (UTC)",
    " · resets Dec 4, 2:59am (Not/AZone)",
  ]) {
    expect(parseClaudeUsage(usage(session(`27% used${tail}`), week("3% used")), NOW)).toEqual({
      fiveHour: { kind: "limited", percent: 27, resetsAt: null },
      week: { kind: "limited", percent: 3, resetsAt: null },
    });
  }
});

test("a reset time too far ahead for its window is a misread, and the window is kept without it", () => {
  // 5 時間枠は 5 時間 + 1 時間、週枠は 7 日 + 1 時間まで。
  expect(
    parseClaudeUsage(
      usage(
        session("1% used · resets Dec 4, 6:50am (UTC)"),
        week("1% used · resets Dec 11, 1am (UTC)"),
      ),
      NOW,
    ),
  ).toMatchObject({
    fiveHour: { resetsAt: Date.UTC(2026, 11, 4, 6, 50) },
    week: { resetsAt: Date.UTC(2026, 11, 11, 1) },
  });
  expect(
    parseClaudeUsage(
      usage(
        session("1% used · resets Dec 4, 6:51am (UTC)"),
        week("1% used · resets Dec 11, 1:51am (UTC)"),
      ),
      NOW,
    ),
  ).toMatchObject({ fiveHour: { resetsAt: null }, week: { resetsAt: null } });
});

test("a year after the date is taken as written, but only when it fits the window", () => {
  const eve = Date.UTC(2026, 11, 31, 22);
  expect(
    parseClaudeUsage(
      usage(
        session("1% used · resets Jan 1, 2027, 1am (UTC)"),
        week("1% used · resets Jan 2, 2027 at 3am (UTC)"),
      ),
      eve,
    ),
  ).toMatchObject({
    fiveHour: { resetsAt: Date.UTC(2027, 0, 1, 1) },
    week: { resetsAt: Date.UTC(2027, 0, 2, 3) },
  });
  expect(
    parseClaudeUsage(
      usage(
        session("1% used · resets Jan 1, 2027, 1am (UTC)"),
        week("1% used · resets Dec 1, 2028, 1am (UTC)"),
      ),
      eve,
    ),
  ).toMatchObject({ week: { resetsAt: null } });
});

test("a date without a year is the nearest one after now, so it crosses into the next year", () => {
  expect(parseClaudeResetDate("Jan 1, 1am", "UTC", Date.UTC(2026, 11, 31, 22))).toBe(
    Date.UTC(2027, 0, 1, 1),
  );
  expect(parseClaudeResetDate("Dec 4, 2:59am", "UTC", NOW)).toBe(Date.UTC(2026, 11, 4, 2, 59));
});

test("a fetch inside the minute that was shown does not send the reset a year ahead", () => {
  // 取得が 00:50:08 で、表示が 12:50am。読んだ 00:50 をそのまま返し、過ぎたかどうかは足元が決める。
  expect(parseClaudeResetDate("Dec 4, 12:50am", "UTC", NOW)).toBe(Date.UTC(2026, 11, 4, 0, 50));
  expect(parseClaudeResetDate("Dec 4, 12:50am", "UTC", Date.UTC(2026, 11, 4, 0, 50, 59))).toBe(
    Date.UTC(2026, 11, 4, 0, 50),
  );
  // 1 分ちょうどまでは読んだ時刻のまま。これを 1 ミリ秒でも超えたら、次の年のものとみなす。
  expect(parseClaudeResetDate("Dec 4, 12:50am", "UTC", Date.UTC(2026, 11, 4, 0, 51))).toBe(
    Date.UTC(2026, 11, 4, 0, 50),
  );
  expect(parseClaudeResetDate("Dec 4, 12:50am", "UTC", Date.UTC(2026, 11, 4, 0, 51, 0, 1))).toBe(
    Date.UTC(2027, 11, 4, 0, 50),
  );
  expect(
    parseClaudeUsage(usage(session("1% used · resets Dec 4, 12:50am (UTC)"), week("1% used")), NOW),
  ).toMatchObject({ fiveHour: { resetsAt: Date.UTC(2026, 11, 4, 0, 50) } });
});

test("the year and the time may be separated by a comma or by at", () => {
  expect(parseClaudeResetDate("Jan 2, 2027, 3am", "UTC", NOW)).toBe(Date.UTC(2027, 0, 2, 3));
  expect(parseClaudeResetDate("Jan 2, 2027 at 3am", "UTC", NOW)).toBe(Date.UTC(2027, 0, 2, 3));
  expect(parseClaudeResetDate("Dec 5 at 6:30pm", "UTC", NOW)).toBe(Date.UTC(2026, 11, 5, 18, 30));
});

test("the 12-hour clock is read around noon and midnight, with or without minutes", () => {
  const at = (text: string) => parseClaudeResetDate(`Dec 5, ${text}`, "UTC", NOW);
  expect(at("12am")).toBe(Date.UTC(2026, 11, 5, 0));
  expect(at("12:05am")).toBe(Date.UTC(2026, 11, 5, 0, 5));
  expect(at("12pm")).toBe(Date.UTC(2026, 11, 5, 12));
  expect(at("11:59pm")).toBe(Date.UTC(2026, 11, 5, 23, 59));
  expect(at("3PM")).toBe(Date.UTC(2026, 11, 5, 15));
});

test("the time is read in the time zone in parentheses", () => {
  expect(parseClaudeResetDate("Dec 4, 9:59am", "Asia/Tokyo", NOW)).toBe(
    Date.UTC(2026, 11, 4, 0, 59),
  );
  // 夏時間の切り替え（2026-03-08 の 2 時に 3 時へ進む）の前後で、オフセットが変わる。
  const march = Date.UTC(2026, 2, 7);
  expect(parseClaudeResetDate("Mar 8, 12:30am", "America/New_York", march)).toBe(
    Date.UTC(2026, 2, 8, 5, 30),
  );
  expect(parseClaudeResetDate("Mar 8, 3:30am", "America/New_York", march)).toBe(
    Date.UTC(2026, 2, 8, 7, 30),
  );
});

test("a wall-clock time that happens twice takes the nearest candidate that is still ahead", () => {
  // 2026-11-01 の 2 時に 1 時へ戻る。1:30am は 05:30Z（夏時間）と 06:30Z（標準時）の 2 回ある。
  const at = (text: string, now: number) => parseClaudeResetDate(text, "America/New_York", now);
  expect(at("Nov 1, 1:30am", Date.UTC(2026, 10, 1, 5, 0))).toBe(Date.UTC(2026, 10, 1, 5, 30));
  expect(at("Nov 1, 1:30am", Date.UTC(2026, 10, 1, 6, 0))).toBe(Date.UTC(2026, 10, 1, 6, 30));
  // 来年の夏時間の終わりは 11/7 なので、11/1 の 1:30am は 1 回だけ（夏時間）。
  expect(at("Nov 1, 1:30am", Date.UTC(2026, 10, 1, 6, 32))).toBe(Date.UTC(2027, 10, 1, 5, 30));
  expect(at("Nov 1, 2026, 1:30am", Date.UTC(2026, 10, 1, 6, 0))).toBe(Date.UTC(2026, 10, 1, 6, 30));
  expect(
    parseClaudeUsage(
      usage(
        session("1% used · resets Nov 1, 1:30am (America/New_York)"),
        week("1% used · resets Nov 6, 9am (America/New_York)"),
      ),
      Date.UTC(2026, 10, 1, 6, 0),
    ),
  ).toMatchObject({
    fiveHour: { resetsAt: Date.UTC(2026, 10, 1, 6, 30) },
    week: { resetsAt: Date.UTC(2026, 10, 6, 14) },
  });
});

test("text that is not a date of that shape is unknown rather than guessed", () => {
  for (const text of [
    "",
    "tomorrow",
    "Dec 4",
    "Dec 4, 2026",
    "December 4, 3am",
    "Dec 4, 0am",
    "Dec 4, 13pm",
    "Dec 4, 3:60am",
    "Dec 32, 3am",
    "Feb 30, 2027, 3am",
    // 夏時間で飛ぶ時刻は存在しない。
    "Mar 8, 2026, 2:30am",
  ]) {
    expect(parseClaudeResetDate(text, "America/New_York", NOW)).toBeNull();
  }
  expect(parseClaudeResetDate("Dec 4, 3am", "Not/AZone", NOW)).toBeNull();
  expect(parseClaudeResetDate("Dec 4, 3am", "", NOW)).toBeNull();
});

const auth = (body: Record<string, unknown>) => JSON.stringify(body);
const subscription = { loggedIn: true, authMethod: "claude.ai" };

test("a logged-in subscription is read, whatever the login expiry says when it cannot be read", () => {
  for (const extra of [
    {},
    { loginExpiresAt: "2026-12-17T12:09:44.831Z" },
    { loginExpiresAt: "not a date" },
    { loginExpiresAt: null },
    { loginExpiresAt: 1_900_000_000 },
  ]) {
    expect(parseClaudeAuth(auth({ ...subscription, ...extra }), NOW)).toBe("subscription");
  }
});

test("a login expiry that is not a real date-time is not read, so it never stops /usage", () => {
  for (const loginExpiresAt of [
    // Date.parse は存在しない日付を繰り上げる（2 月 30 日が 3 月 2 日になる）。
    "2026-02-30T00:00:00Z",
    "2026-02-29T00:00:00Z",
    "2026-04-31T00:00:00Z",
    "2026-13-01T00:00:00Z",
    "2026-12-04T25:00:00Z",
    "2026-12-04T00:61:00Z",
    "2026-12-04T00:00:61Z",
    "2026-12-04T00:00:00+24:00",
    "2026-12-04T00:00:00+09:60",
    "2026-12-04",
    "2026-12-04T00:00:00",
    "Dec 3, 2026",
    "",
  ]) {
    expect(parseClaudeAuth(auth({ ...subscription, loginExpiresAt }), NOW)).toBe("subscription");
  }
});

test("a login expiry is read with a UTC or numeric offset, with or without fractions", () => {
  for (const past of [
    "2026-12-04T00:50:07Z",
    "2026-12-04T00:50:07.999Z",
    "2026-12-04T09:50:07+09:00",
    "2026-12-03T19:50:07-05:00",
    "2024-02-29T00:00:00Z",
  ]) {
    expect(() => parseClaudeAuth(auth({ ...subscription, loginExpiresAt: past }), NOW)).toThrow(
      "expired",
    );
  }
  for (const ahead of [
    "2026-12-04T00:50:09Z",
    "2026-12-04T09:50:09+09:00",
    "2028-02-29T00:00:00Z",
  ]) {
    expect(parseClaudeAuth(auth({ ...subscription, loginExpiresAt: ahead }), NOW)).toBe(
      "subscription",
    );
  }
});

test("a login that is not connected, or has no subscription quota, is not listed", () => {
  expect(parseClaudeAuth(auth({ loggedIn: false }), NOW)).toBe("none");
  expect(parseClaudeAuth(auth({ loggedIn: false, authMethod: "claude.ai" }), NOW)).toBe("none");
  for (const authMethod of ["api_key", "console", "bedrock", ""]) {
    expect(parseClaudeAuth(auth({ loggedIn: true, authMethod }), NOW)).toBe("none");
  }
});

test("an auth method that cannot be read is a failure, not an API key", () => {
  for (const authMethod of [undefined, null, 3, {}]) {
    expect(() => parseClaudeAuth(auth({ loggedIn: true, authMethod }), NOW)).toThrow();
  }
});

test("a login that has expired is a failure so that the last value stays", () => {
  expect(() =>
    parseClaudeAuth(auth({ ...subscription, loginExpiresAt: "2026-12-04T00:50:07Z" }), NOW),
  ).toThrow("expired");
  expect(
    parseClaudeAuth(auth({ ...subscription, loginExpiresAt: "2026-12-04T00:50:09Z" }), NOW),
  ).toBe("subscription");
});

test("output that is not an auth status is a failure, never an unconnected account", () => {
  for (const stdout of ["", "not json", "[]", "null", "3", auth({}), auth({ loggedIn: "true" })]) {
    expect(() => parseClaudeAuth(stdout, NOW)).toThrow();
  }
});

const CONNECTED = auth({ ...subscription, loginExpiresAt: "2026-12-17T12:09:44.831Z" });
const OK_RESULT = usage(
  session("27% used · resets Dec 4, 2:59am (UTC)"),
  week("80% used · resets Dec 8, 8:59pm (UTC)"),
);
const done = (stdout: string, exitCode: number | null = 0): UsageCommandResult => ({
  exitCode,
  stdout,
  stderr: "",
});

let roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots = [];
});
async function tempDirectory() {
  const root = await mkdtemp(join(tmpdir(), "hwc-claude-usage-"));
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

async function readWith(
  responses: UsageCommandResult[],
  options: { now?: number; seen?: UsageCommand[] } = {},
) {
  const stateRoot = await tempDirectory();
  const seen = options.seen ?? [];
  const queue = [...responses];
  const reader = createClaudeUsageReader({
    stateRoot,
    now: () => options.now ?? NOW,
    run: async (spec) => {
      seen.push(spec);
      const next = queue.shift();
      if (next === undefined) throw new Error("unexpected command");
      return next;
    },
  });
  return { read: reader, seen, stateRoot };
}

test("the connection is decided first, and /usage is asked only for a connected subscription", async () => {
  const { read, seen } = await readWith([
    done(CONNECTED),
    done(JSON.stringify({ result: OK_RESULT })),
  ]);
  expect(await read()).toEqual({
    fiveHour: { kind: "limited", percent: 27, resetsAt: Date.UTC(2026, 11, 4, 2, 59) },
    week: { kind: "limited", percent: 80, resetsAt: Date.UTC(2026, 11, 8, 20, 59) },
  });
  expect(seen.map((spec) => [spec.command, ...spec.args])).toEqual([
    ["claude", "auth", "status", "--json"],
    [
      "claude",
      "--safe-mode",
      "-p",
      "/usage",
      "--output-format",
      "json",
      "--no-session-persistence",
    ],
  ]);
});

test("an account that is not connected, or has no quota, is not listed and /usage is never asked", async () => {
  for (const body of [auth({ loggedIn: false }), auth({ loggedIn: true, authMethod: "api_key" })]) {
    const { read, seen } = await readWith([done(body)]);
    expect(await read()).toBeNull();
    expect(seen).toHaveLength(1);
  }
});

test("an auth status that exits non-zero is still read, because a missing login does", async () => {
  const { read, seen } = await readWith([done(auth({ loggedIn: false }), 1)]);
  expect(await read()).toBeNull();
  expect(seen).toHaveLength(1);
});

test("an expired login or an unreadable auth status fails without asking /usage", async () => {
  for (const stdout of [
    auth({ ...subscription, loginExpiresAt: "2026-12-03T00:00:00Z" }),
    "not json",
    auth({ loggedIn: true }),
  ]) {
    const { read, seen } = await readWith([done(stdout)]);
    await expect(read()).rejects.toThrow();
    expect(seen).toHaveLength(1);
  }
});

test("a /usage that fails, or does not hold the two lines, is a failure", async () => {
  for (const second of [
    done(JSON.stringify({ result: OK_RESULT }), 1),
    done(JSON.stringify({ result: OK_RESULT }), null),
    done("not json"),
    done(JSON.stringify({ result: 3 })),
    done(JSON.stringify({})),
    done(JSON.stringify({ result: session("27% used") })),
    done(JSON.stringify({ result: "Total cost: $0.00" })),
  ]) {
    const { read } = await readWith([done(CONNECTED), second]);
    await expect(read()).rejects.toThrow();
  }
});

test("what the CLI printed is in neither the result nor the error", async () => {
  const body = usage(session("27% used"), "Top skills: acme-secret-skill", "user@example.com");
  const ok = await readWith([done(CONNECTED), done(JSON.stringify({ result: body }))]);
  await expect(ok.read()).rejects.toThrow();
  for (const second of [
    done(JSON.stringify({ result: "Top skills: acme-secret-skill user@example.com" })),
    done("acme-secret-skill user@example.com"),
  ]) {
    const { read } = await readWith([done(CONNECTED), second]);
    const error = await read().then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(Error);
    expect(String((error as Error).message)).not.toMatch(/secret|example\.com/);
  }
  const badAuth = await readWith([done("acme-secret-skill user@example.com")]);
  const error = await badAuth.read().then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(String((error as Error).message)).not.toMatch(/secret|example\.com/);
});

test("the child gets only PATH, HOME, TZ and the config directory, and both commands share one deadline", async () => {
  const seen: UsageCommand[] = [];
  const { read } = await readWith([done(CONNECTED), done(JSON.stringify({ result: OK_RESULT }))], {
    seen,
  });
  await withEnv(
    {
      PATH: "/usr/bin:/bin",
      HOME: "/home/example",
      CLAUDE_CONFIG_DIR: "/home/example/claude-config",
      ANTHROPIC_API_KEY: "sk-example",
      ANTHROPIC_AUTH_TOKEN: "token-example",
      CLAUDE_CODE_OAUTH_TOKEN: "oauth-example",
      HERDR_ENV: "1",
      TZ: "Asia/Tokyo",
    },
    read,
  );
  for (const spec of seen) {
    expect(spec.env).toEqual({
      PATH: "/usr/bin:/bin",
      HOME: "/home/example",
      TZ: "UTC",
      CLAUDE_CONFIG_DIR: "/home/example/claude-config",
    });
  }
  expect(seen[0]?.deadline).toBe(seen[1]?.deadline ?? Number.NaN);
  expect(seen[0]?.cwd).toBe(seen[1]?.cwd ?? "");
});

test("the config directory is passed only when it is set", async () => {
  const seen: UsageCommand[] = [];
  const { read } = await readWith([done(auth({ loggedIn: false }))], { seen });
  await withEnv({ PATH: "/usr/bin", HOME: "/home/example", CLAUDE_CONFIG_DIR: undefined }, read);
  expect(Object.keys(seen[0]?.env ?? {}).toSorted()).toEqual(["HOME", "PATH", "TZ"]);
});

test("the reader works in an empty directory under the state root and removes it afterwards", async () => {
  const seen: UsageCommand[] = [];
  const entries: string[][] = [];
  const stateRoot = await tempDirectory();
  const read = createClaudeUsageReader({
    stateRoot,
    now: () => NOW,
    run: async (spec) => {
      seen.push(spec);
      entries.push(await readdir(spec.cwd));
      return done(auth({ loggedIn: false }));
    },
  });
  await read();
  expect(seen[0]?.cwd.startsWith(`${stateRoot}/`)).toBe(true);
  expect(entries).toEqual([[]]);
  expect(await readdir(stateRoot)).toEqual([]);
});

test("a command that cannot run leaves no scratch directory and is a failure", async () => {
  const stateRoot = await tempDirectory();
  const read = createClaudeUsageReader({
    stateRoot,
    command: "hwc-no-such-claude",
    now: () => NOW,
  });
  await expect(read()).rejects.toThrow();
  expect(await readdir(stateRoot)).toEqual([]);
});

test("a real child sees only the narrowed environment and a closed stdin", async () => {
  const directory = await tempDirectory();
  const log = join(directory, "calls.log");
  const command = join(directory, "claude");
  // stdin が開いたままなら cat が終わらず、取得は期限まで返らない。
  await writeFile(
    command,
    `#!/bin/sh
cat > /dev/null
echo "ARGS $*" >> "${log}"
env | sort | sed 's/^/ENV /' >> "${log}"
case "$1" in
  auth) echo '${CONNECTED}' ;;
  *) printf '%s' '${JSON.stringify({ result: OK_RESULT })}' ;;
esac
`,
  );
  await chmod(command, 0o700);
  const read = createClaudeUsageReader({
    stateRoot: join(directory, "state"),
    command,
    now: () => NOW,
  });
  const windows = await withEnv(
    {
      ANTHROPIC_API_KEY: "sk-example",
      CLAUDE_CODE_OAUTH_TOKEN: "oauth-example",
      HERDR_PANE_ID: "p_example",
      TZ: "Asia/Tokyo",
    },
    read,
  );
  expect(windows).toMatchObject({ fiveHour: { percent: 27 }, week: { percent: 80 } });
  const text = await readFile(log, "utf8");
  expect(text).toContain("ARGS auth status --json");
  expect(text).toContain(
    "ARGS --safe-mode -p /usage --output-format json --no-session-persistence",
  );
  expect(text).toContain("ENV TZ=UTC");
  expect(text).not.toMatch(/ANTHROPIC|OAUTH|HERDR|sk-example/);
});

import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CodexReader, CodexRequest } from "../codex";
import { createCodexUsageReader, parseCodexAccount, parseCodexRateLimits } from "./codex";

const chatgpt = { account: { type: "chatgpt", email: "user@example.com", planType: "plus" } };
const window = (minutes: number | null, percent = 28, resetsAt: number | null = 1_900_000_000) => ({
  usedPercent: percent,
  windowDurationMins: minutes,
  resetsAt,
});

test("a subscription account is read, and an account without quota is not listed", () => {
  expect(parseCodexAccount({ ...chatgpt, requiresOpenaiAuth: true })).toBe("subscription");
  for (const account of [
    null,
    undefined,
    { type: "apiKey" },
    { type: "amazonBedrock" },
    { type: "gcp" },
  ]) {
    expect(parseCodexAccount({ account, requiresOpenaiAuth: true })).toBe("none");
  }
  expect(parseCodexAccount({ requiresOpenaiAuth: false })).toBe("none");
});

test("a broken account response is a failure, not an unauthenticated account", () => {
  for (const response of [
    {},
    null,
    "x",
    { account: null },
    { account: null, requiresOpenaiAuth: "yes" },
    { account: {}, requiresOpenaiAuth: true },
    { account: { type: 3 }, requiresOpenaiAuth: true },
    { account: { type: "somethingNew" }, requiresOpenaiAuth: true },
  ]) {
    expect(() => parseCodexAccount(response)).toThrow();
  }
});

test("a weekly-only account has no 5-hour window, whichever slot Codex puts it in", () => {
  const weekly = { kind: "limited" as const, percent: 28, resetsAt: 1_900_000_000_000 };
  expect(
    parseCodexRateLimits({ rateLimits: { primary: window(10_080), secondary: null } }),
  ).toEqual({ fiveHour: { kind: "unlimited" }, week: weekly });
  expect(
    parseCodexRateLimits({ rateLimits: { primary: null, secondary: window(10_080) } }),
  ).toEqual({ fiveHour: { kind: "unlimited" }, week: weekly });
});

test("both windows are told apart by their length", () => {
  expect(
    parseCodexRateLimits({
      rateLimits: { primary: window(300, 62, 1_900_000_100), secondary: window(10_080, 9) },
    }),
  ).toEqual({
    fiveHour: { kind: "limited", percent: 62, resetsAt: 1_900_000_100_000 },
    week: { kind: "limited", percent: 9, resetsAt: 1_900_000_000_000 },
  });
  expect(
    parseCodexRateLimits({ rateLimits: { primary: window(360), secondary: window(11_520) } }),
  ).toMatchObject({ fiveHour: { kind: "limited" }, week: { kind: "limited" } });
});

test("a window of another length is ignored while the others are kept", () => {
  expect(
    parseCodexRateLimits({ rateLimits: { primary: window(43_200), secondary: window(10_080) } }),
  ).toMatchObject({ fiveHour: { kind: "unlimited" }, week: { kind: "limited", percent: 28 } });
});

test("the reset time is converted from seconds, and a missing one is unknown rather than invented", () => {
  expect(
    parseCodexRateLimits({
      rateLimits: { primary: window(300, 10, 1_800_000_000), secondary: null },
    }),
  ).toMatchObject({ fiveHour: { resetsAt: 1_800_000_000_000 } });
  expect(
    parseCodexRateLimits({ rateLimits: { primary: window(300, 10, null), secondary: null } }),
  ).toMatchObject({ fiveHour: { kind: "limited", resetsAt: null } });
});

test("the percentage stays within 0 to 100", () => {
  expect(
    parseCodexRateLimits({
      rateLimits: { primary: window(300, 140), secondary: window(10_080, -3) },
    }),
  ).toMatchObject({ fiveHour: { percent: 100 }, week: { percent: 0 } });
});

test("a response with nothing to show, or a window that cannot be read, is a failure", () => {
  for (const rateLimits of [
    { primary: null, secondary: null },
    {},
    { primary: window(43_200), secondary: null },
    // 窓はあるのに期間を読めない。枠が無いとは言えない。
    { primary: window(null), secondary: window(10_080) },
    { primary: { usedPercent: "many", windowDurationMins: 300, resetsAt: 1 }, secondary: null },
    { primary: "oops", secondary: null },
    // 同じ種類の窓が 2 つ。どちらを出すか決められない。
    { primary: window(10_080), secondary: window(10_080, 50) },
  ]) {
    expect(() => parseCodexRateLimits({ rateLimits })).toThrow();
  }
  expect(() => parseCodexRateLimits({})).toThrow();
  expect(() => parseCodexRateLimits(null)).toThrow();
});

function reader(responses: Record<string, unknown>, calls: string[] = []) {
  const read: CodexReader = async (_directory, run) => {
    const request: CodexRequest = async (method, params) => {
      calls.push(`${method} ${JSON.stringify(params)}`);
      const response = responses[method];
      if (response instanceof Error) throw response;
      return response;
    };
    return run(request);
  };
  return read;
}

async function withRoot<T>(run: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), "hwc-usage-"));
  try {
    return await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("the account is asked first without refreshing its token, and the limits only for a subscription", async () => {
  const calls: string[] = [];
  await withRoot(async (stateRoot) => {
    const windows = await createCodexUsageReader({
      stateRoot,
      read: reader(
        {
          "account/read": { ...chatgpt, requiresOpenaiAuth: true },
          "account/rateLimits/read": { rateLimits: { primary: window(10_080), secondary: null } },
        },
        calls,
      ),
    })();
    expect(windows?.week).toMatchObject({ kind: "limited", percent: 28 });
  });
  expect(calls).toEqual([
    'account/read {"refreshToken":false}',
    'account/rateLimits/read {"excludeResetCreditDetails":true}',
  ]);
});

test("an account without a subscription is not listed and its limits are never asked for", async () => {
  const calls: string[] = [];
  await withRoot(async (stateRoot) => {
    const windows = await createCodexUsageReader({
      stateRoot,
      read: reader({ "account/read": { account: null, requiresOpenaiAuth: true } }, calls),
    })();
    expect(windows).toBeNull();
  });
  expect(calls).toHaveLength(1);
});

test("an RPC error is a failure, whatever the cause", async () => {
  await withRoot(async (stateRoot) => {
    await expect(
      createCodexUsageReader({
        stateRoot,
        read: reader({
          "account/read": { ...chatgpt, requiresOpenaiAuth: true },
          "account/rateLimits/read": new Error("codex request failed"),
        }),
      })(),
    ).rejects.toThrow();
  });
});

test("the reader works in an empty directory under the state root and removes it afterwards", async () => {
  await withRoot(async (stateRoot) => {
    let seen: { directory: string | undefined; entries: string[] } | null = null;
    const read: CodexReader = async (directory, run) => {
      seen = { directory, entries: await readdir(directory ?? "") };
      return run(async () => ({ account: null, requiresOpenaiAuth: true }));
    };
    await createCodexUsageReader({ stateRoot, read })();
    expect(seen).not.toBeNull();
    const { directory, entries } = seen as unknown as { directory: string; entries: string[] };
    expect(directory.startsWith(`${stateRoot}/`)).toBe(true);
    expect(entries).toEqual([]);
    expect(await readdir(stateRoot)).toEqual([]);
  });
});

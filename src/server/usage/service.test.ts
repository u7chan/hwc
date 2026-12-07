import { expect, test } from "bun:test";
import type { AgentInstalls } from "../../shared/agents";
import { DEFAULT_USAGE_PROVIDERS, type UsageProviders } from "../../shared/usage-providers";
import {
  AUTO_INTERVAL_MS,
  MANUAL_INTERVAL_MS,
  createUsageService,
  type UsageWindows,
} from "./service";

const WINDOWS: UsageWindows = {
  fiveHour: { kind: "unlimited" },
  week: { kind: "limited", percent: 28, resetsAt: 1_900_000_000_000 },
};

const INSTALLED: AgentInstalls = { pi: true, claude: true, codex: true, opencode: true, agy: true };

function setup(options: { readers?: Parameters<typeof createUsageService>[0]["readers"] } = {}) {
  let wall = 1_000;
  let mono = 0;
  let enabled: UsageProviders = DEFAULT_USAGE_PROVIDERS;
  let installed: AgentInstalls = INSTALLED;
  let changes = 0;
  const codex = options.readers?.codex ?? (async () => WINDOWS);
  const service = createUsageService({
    readers: { codex, ...options.readers },
    enabled: () => enabled,
    installed: () => installed,
    onChange: () => {
      changes += 1;
    },
    now: () => wall,
    tick: () => mono,
  });
  return {
    service,
    advance: (ms: number) => {
      wall += ms;
      mono += ms;
    },
    setEnabled: (next: UsageProviders) => {
      enabled = next;
    },
    setInstalled: (next: AgentInstalls) => {
      installed = next;
    },
    changes: () => changes,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("a successful read is listed with the time it was read, and announced once", async () => {
  const t = setup();
  t.service.refresh("auto");
  await settle();
  expect(t.service.get()).toEqual([
    { agent: "codex", failed: false, reading: { ...WINDOWS, fetchedAt: 1_000 } },
  ]);
  expect(t.changes()).toBe(1);
});

test("a provider that has never been read and fails is listed with no value", async () => {
  const t = setup({ readers: { codex: async () => Promise.reject(new Error("down")) } });
  t.service.refresh("auto");
  await settle();
  expect(t.service.get()).toEqual([{ agent: "codex", failed: true, reading: null }]);
});

test("a failure after a success keeps the last value and its time", async () => {
  let fail = false;
  const t = setup({
    readers: { codex: async () => (fail ? Promise.reject(new Error("down")) : WINDOWS) },
  });
  t.service.refresh("auto");
  await settle();
  t.advance(2 * 60_000);
  fail = true;
  t.service.refresh("manual");
  await settle();
  expect(t.service.get()).toEqual([
    { agent: "codex", failed: true, reading: { ...WINDOWS, fetchedAt: 1_000 } },
  ]);
  // 次の成功で、失敗の印は消えて取得時刻が進む。
  t.advance(MANUAL_INTERVAL_MS);
  fail = false;
  t.service.refresh("manual");
  await settle();
  expect(t.service.get()).toEqual([
    {
      agent: "codex",
      failed: false,
      reading: { ...WINDOWS, fetchedAt: 1_000 + 2 * 60_000 + MANUAL_INTERVAL_MS },
    },
  ]);
});

test("automatic reads wait 15 minutes and manual reads wait 60 seconds, from the same attempt", async () => {
  let reads = 0;
  const t = setup({
    readers: {
      codex: async () => {
        reads += 1;
        return WINDOWS;
      },
    },
  });
  t.service.refresh("auto");
  await settle();
  t.advance(MANUAL_INTERVAL_MS - 1);
  t.service.refresh("manual");
  await settle();
  expect(reads).toBe(1);
  t.advance(1);
  t.service.refresh("manual");
  await settle();
  expect(reads).toBe(2);
  // 手動の取得も、自動の間隔の起点になる。
  t.advance(AUTO_INTERVAL_MS - 1);
  t.service.refresh("auto");
  await settle();
  expect(reads).toBe(2);
  t.advance(1);
  t.service.refresh("auto");
  await settle();
  expect(reads).toBe(3);
});

test("a failed or unauthenticated attempt counts toward the interval", async () => {
  let reads = 0;
  const t = setup({
    readers: {
      codex: async () => {
        reads += 1;
        return null;
      },
    },
  });
  t.service.refresh("auto");
  await settle();
  t.service.refresh("manual");
  await settle();
  expect(reads).toBe(1);
});

test("a read that rejects counts toward the interval too", async () => {
  let reads = 0;
  const t = setup({
    readers: {
      codex: async () => {
        reads += 1;
        throw new Error("down");
      },
    },
  });
  t.service.refresh("auto");
  await settle();
  t.service.refresh("manual");
  await settle();
  expect(reads).toBe(1);
  t.advance(MANUAL_INTERVAL_MS);
  t.service.refresh("manual");
  await settle();
  expect(reads).toBe(2);
});

test("a read that finishes after the CLI went missing does not bring its value back", async () => {
  const gate = deferred<UsageWindows>();
  let reads = 0;
  const t = setup({
    readers: { codex: () => (reads++ === 0 ? Promise.resolve(WINDOWS) : gate.promise) },
  });
  t.service.refresh("auto");
  await settle();
  t.advance(AUTO_INTERVAL_MS);
  t.service.refresh("auto");
  t.setInstalled({ ...INSTALLED, codex: false });
  t.service.refresh("auto");
  expect(t.service.get()).toEqual([]);
  const announced = t.changes();
  gate.resolve(WINDOWS);
  await settle();
  expect(t.service.get()).toEqual([]);
  expect(t.changes()).toBe(announced);
});

test("a read that started before the CLI went missing does not bring its value back after a reinstall", async () => {
  const gate = deferred<UsageWindows>();
  let reads = 0;
  const t = setup({
    readers: { codex: () => (reads++ === 0 ? Promise.resolve(WINDOWS) : gate.promise) },
  });
  t.service.refresh("auto");
  await settle();
  t.advance(AUTO_INTERVAL_MS);
  t.service.refresh("auto");
  t.setInstalled({ ...INSTALLED, codex: false });
  t.service.refresh("auto");
  expect(t.service.get()).toEqual([]);
  // 取得が終わる前に入れ直されても、取り下げの前に始まった取得の結果は載せない。
  t.setInstalled(INSTALLED);
  const announced = t.changes();
  gate.resolve(WINDOWS);
  await settle();
  expect(t.service.get()).toEqual([]);
  expect(t.changes()).toBe(announced);
});

test("a request while a read is running joins it instead of starting another", async () => {
  const gate = deferred<UsageWindows>();
  let reads = 0;
  const t = setup({
    readers: {
      codex: () => {
        reads += 1;
        return gate.promise;
      },
    },
  });
  t.service.refresh("auto");
  t.advance(AUTO_INTERVAL_MS);
  t.service.refresh("manual");
  t.service.refresh("manual");
  expect(reads).toBe(1);
  gate.resolve(WINDOWS);
  await settle();
  expect(t.service.get()).toHaveLength(1);
});

test("a request that joins a read waits until that read has been stored", async () => {
  const gate = deferred<UsageWindows>();
  let reads = 0;
  const t = setup({
    readers: {
      codex: () => {
        reads += 1;
        return gate.promise;
      },
    },
  });
  const started = t.service.refresh("auto");
  let joined = false;
  const joining = t.service.refresh("manual").then(() => {
    joined = true;
  });
  expect(reads).toBe(1);
  // 取得を止めている間は、合流した回も解決しない。
  await settle();
  expect(joined).toBe(false);
  gate.resolve(WINDOWS);
  await joining;
  // 実行中の取得が store を終えるまで待つので、追加の待ちなしに新しい値が見える。
  expect(joined).toBe(true);
  expect(t.service.get()).toEqual([
    { agent: "codex", failed: false, reading: { ...WINDOWS, fetchedAt: 1_000 } },
  ]);
  await started;
  expect(reads).toBe(1);
});

test("a request that reads nothing settles without waiting for the reads in flight", async () => {
  const gate = deferred<UsageWindows>();
  let reads = 0;
  const t = setup({
    readers: {
      codex: () => {
        reads += 1;
        return gate.promise;
      },
    },
  });
  const started = t.service.refresh("auto");
  expect(reads).toBe(1);
  // オフにした回と、未導入になった回は、止まっている取得を待たずに解決する。
  t.setEnabled({ ...DEFAULT_USAGE_PROVIDERS, codex: false });
  await t.service.refresh("manual");
  t.setEnabled(DEFAULT_USAGE_PROVIDERS);
  t.setInstalled({ ...INSTALLED, codex: false });
  await t.service.refresh("manual");
  gate.resolve(WINDOWS);
  await started;
  t.setInstalled(INSTALLED);
  // 間隔内の回も、新しく取らないので待たない。
  const announced = t.changes();
  await t.service.refresh("manual");
  expect(t.changes()).toBe(announced);
  expect(reads).toBe(1);
});

test("a provider that is off is not read, keeps its value, and shows it again when turned on", async () => {
  let reads = 0;
  const t = setup({
    readers: {
      codex: async () => {
        reads += 1;
        return WINDOWS;
      },
    },
  });
  t.service.refresh("auto");
  await settle();
  t.setEnabled({ ...DEFAULT_USAGE_PROVIDERS, codex: false });
  t.advance(AUTO_INTERVAL_MS);
  t.service.refresh("auto");
  await settle();
  expect(reads).toBe(1);
  expect(t.service.get()).toHaveLength(1);
  // オフ→オンを繰り返しても、間隔が空いていなければ取らない。
  t.setEnabled(DEFAULT_USAGE_PROVIDERS);
  t.service.refresh("manual");
  await settle();
  expect(reads).toBe(2);
  t.setEnabled({ ...DEFAULT_USAGE_PROVIDERS, codex: false });
  t.setEnabled(DEFAULT_USAGE_PROVIDERS);
  t.service.refresh("auto");
  await settle();
  expect(reads).toBe(2);
});

test("a result that arrives after the provider was turned off is kept", async () => {
  const gate = deferred<UsageWindows>();
  const t = setup({ readers: { codex: () => gate.promise } });
  t.service.refresh("auto");
  t.setEnabled({ ...DEFAULT_USAGE_PROVIDERS, codex: false });
  gate.resolve(WINDOWS);
  await settle();
  expect(t.service.get()).toEqual([
    { agent: "codex", failed: false, reading: { ...WINDOWS, fetchedAt: 1_000 } },
  ]);
});

test("a provider whose CLI is gone is dropped along with its last value, without a read", async () => {
  let reads = 0;
  const t = setup({
    readers: {
      codex: async () => {
        reads += 1;
        return WINDOWS;
      },
    },
  });
  t.service.refresh("auto");
  await settle();
  t.setInstalled({ ...INSTALLED, codex: false });
  t.advance(AUTO_INTERVAL_MS);
  t.service.refresh("auto");
  await settle();
  expect(reads).toBe(1);
  expect(t.service.get()).toEqual([]);
});

test("a provider that is no longer authenticated is dropped, not kept as a failure", async () => {
  let authenticated = true;
  const t = setup({ readers: { codex: async () => (authenticated ? WINDOWS : null) } });
  t.service.refresh("auto");
  await settle();
  authenticated = false;
  t.advance(AUTO_INTERVAL_MS);
  t.service.refresh("auto");
  await settle();
  expect(t.service.get()).toEqual([]);
});

test("each provider is announced as it finishes, without waiting for the others", async () => {
  const slow = deferred<UsageWindows>();
  const t = setup({
    readers: { codex: async () => WINDOWS, claude: () => slow.promise },
  });
  t.service.refresh("auto");
  await settle();
  expect(t.service.get().map((usage) => usage.agent)).toEqual(["codex"]);
  expect(t.changes()).toBe(1);
  slow.resolve(WINDOWS);
  await settle();
  expect(t.service.get().map((usage) => usage.agent)).toEqual(["claude", "codex"]);
  expect(t.changes()).toBe(2);
});

test("nothing is announced when the outcome is the same as before", async () => {
  const t = setup({ readers: { codex: async () => Promise.reject(new Error("down")) } });
  t.service.refresh("auto");
  await settle();
  t.advance(AUTO_INTERVAL_MS);
  t.service.refresh("auto");
  await settle();
  expect(t.changes()).toBe(1);
});

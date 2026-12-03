import { expect, test } from "bun:test";
import { join } from "node:path";
import { withCodex } from "./codex";

const command = [
  process.execPath,
  "--eval",
  `
const { createInterface } = await import("node:readline");
const reply = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
let initialized = false;
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  if (message.method === "initialize") {
    reply({ method: "notice", params: {} });
    reply({ id: message.id, result: {} });
  } else if (message.method === "initialized") {
    initialized = true;
  } else if (message.params.mode === "hang") {
    await new Promise(() => {});
  } else if (message.params.mode === "exit") {
    process.exit(1);
  } else if (message.params.mode === "invalid") {
    process.stdout.write("not json\\n");
  } else if (message.params.mode === "large") {
    process.stdout.write("x".repeat(100_000));
  } else if (message.params.mode === "noisy") {
    process.stderr.write("x".repeat(message.params.bytes));
    reply({ id: message.id, result: {} });
  } else if (message.params.mode === "error") {
    reply({ id: message.id, error: { code: -32600, message: "/private/credential" } });
  } else {
    reply({ id: message.id, result: {
      initialized,
      method: message.method,
      params: message.params,
      directory: process.cwd(),
      inherited: Object.keys(process.env).filter(key => key.startsWith("HERDR_") || key === "CODEX_THREAD_ID"),
    } });
  }
}
`,
];

test("Codex initializes before reads, ignores notifications, and uses the requested directory", async () => {
  const result = await withCodex(
    "/tmp",
    async (request) => {
      await request("config/read", {});
      return request("model/list", { limit: 20 });
    },
    { command },
  );
  expect(result).toEqual({
    initialized: true,
    method: "model/list",
    params: { limit: 20 },
    directory: "/tmp",
    inherited: [],
  });
});

test.each(["exit", "invalid", "error"])("Codex %s failures reject the read", async (mode) => {
  await expect(
    withCodex(undefined, (request) => request("thread/read", { mode }), { command }),
  ).rejects.toThrow();
});

test("Codex RPC errors do not propagate upstream credentials or paths", async () => {
  await expect(
    withCodex(undefined, (request) => request("thread/read", { mode: "error" }), { command }),
  ).rejects.toThrow("codex request failed");
});

test("a silent Codex process is killed at the deadline", async () => {
  await expect(
    withCodex(undefined, (request) => request("thread/read", { mode: "hang" }), {
      command,
      timeoutMs: 250,
    }),
  ).rejects.toThrow("codex did not answer");
});

test("oversized Codex output without a newline is bounded", async () => {
  await expect(
    withCodex(undefined, (request) => request("thread/read", { mode: "large" }), {
      command,
      maxOutputBytes: 1024,
    }),
  ).rejects.toThrow("codex response is too large");
});

test("a missing Codex executable rejects instead of leaving a pending read", async () => {
  await expect(
    withCodex(undefined, (request) => request("thread/read", {}), {
      command: ["/nonexistent/hwc-codex"],
    }),
  ).rejects.toThrow();
});

test("the process can exit right after the deadline while a grandchild keeps stdout open", async () => {
  const script = `
import { withCodex } from ${JSON.stringify(join(import.meta.dir, "codex.ts"))};
await withCodex(undefined, (request) => request("thread/read", { mode: "hang" }), {
  command: ["sh", "-c", "sleep 3 & exec cat >/dev/null"],
  timeoutMs: 150,
}).catch(() => {});
`;
  const startedAt = performance.now();
  const child = Bun.spawn([process.execPath, "--eval", script], {
    stdout: "ignore",
    stderr: "ignore",
  });
  await child.exited;
  // 孫が握る stdout を破棄しないと、孫が終わる約 3 秒後まで Bun プロセスが終了しない。
  expect(performance.now() - startedAt).toBeLessThan(1500);
});

test("stderr is capped too when a limit is given, and ignored when it is not", async () => {
  const limit = 64 * 1024;
  await expect(
    withCodex(undefined, (request) => request("thread/read", { mode: "noisy", bytes: limit + 1 }), {
      command,
      maxStderrBytes: limit,
    }),
  ).rejects.toThrow("too large");
  const within = await withCodex(
    undefined,
    (request) => request("thread/read", { mode: "noisy", bytes: limit }),
    { command, maxStderrBytes: limit },
  );
  expect(within).toEqual({});
  const uncapped = await withCodex(
    undefined,
    (request) => request("thread/read", { mode: "noisy", bytes: limit + 1 }),
    { command },
  );
  expect(uncapped).toEqual({});
});

test("the deadline holds even when a grandchild keeps stdout open", async () => {
  const startedAt = performance.now();
  await expect(
    withCodex(undefined, (request) => request("thread/read", { mode: "hang" }), {
      command: [
        "sh",
        "-c",
        // 孫が stdout を握ったまま 3 秒生きる。子が先に死んでも pipe は閉じない。
        "sleep 3 & exec cat >/dev/null",
      ],
      timeoutMs: 150,
    }),
  ).rejects.toThrow();
  expect(performance.now() - startedAt).toBeLessThan(1500);
});

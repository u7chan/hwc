import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Request = { id: string; method: string; params: Record<string, unknown> };

// hook を実際のプロセスで動かし、Herdr のソケットへ届いた要求を返す。
async function runHook(args: (dir: string) => string[], pane: string | null): Promise<Request[]> {
  const dir = await mkdtemp(join(tmpdir(), "hwc-hook-"));
  const socket = join(dir, "herdr.sock");
  const requests: Request[] = [];
  const server = net.createServer((connection) => {
    connection.on("data", (chunk) => {
      const received = JSON.parse(chunk.toString("utf8")) as Request;
      requests.push(received);
      connection.write(`${JSON.stringify({ id: received.id, result: {} })}\n`);
    });
  });
  await new Promise<void>((resolve) => server.listen(socket, resolve));
  try {
    const hook = Bun.spawn(
      [process.execPath, join(import.meta.dir, "claude-hook.ts"), ...args(dir)],
      {
        env: { HERDR_SOCKET_PATH: socket, ...(pane === null ? {} : { HERDR_PANE_ID: pane }) },
        stdin: new Blob([JSON.stringify({ hook_event_name: "SessionStart", session_id: "s-1" })]),
      },
    );
    expect(await hook.exited).toBe(0);
    return requests;
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
}

const shared = (dir: string) => [join(dir, "pending"), join(dir, "switch")];
const endpoint = (dir: string) => [
  ...shared(dir),
  join(dir, "sessions"),
  "/var/state/hwc/claude/endpoint-settings/0123.json",
  "deepseek-v4.1-flash",
];

test("the hook of an endpoint launch hands Herdr the resume command", async () => {
  const requests = await runHook(endpoint, "w1:p1");

  expect(requests.map((request) => request.method)).toEqual(["pane.report_agent"]);
  expect(requests[0]?.params.pane_id).toBe("w1:p1");
  expect(requests[0]?.params.resume_argv).toEqual([
    "claude",
    "--resume",
    "s-1",
    "--model",
    "deepseek-v4.1-flash",
    "--settings",
    "/var/state/hwc/claude/endpoint-settings/0123.json",
  ]);
});

test("the hook of a launch without an endpoint leaves Herdr alone", async () => {
  expect(await runHook(shared, "w1:p1")).toEqual([]);
});

test("outside a Herdr pane there is nothing to resume", async () => {
  expect(await runHook(endpoint, null)).toEqual([]);
});

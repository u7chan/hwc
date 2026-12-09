import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureReplyCommand } from "./reply-helper";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function stateRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "hwc-reply-helper-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

type Seen = { pane: string | null; body: unknown };

// hwc の入口の代わり。受けた要求を記録し、reply を JSON-RPC の tools/call の結果として返す。
function fakeEntrance(reply: (seen: Seen) => Response) {
  const seen: Seen[] = [];
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const entry = { pane: request.headers.get("x-hwc-pane"), body: await request.json() };
      seen.push(entry);
      return reply(entry);
    },
  });
  cleanups.push(() => void server.stop(true));
  return { seen, url: `http://127.0.0.1:${server.port}/mcp` };
}

const toolResult = (outcome: unknown, isError = false) =>
  Response.json({
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text: JSON.stringify(outcome) }], isError },
  });

// 返却のコマンドを、ヒアドキュメントで本文を渡したときと同じに、標準入力から実行する。
async function run(command: string, args: string[], stdin: string) {
  const words = command.split(" ");
  const child = Bun.spawn([...words, ...args], { stdin: new Blob([stdin]), stdout: "pipe" });
  const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  return { stdout: stdout.trim(), code };
}

test("has no command while the entrance is not open", () => {
  expect(ensureReplyCommand(stateRoot(), null, "w1:p2")).toBeNull();
});

test("the command names the pane that returns, so it does not depend on the shell's environment", () => {
  const command = ensureReplyCommand(stateRoot(), { url: "http://127.0.0.1:1/mcp" }, "w8W:p4");

  expect(command?.endsWith(" w8W:p4")).toBe(true);
});

test("a pane id with a character the shell reads is quoted", () => {
  const command = ensureReplyCommand(stateRoot(), { url: "http://127.0.0.1:1/mcp" }, "w1:p2; x");

  expect(command?.endsWith(" 'w1:p2; x'")).toBe(true);
});

test("one helper file per entrance, written once and kept", () => {
  const root = stateRoot();
  const first = ensureReplyCommand(root, { url: "http://127.0.0.1:1/mcp" }, "w1:p2");
  const again = ensureReplyCommand(root, { url: "http://127.0.0.1:1/mcp" }, "w1:p3");
  ensureReplyCommand(root, { url: "http://127.0.0.1:2/mcp" }, "w1:p2");

  expect(first?.split(" ")[1]).toBe(again?.split(" ")[1]);
  expect(readdirSync(join(root, "mcp-reply"))).toHaveLength(2);
});

test("returns the body from standard input as it is, with no JSON escaping left to the model", async () => {
  const entrance = fakeEntrance(() => toolResult({ sent: true, target: "w1:p1" }));
  const root = stateRoot();
  const command = ensureReplyCommand(root, { url: entrance.url }, "w1:p2") ?? "";
  const body = '結果: "quoted" と \\ と `code` と $HOME\n\n- 2 行目\n\ttab';

  const result = await run(command, ["w1:p1", "completed"], body);

  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ sent: true, target: "w1:p1" });
  expect(entrance.seen).toEqual([
    {
      pane: "w1:p2",
      body: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "delegate_reply",
          arguments: { target: "w1:p1", status: "completed", body },
        },
      },
    },
  ]);
});

test("runs as the model would type it: through the shell, with the here-document, in a state path that needs quoting", async () => {
  const entrance = fakeEntrance(() => toolResult({ sent: true }));
  const root = mkdtempSync(join(tmpdir(), "hwc reply helper "));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const command = ensureReplyCommand(root, { url: entrance.url }, "w1:p2") ?? "";

  const child = Bun.spawn(
    [
      "bash",
      "-c",
      `${command} w1:p1 blocked <<'HWC_REPLY'\n判断が要ります: "A" か 'B' か\nHWC_REPLY`,
    ],
    { stdout: "pipe" },
  );
  const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);

  expect(code).toBe(0);
  expect(JSON.parse(stdout)).toEqual({ sent: true });
  expect(entrance.seen[0]).toMatchObject({
    pane: "w1:p2",
    body: {
      params: {
        arguments: {
          target: "w1:p1",
          status: "blocked",
          body: "判断が要ります: \"A\" か 'B' か\n",
        },
      },
    },
  });
});

test("has no command when the state path has a control character", () => {
  const root = stateRoot();

  expect(ensureReplyCommand(`${root}\nx`, { url: "http://127.0.0.1:1/mcp" }, "w1:p2")).toBeNull();
});

test.each(["w1:p2\nx", "w1:p2\u0007"])(
  "has no command for a pane id with a control character (%j)",
  (id) => {
    expect(ensureReplyCommand(stateRoot(), { url: "http://127.0.0.1:1/mcp" }, id)).toBeNull();
  },
);

test("prints hwc's refusal as it is and exits non-zero, so the model can read the reason", async () => {
  const refusal = {
    sent: false,
    code: "target_blocked",
    message: "相手は承認を待っているので、送っていません。",
  };
  const entrance = fakeEntrance(() => toolResult(refusal, true));
  const command = ensureReplyCommand(stateRoot(), { url: entrance.url }, "w1:p2") ?? "";

  const result = await run(command, ["w1:p1", "blocked"], "判断が要ります");

  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout)).toEqual(refusal);
});

test("says it is not known to have arrived when the entrance cannot be reached", async () => {
  const command = ensureReplyCommand(stateRoot(), { url: "http://127.0.0.1:1/mcp" }, "w1:p2") ?? "";

  const result = await run(command, ["w1:p1", "completed"], "本文");

  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({ sent: false });
  expect(result.stdout).toContain("再送しないでください");
});

test("reports the status when the entrance refuses the request itself, such as a switched-off MCP", async () => {
  const entrance = fakeEntrance(() => Response.json({ error: "mcp_disabled" }, { status: 403 }));
  const command = ensureReplyCommand(stateRoot(), { url: entrance.url }, "w1:p2") ?? "";

  const result = await run(command, ["w1:p1", "completed"], "本文");

  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({ sent: false });
  expect(result.stdout).toContain("403");
});

test("the helper file is readable only by its owner", () => {
  const root = stateRoot();
  ensureReplyCommand(root, { url: "http://127.0.0.1:1/mcp" }, "w1:p2");
  const [name] = readdirSync(join(root, "mcp-reply"));

  expect(statSync(join(root, "mcp-reply", name ?? "")).mode & 0o777).toBe(0o600);
});

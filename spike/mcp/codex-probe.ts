// #598 の spike。モデルを呼ばずに、Codex が MCP サーバーへ接続してツールを列挙できるかを見る。
// 使い方: CODEX_HOME=<空のディレクトリ> bun codex-probe.ts
import { spawn } from "node:child_process";

const url = process.env.ECHO_URL ?? "http://127.0.0.1:31999/mcp";
const child = spawn(
  "codex",
  [
    "-c",
    `mcp_servers.hwc.url="${url}"`,
    "-c",
    'mcp_servers.hwc.env_http_headers={ "X-Hwc-Pane" = "HERDR_PANE_ID" }',
    "-c",
    'mcp_servers.hwc.bearer_token_env_var="HWC_TOKEN"',
    "app-server",
    "--stdio",
  ],
  { stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, HWC_TOKEN: "spike" } },
);

let buffer = "";
let nextId = 0;
const waiters = new Map<number, (message: any) => void>();
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk: string) => {
  buffer += chunk;
  let newline: number;
  while ((newline = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (line.trim() === "") continue;
    const message = JSON.parse(line);
    waiters.get(message.id)?.(message);
    waiters.delete(message.id);
  }
});

const request = (method: string, params: unknown) =>
  new Promise<any>((resolve) => {
    const id = ++nextId;
    waiters.set(id, resolve);
    child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  });

await request("initialize", { clientInfo: { name: "spike", version: "1" } });
child.stdin.write(`${JSON.stringify({ method: "initialized" })}\n`);
const status = await request("mcpServerStatus/list", {});
for (const server of status.result?.data ?? []) {
  console.log(server.name, server.authStatus, Object.keys(server.tools ?? {}));
}
if (process.argv[2] === "--call") {
  // モデルを呼ばずにツールを直接呼ぶ。履歴を残さないよう ephemeral のスレッドで行う。
  const thread = await request("thread/start", { cwd: process.cwd(), ephemeral: true });
  const threadId = thread.result?.thread?.id;
  const called = await request("mcpServer/tool/call", {
    server: "hwc",
    threadId,
    tool: "echo",
    arguments: { text: "hello-from-app-server" },
  });
  console.log(JSON.stringify(called.result ?? called.error));
}
child.kill();

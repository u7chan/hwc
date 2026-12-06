// #598 の spike。モデルを呼ばずに、Claude が --mcp-config の MCP サーバーへ接続したかを見る。
// 使い方: bun claude-probe.ts claude-mcp.json
// --safe-mode は MCP ごと切るので付けない。
import { spawn } from "node:child_process";

const config = process.argv[2];
if (config === undefined) {
  console.error("usage: claude-probe.ts <mcp-config.json>");
  process.exit(2);
}

const child = spawn(
  "claude",
  [
    "--mcp-config",
    config,
    "--strict-mcp-config",
    "--print",
    "--verbose",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--no-session-persistence",
  ],
  { stdio: ["pipe", "pipe", "ignore"] },
);

let buffer = "";
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk: string) => {
  buffer += chunk;
  let newline: number;
  while ((newline = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    try {
      const message = JSON.parse(line);
      if (message.type === "control_response") {
        console.log(JSON.stringify(message.response.response.mcpServers));
      }
    } catch {
      // 行が JSON でないものは読み飛ばす。
    }
  }
});

setTimeout(() => {
  const control = { type: "control_request", request_id: "r1", request: { subtype: "mcp_status" } };
  child.stdin.write(`${JSON.stringify(control)}\n`);
}, 4000);
setTimeout(() => {
  child.kill();
  process.exit(0);
}, 9000);

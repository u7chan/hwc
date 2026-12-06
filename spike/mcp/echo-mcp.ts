// #598 の spike。使い捨ての echo MCP サーバー（stdio / Streamable HTTP）。
// SDK を足さないのは、依存を増やさずに各 CLI の差し込みだけを確かめるため。
import { appendFileSync } from "node:fs";

const LOG = process.env.ECHO_LOG ?? "echo.log";
const log = (entry: object) =>
  appendFileSync(LOG, `${JSON.stringify({ t: new Date().toISOString(), ...entry })}\n`);

type Request = { jsonrpc: "2.0"; id?: number | string; method: string; params?: any };
type Context = { transport: "stdio" | "http"; pane: string | null };

const tools = [
  {
    name: "echo",
    description: "Return the given text unchanged, plus the caller pane the server resolved.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", description: "Text to echo back" } },
      required: ["text"],
    },
  },
];

function handle(request: Request, context: Context): object | null {
  log({ context, method: request.method });
  switch (request.method) {
    case "initialize":
      return {
        jsonrpc: "2.0",
        id: request.id,
        result: {
          protocolVersion: request.params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "hwc-echo-spike", version: "0.0.1" },
        },
      };
    case "tools/list":
      return { jsonrpc: "2.0", id: request.id, result: { tools } };
    case "tools/call": {
      const text = String(request.params?.arguments?.text ?? "");
      log({ call: request.params?.name, text, pane: context.pane, meta: request.params?._meta });
      return {
        jsonrpc: "2.0",
        id: request.id,
        result: {
          content: [{ type: "text", text: `echo: ${text} (caller pane: ${context.pane})` }],
        },
      };
    }
    case "ping":
      return { jsonrpc: "2.0", id: request.id, result: {} };
    default:
      // 通知（id なし）には返さない。未知のメソッドへのエラーは、Claude が最初に送る
      // server/discover から initialize へ戻るために要る。
      if (request.id === undefined) return null;
      return {
        jsonrpc: "2.0",
        id: request.id,
        error: { code: -32601, message: `unknown method ${request.method}` },
      };
  }
}

const mode = process.argv[2];
if (mode === "--stdio") {
  // stdio の呼び出し元は、CLI が起動した子プロセスの環境変数で決まる。
  const pane = process.env.HERDR_PANE_ID ?? null;
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk: string) => {
    buffer += chunk;
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line === "") continue;
      const response = handle(JSON.parse(line), { transport: "stdio", pane });
      if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  });
} else if (mode === "--http") {
  const port = Number(process.argv[3] ?? 31999);
  Bun.serve({
    // loopback 専用。LAN へは出さない（docs/adr/lan-access.md の 0.0.0.0 とは別にする）。
    hostname: "127.0.0.1",
    port,
    async fetch(req) {
      if (new URL(req.url).pathname !== "/mcp") return new Response("not found", { status: 404 });
      if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
      // HTTP の呼び出し元はヘッダにしか載らない。サーバー自身の環境変数は呼び出し元ではない。
      const pane = req.headers.get("x-hwc-pane");
      // 識別に使えそうな値が、ヘッダや _meta に載っていないかを見るための記録。
      if (process.env.ECHO_DEBUG) log({ headers: Object.fromEntries(req.headers) });
      const body = (await req.json()) as Request | Request[];
      const batch = Array.isArray(body) ? body : [body];
      const responses = batch
        .map((request) => handle(request, { transport: "http", pane }))
        .filter((response) => response !== null);
      if (responses.length === 0) return new Response(null, { status: 202 });
      return Response.json(Array.isArray(body) ? responses : responses[0]);
    },
  });
  console.error(`echo mcp http on 127.0.0.1:${port}`);
} else {
  console.error("usage: echo-mcp.ts --stdio | --http [port]");
  process.exit(2);
}

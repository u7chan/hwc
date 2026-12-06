// 受け付ける版。実装する initialize・ping・tools/list はどの版でも同じなので、要求された版をそのまま返す。
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;

export type McpTool = {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
};

// ツールは #602 から。入口だけを先に入れ、疎通を確かめられるようにする。
export const MCP_TOOLS: readonly McpTool[] = [];

type RpcId = number | string;
type RpcResponse =
  | { jsonrpc: "2.0"; id: RpcId; result: unknown }
  | { jsonrpc: "2.0"; id: RpcId | null; error: { code: number; message: string } };

const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

function error(id: RpcId | null, code: number, message: string): RpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function negotiate(params: unknown): string {
  const requested =
    typeof params === "object" && params !== null
      ? (params as { protocolVersion?: unknown }).protocolVersion
      : undefined;
  const supported = PROTOCOL_VERSIONS.find((version) => version === requested);
  return supported ?? PROTOCOL_VERSIONS[0];
}

// 1 件の JSON-RPC メッセージを処理する。応答が要らない通知には null を返す。
export function handleMcpMessage(message: unknown): RpcResponse | null {
  if (typeof message !== "object" || message === null || Array.isArray(message)) {
    return error(null, INVALID_REQUEST, "invalid request");
  }
  const { jsonrpc, id, method, params } = message as Record<string, unknown>;
  if (jsonrpc !== "2.0" || typeof method !== "string") {
    return error(null, INVALID_REQUEST, "invalid request");
  }
  // id の無いものが通知。null や真偽値は id として使えない。
  if (id === undefined) return null;
  if (typeof id !== "number" && typeof id !== "string") {
    return error(null, INVALID_REQUEST, "invalid request");
  }

  switch (method) {
    case "initialize":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: negotiate(params),
          capabilities: { tools: { listChanged: false } },
          // hwc に版番号は無いが、スキーマが version を必須とする。
          serverInfo: { name: "hwc", version: "0.0.0" },
        },
      };
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
    case "tools/call": {
      const name =
        typeof params === "object" && params !== null
          ? (params as { name?: unknown }).name
          : undefined;
      return error(id, INVALID_PARAMS, `unknown tool: ${typeof name === "string" ? name : ""}`);
    }
    default:
      // Claude は最初に server/discover を送り、エラーが返ると initialize へ進む。
      return error(id, METHOD_NOT_FOUND, `unknown method: ${method}`);
  }
}

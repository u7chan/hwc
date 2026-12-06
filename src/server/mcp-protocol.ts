import type { McpTools } from "../shared/mcp";
import type { DelegateOutcome } from "./mcp-delegate";

// 受け付ける版。実装する initialize・ping・tools/list はどの版でも同じなので、要求された版をそのまま返す。
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;

export type McpTool = {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
};

export const MCP_TOOLS: readonly McpTool[] = [
  {
    name: "delegate",
    description: [
      "別のペインで動いているエージェントへ、作業を委譲する（delegate work to another pane's agent）。",
      "相手は会話の文脈を持たないので、prompt には目的・対象・完了条件を自己完結に書く。",
      "送ったら待たずに返り、結果は自動では戻らない。相手のペイン ID は `herdr pane list` で調べる。",
      "送れるのは、自分と同じワークスペースのペインと、同じリポジトリの本体チェックアウトと worktree の間のペインだけ。",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "委譲先のペイン ID（例: w1:p2）" },
        prompt: { type: "string", description: "相手に送る依頼の本文" },
      },
      required: ["target", "prompt"],
    },
  },
];

// 設定画面の一覧は、`tools/list` に返す定義から作る。画面用に写さない。
export function mcpToolCatalog(): McpTools {
  return { hwc: MCP_TOOLS.map(({ name, description }) => ({ name, description })) };
}

// 呼び出し元は、hwc が Claude の起動に差し込むヘッダ（ペイン ID）の値。
export type McpContext = {
  caller: string | null;
  delegate: (caller: string | null, args: unknown) => Promise<DelegateOutcome>;
};

// 失敗も、モデルが読んで直せるよう、JSON-RPC のエラーでなくツールの結果として返す。
function toolResult(outcome: DelegateOutcome) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(outcome) }],
    ...(outcome.sent ? {} : { isError: true }),
  };
}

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
export async function handleMcpMessage(
  message: unknown,
  context: McpContext,
): Promise<RpcResponse | null> {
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
      const call =
        typeof params === "object" && params !== null ? (params as Record<string, unknown>) : {};
      if (call.name !== "delegate") {
        return error(
          id,
          INVALID_PARAMS,
          `unknown tool: ${typeof call.name === "string" ? call.name : ""}`,
        );
      }
      const outcome = await context.delegate(context.caller, call.arguments);
      return { jsonrpc: "2.0", id, result: toolResult(outcome) };
    }
    default:
      // Claude は最初に server/discover を送り、エラーが返ると initialize へ進む。
      return error(id, METHOD_NOT_FOUND, `unknown method: ${method}`);
  }
}

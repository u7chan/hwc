import { asRecord } from "../shared/json";
import type { McpTools } from "../shared/mcp";
import { parseMcpCaller, type McpCaller } from "./mcp-caller";
import { summarizeArgs, type McpCallLog } from "./mcp-calls";
import type { DelegateOutcome } from "./mcp-delegate";
import type { LaunchOutcome } from "./mcp-launch";
import { ROLE_FALLBACK, type RoleCatalog } from "./mcp-roles";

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
      "送ったら待たずに返り、戻り値に結果は載らない。既定では、相手に、終わったら結果を返すよう伝える。結果が要らない片道の委譲は reply を false にする。",
      "戻り値の reply が asked なら、相手に返却の案内を付けた。unavailable なら、相手に結果を返す経路が無く、案内を付けていないので、結果は返らない（相手のペインで確かめる）。",
      "相手のペイン ID は `herdr pane list` で調べる。",
      "送れるのは、自分と同じワークスペースのペインと、同じリポジトリの本体チェックアウトと worktree の間のペインだけ。",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "委譲先のペイン ID（例: w1:p2）" },
        prompt: { type: "string", description: "相手に送る依頼の本文" },
        reply: {
          type: "boolean",
          description: "終わったら結果を返すよう相手に伝えるか。省略すると true",
        },
      },
      required: ["target", "prompt"],
    },
  },
  {
    name: "delegate_reply",
    description: [
      "委譲された側のエージェントが、委譲元のペインへ結果を返す（return a result to the pane that delegated to you）。",
      "target には、受け取った依頼の先頭行 `[hwc:delegate from=…]` の from の値（委譲元のペイン ID）をそのまま指定する。探したり推測したりしない。",
      "終わったら status を completed、委譲元の判断や入力がないと続けられないなら blocked にする。body には結果を自己完結に書く。",
      "送ったら待たずに返る。送れるのは、delegate と同じ範囲のペインだけ。",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "委譲元のペイン ID（依頼の from= の値）" },
        status: {
          type: "string",
          enum: ["completed", "blocked"],
          description: "終わったら completed、判断や入力を待つなら blocked",
        },
        body: { type: "string", description: "委譲元へ返す結果の本文" },
      },
      required: ["target", "status", "body"],
    },
  },
  {
    name: "launch_agent",
    description: [
      "自分と同じワークスペースに新しいタブを作り、ロールの設定でエージェント（Claude・Antigravity・Pi・Codex・OpenCode）を起動する（launch a new agent in a new tab with a role）。",
      "role には、list_roles が返したロールの名前をそのまま指定する。note が返ったらユーザーに伝える。",
      ROLE_FALLBACK,
      "戻り値の target が、起動したエージェントのペイン ID。依頼は、その ID を target に指定して delegate で送る。",
      "モデルと effort は、ロールまたは設定画面の既定が使われる。指定できない。",
      "起動が終わるまで待つので、数十秒かかることがある。",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        role: {
          type: "string",
          description: "list_roles が返したロールの名前",
        },
        name: { type: "string", description: "タブの表示名。省略するとロール名を付ける" },
      },
    },
  },
  {
    name: "list_roles",
    description: [
      "launch_agent で使える委譲ロールの名前と使いどころを返す（list the roles launch_agent can use）。",
      "別のエージェントを起動して任せる前に呼び、依頼に合うロールを使いどころから選ぶ。",
      "呼んだ時点の設定が返る。前に見た一覧は古いことがあるので、起動の前に呼び直す。",
    ].join("\n"),
    inputSchema: { type: "object", properties: {} },
  },
];

// 設定画面の一覧は、`tools/list` に返す定義から作る。画面用に写さない。
export function mcpToolCatalog(): McpTools {
  return { hwc: MCP_TOOLS.map(({ name, description }) => ({ name, description })) };
}

type ToolOutcome = DelegateOutcome | LaunchOutcome | RoleCatalog;

// ツールの結果と、ツールが解決した呼び出し元ペイン。記録は解決後の ID で残す。
export type McpToolRun = { outcome: ToolOutcome; pane: string | null };

export type McpContext = {
  paneHeader: string | null;
  delegate: (caller: McpCaller, args: unknown) => Promise<McpToolRun>;
  delegateReply: (caller: McpCaller, args: unknown) => Promise<McpToolRun>;
  launchAgent: (caller: McpCaller, args: unknown) => Promise<McpToolRun>;
  listRoles: () => Promise<RoleCatalog>;
  calls: Pick<McpCallLog, "append">;
};

const failed = (outcome: ToolOutcome): boolean => {
  if ("sent" in outcome) return !outcome.sent;
  if ("launched" in outcome) return !outcome.launched;
  return false;
};

// 失敗も、モデルが読んで直せるよう、JSON-RPC のエラーでなくツールの結果として返す。
function toolResult(outcome: ToolOutcome) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(outcome) }],
    ...(failed(outcome) ? { isError: true } : {}),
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
      const call = asRecord(params) ?? {};
      const tools = new Map<string, (caller: McpCaller, args: unknown) => Promise<McpToolRun>>([
        ["delegate", context.delegate],
        ["delegate_reply", context.delegateReply],
        ["launch_agent", context.launchAgent],
        ["list_roles", async () => ({ outcome: await context.listRoles(), pane: null })],
      ]);
      const name = typeof call.name === "string" ? call.name : null;
      const run = name === null ? undefined : tools.get(name);
      if (name === null || run === undefined) {
        return error(id, INVALID_PARAMS, `unknown tool: ${name ?? ""}`);
      }
      const caller = parseMcpCaller(context.paneHeader, call._meta);
      // 解決できなくても、名乗ったペイン ID は残す。誰が呼んだかを追うのが目的で、
      // 名乗りは自己申告だと via で分かる。agy の会話 ID はペイン ID ではないので残さない。
      const declared = typeof caller === "string" ? caller : null;
      const startedAt = Date.now();
      const { outcome, pane } = await run(caller, call.arguments);
      context.calls.append({
        at: startedAt,
        tool: name,
        pane: pane ?? declared,
        via: caller === null ? null : typeof caller === "string" ? "header" : "conversation",
        ms: Date.now() - startedAt,
        ok: !failed(outcome),
        ...("code" in outcome ? { code: outcome.code } : {}),
        // 起動に失敗してもタブは残る。どのタブがシェルのまま残ったかを追えるようにする。
        ...("launched" in outcome && outcome.target !== undefined
          ? { launched: outcome.target }
          : {}),
        args: summarizeArgs(name, call.arguments),
      });
      return { jsonrpc: "2.0", id, result: toolResult(outcome) };
    }
    default:
      // Claude は最初に server/discover を送り、エラーが返ると initialize へ進む。
      return error(id, METHOD_NOT_FOUND, `unknown method: ${method}`);
  }
}

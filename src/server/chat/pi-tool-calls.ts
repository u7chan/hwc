import type { ChatExecution } from "./contract";
import type { SessionEntry, SessionToolCall, SessionToolResult } from "./pi-entry";

// 会話の枝にある toolCall 1 件。afterId は、その位置までに実際に返す会話へ載せた、合成でない
// メッセージの id（docs/adr/chat-tool-calls.md）。
export type AnchoredCall = {
  entryId: string;
  call: SessionToolCall;
  afterId: string | null;
};

// 呼び出しと結果を、同じ assistant の tool batch の中でだけ対応づける。toolCallId は provider が
// 再利用する。中断で結果が書かれなかった呼び出しを、次の batch の同じ id の結果に使わない。
export function pairToolResults(
  branch: readonly SessionEntry[],
): ReadonlyMap<SessionToolCall, SessionToolResult> {
  const paired = new Map<SessionToolCall, SessionToolResult>();
  const waiting = new Map<string, SessionToolCall[]>();
  for (const entry of branch) {
    const startsBatch =
      entry.toolCalls.length > 0 ||
      entry.messages.some((message) => message.role === "user" || message.role === "agent");
    if (startsBatch) waiting.clear();
    for (const call of entry.toolCalls) {
      const queue = waiting.get(call.toolCallId);
      if (queue === undefined) waiting.set(call.toolCallId, [call]);
      else queue.push(call);
    }
    for (const result of entry.toolResults) {
      const call = waiting.get(result.toolCallId)?.shift();
      if (call !== undefined) paired.set(call, result);
    }
  }
  return paired;
}

// 結果が書かれた呼び出しだけを、履歴の並びのまま実行にする。結果の無い呼び出しは実行中と
// 推測せず出さない。専用の行を作った呼び出しは、その行と二重になるので除く。専用の行が作られ
// なかった呼び出し（回答の無い質問など）は、名前で除かず塊に残す。
// 塊の id は entry の id を含める。toolCallId は provider が再利用するので、単体では行と衝突する。
export function toolExecutions(
  calls: readonly AnchoredCall[],
  results: ReadonlyMap<SessionToolCall, SessionToolResult>,
  dedicated: ReadonlySet<string>,
): ChatExecution[] {
  const executions: ChatExecution[] = [];
  const seen = new Set<string>();
  for (const { entryId, call, afterId } of calls) {
    const id = callId(entryId, call.toolCallId);
    const result = results.get(call);
    if (result === undefined || result.launch || dedicated.has(id) || seen.has(id)) continue;
    seen.add(id);
    executions.push({
      id,
      tool: call.tool,
      summary: call.summary,
      cwd: null,
      // toolResult は失敗と拒否を区別しない。エラーは失敗として扱い、拒否とは呼ばない。
      status: result.isError ? "failed" : "completed",
      exitCode: null,
      at: call.at,
      afterId,
    });
  }
  return executions;
}

export function callId(entryId: string, toolCallId: string): string {
  return `${entryId}:${toolCallId}`;
}

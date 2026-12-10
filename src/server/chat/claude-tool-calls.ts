import { blocksOf, type TranscriptEntry } from "./claude-transcript";
import type { ChatExecution } from "./contract";
import { oneLine, toolSummaryOf } from "./tool-call";

// 会話の枝にある tool_use 1 件。afterId は、その位置までに実際に返す会話へ載せた、合成でない
// メッセージの id（docs/adr/chat-tool-calls.md）。
export type ToolCall = {
  id: string;
  name: string;
  input: unknown;
  at: number;
  afterId: string | null;
};

const TOOL_NAME_MAX = 100;

// `mcp__<server>__<tool>` は `server: tool` に畳む。塊の見出しで読めるようにするためで、
// 除外や突き合わせは畳む前の名前で行う。形が違う名前（未知のツール）は生名のまま出す。
export function toolDisplayName(name: string): string {
  const folded = /^mcp__(.+?)__(.+)$/.exec(name);
  const display = folded === null ? name : `${folded[1]}: ${folded[2]}`;
  return oneLine(display, TOOL_NAME_MAX);
}

// tool_result が書かれた呼び出しだけを、tool_use の並びのまま実行にする。結果の無い呼び出しは
// 実行中と推測せず出さない。専用の行を作った呼び出し（dedicated）は、その行と二重になるので除く。
// 専用の行が作られなかった呼び出し（回答の無い質問など）は、名前で除かず塊に残す。
export function toolExecutions(
  conversation: readonly TranscriptEntry[],
  calls: readonly ToolCall[],
  dedicated: ReadonlySet<string>,
): ChatExecution[] {
  const failed = toolResults(conversation);
  const executions: ChatExecution[] = [];
  for (const call of calls) {
    if (dedicated.has(call.id)) continue;
    const isError = failed.get(call.id);
    if (isError === undefined) continue;
    executions.push({
      id: call.id,
      tool: toolDisplayName(call.name),
      summary: toolSummaryOf(call.name, call.input),
      cwd: null,
      // transcript は失敗と拒否を区別しない。エラーは失敗として扱い、拒否とは呼ばない。
      status: isError ? "failed" : "completed",
      exitCode: null,
      at: call.at,
      afterId: call.afterId,
    });
  }
  return executions;
}

// tool_use_id ごとの、結果がエラーかどうか。同じ id の結果が重なったときは最初のものを取る。
function toolResults(conversation: readonly TranscriptEntry[]): ReadonlyMap<string, boolean> {
  const results = new Map<string, boolean>();
  for (const entry of conversation) {
    if (entry.sidechain || entry.type !== "user") continue;
    for (const block of blocksOf(entry.message?.content)) {
      if (block.type !== "tool_result" || block.toolUseId === undefined) continue;
      if (!results.has(block.toolUseId)) results.set(block.toolUseId, block.isError === true);
    }
  }
  return results;
}

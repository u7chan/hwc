import type { ChatExecution, ChatMessage } from "./contract";

// 直近の会話だけを返す。古い側は端末出力で読める。
export const MAX_CHAT_MESSAGES = 500;
export const MAX_CHAT_BYTES = 1024 * 1024;

// ツール呼び出しの記録は会話のメッセージとは別に数える。要約の長さの上限で通常は届かない
// バイト数も、最終防衛として残す。
export const MAX_CHAT_EXECUTIONS = 200;
export const MAX_EXECUTION_BYTES = 256 * 1024;

// 本文だけでなく、合成質問の選択肢も応答のバイト数に含める。
function chatMessageBytes(message: ChatMessage): number {
  let size = Buffer.byteLength(message.text, "utf8");
  for (const option of message.askOptions ?? []) {
    size += Buffer.byteLength(option.label, "utf8");
  }
  return size;
}

export function limitMessages(messages: readonly ChatMessage[]): {
  messages: ChatMessage[];
  truncated: boolean;
} {
  const kept: ChatMessage[] = [];
  let bytes = 0;

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    const size = chatMessageBytes(message);
    // 1 件で上限を超える場合は、その 1 件だけを返す。
    if (kept.length > 0 && (kept.length >= MAX_CHAT_MESSAGES || bytes + size > MAX_CHAT_BYTES)) {
      return { messages: kept.reverse(), truncated: true };
    }
    kept.push(message);
    bytes += size;
  }

  return { messages: kept.reverse(), truncated: false };
}

// 記録を新しい側から残す。上限で落としたかは dropped で返し、会話の truncated は立てない
// （会話は残っているのに「古い会話は省略されています」と出てしまう）。目印のメッセージが
// 落ちたせいで外した分は、会話の truncated が示すので dropped に数えない。
export function limitExecutions(
  executions: readonly ChatExecution[],
  messages: readonly ChatMessage[],
  messagesTruncated: boolean,
): { executions: ChatExecution[]; dropped: boolean } {
  // 目印のメッセージが落ちた実行は、会話の並びの位置を決められない。先頭を指すものも、
  // 古い側を落としていれば同じ理由で落とす。
  const ids = new Set(messages.map((message) => message.id));
  const anchored = executions.filter((execution) =>
    execution.afterId === null ? !messagesTruncated : ids.has(execution.afterId),
  );
  const kept: ChatExecution[] = [];
  let dropped = false;
  let bytes = 0;
  for (let index = anchored.length - 1; index >= 0; index -= 1) {
    const execution = anchored[index];
    if (!execution) continue;
    const size = Buffer.byteLength(execution.summary, "utf8");
    if (
      kept.length > 0 &&
      (kept.length >= MAX_CHAT_EXECUTIONS || bytes + size > MAX_EXECUTION_BYTES)
    ) {
      dropped = true;
      break;
    }
    kept.push(execution);
    bytes += size;
  }
  return { executions: kept.reverse(), dropped };
}

// 古い側の切り捨てで質問だけが落ちたとき、対応する回答を単独で残さない。
export function pruneOrphanAskAnswers(messages: readonly ChatMessage[]): ChatMessage[] {
  const ids = new Set(messages.map((message) => message.id));
  return messages.filter((message) => {
    if (message.synthetic !== true || message.role !== "user") return true;
    const match = /^ask:(.+):answer$/.exec(message.id);
    return match === null || ids.has(`ask:${match[1]}:question`);
  });
}

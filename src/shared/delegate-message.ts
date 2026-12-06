export type ReplyStatus = "completed" | "blocked";

// 別のペインのエージェントから届いた依頼と返却。kind は、依頼（delegate）か返却（delegate_reply）か。
export type DelegateInfo =
  | { kind: "request"; from: string }
  | { kind: "reply"; from: string; status: ReplyStatus };

// 先頭の 1 行を固定にする。本文が `/` や `!` で始まっても、相手の CLI にコマンドとして
// 解釈させない（docs/adr/agent-input.md）。空行のあとが本文。マーカー `[hwc:delegate` は
// `[hwc:delegate_reply` の先頭と同じなので、探すときは名前のあとの空白まで含める。
export function delegateText(from: string, prompt: string, reply: boolean): string {
  const ask = reply
    ? `終わったら、hwc MCP の delegate_reply ツールで、target に ${from} を指定して結果を返してください。`
    : "";
  return `[hwc:delegate from=${from}] 別のペインのエージェントからの依頼です。${ask}この行より下が本文です。\n\n${prompt}`;
}

export function delegateReplyText(from: string, status: ReplyStatus, body: string): string {
  return `[hwc:delegate_reply from=${from} status=${status}] 別のペインのエージェントからの返却です。この行より下が本文です。\n\n${body}`;
}

// 照合はマーカーだけで行い、注記の文言には依存しない（文言を変えても読める）。from は空白と `]`
// で区切って取り、ペイン ID の形は縛らない。
const REQUEST = /^\[hwc:delegate from=([^\s\]]+)\][^\n]*\n\n([\s\S]+)$/;
const REPLY =
  /^\[hwc:delegate_reply from=([^\s\]]+) status=(completed|blocked)\][^\n]*\n\n([\s\S]+)$/;

export function parseDelegateMessage(
  text: string,
): { delegate: DelegateInfo; body: string } | null {
  const reply = REPLY.exec(text);
  if (reply !== null) {
    const [, from, status, body] = reply;
    if (from === undefined || body === undefined || body.trim() === "") return null;
    return { delegate: { kind: "reply", from, status: status as ReplyStatus }, body };
  }
  const request = REQUEST.exec(text);
  if (request === null) return null;
  const [, from, body] = request;
  if (from === undefined || body === undefined || body.trim() === "") return null;
  return { delegate: { kind: "request", from }, body };
}

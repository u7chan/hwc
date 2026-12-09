export type ReplyStatus = "completed" | "blocked";

// 別のペインのエージェントから届いた依頼と返却。kind は、依頼（delegate）か返却（delegate_reply）か。
export type DelegateInfo =
  | { kind: "request"; from: string }
  | { kind: "reply"; from: string; status: ReplyStatus };

// 相手が結果を返す経路の案内。tool は hwc の MCP の delegate_reply。shell は、本文を標準入力で
// 渡すコマンドで、command は呼び出すペインの ID までを含む。
export type ReplyGuide = { kind: "tool" } | { kind: "shell"; command: string };

export const TOOL_REPLY_GUIDE: ReplyGuide = { kind: "tool" };

// 前置きは 1 行に収める。shell の本文はモデルが JSON に直さずに済むよう、標準入力で渡させる。
function replyAsk(from: string, guide: ReplyGuide): string {
  if (guide.kind === "tool") {
    return `終わったら、hwc MCP の delegate_reply ツールで、target に ${from} を指定して結果を返してください。`;
  }
  return `終わったら、シェルで ${guide.command} ${from} completed を実行して結果を返してください（判断や入力がないと続けられないときは completed を blocked にする）。本文は標準入力で渡します（<<'HWC_REPLY' のヒアドキュメント）。出力が sent: false のときは理由に従い、届いたか分からないと出たときは再送しないでください。`;
}

// 先頭の 1 行を固定にする。本文が `/` や `!` で始まっても、相手の CLI にコマンドとして
// 解釈させない（docs/adr/agent-input.md）。空行のあとが本文。マーカー `[hwc:delegate` は
// `[hwc:delegate_reply` の先頭と同じなので、探すときは名前のあとの空白まで含める。
export function delegateText(from: string, prompt: string, guide: ReplyGuide | null): string {
  const ask = guide === null ? "" : replyAsk(from, guide);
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

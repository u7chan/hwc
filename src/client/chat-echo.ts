import type { ChatMessage } from "../server/chat/contract";

export type PendingMessage = ChatMessage & {
  from: number;
  waiting: boolean;
  // 送信したときに会話にあったメッセージ数。確定後も送信位置へ戻すために持つ。
  after: number;
  // 猶予内にターンが始まらなかった送信。TUI のコマンドとしてローカルの履歴に残す。
  command: boolean;
  // ask_user の回答を先に見せる控え。コマンド扱いにせず、合成された回答が届くまで残す。
  answer?: boolean;
  // どの質問への回答か。pending が消えたあと、その質問の結果が確定したかを照合する。
  toolUseId?: string;
  // pending から外れた時点で決める、控えを畳む期限。次の質問で延長しない。
  answerReleaseAt?: number;
};

// `!` で打ったシェルの入力は user の発話ではなく shell の行として現れる。送信の基準時刻と確定では、
// 利用者が送ったものとして user と同じに数える（数えないと、既存の入力が次の送信を即座に確定させる）。
function isSentByUser(message: ChatMessage): boolean {
  return message.role === "user" || (message.role === "shell" && message.shellKind === "input");
}

export function latestUserAt(messages: ChatMessage[]): number {
  return messages.reduce(
    (latest, message) => (isSentByUser(message) ? Math.max(latest, message.at) : latest),
    0,
  );
}

// composer から送った `!cmd` が、shell の入力の行では `!` を除いた本文になる。
function sentShellCommand(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("!")) return null;
  const command = trimmed.slice(1).trim();
  return command === "" ? null : command;
}

// 本文は pi 側で trim やテンプレート展開されることがあるため、送信時点の最後の user 発話より後に
// 新しい user 発話が現れたかで対応付ける。
export function isPendingConfirmed(pending: PendingMessage, messages: ChatMessage[]): boolean {
  if (pending.answer) {
    // ask_user の回答は user 発話としてセッションに無い。BFF が tool result から合成する
    // user メッセージが届いたら控えを畳む。質問 id を持たない控えは照合できないので残す。
    if (pending.toolUseId === undefined) return false;
    return messages.some(
      (message) =>
        message.role === "user" &&
        message.synthetic === true &&
        message.askId === pending.toolUseId &&
        message.at > pending.from,
    );
  }
  if (pending.command) {
    // コマンドの本文は展開されない。位置だけで判定すると、次の通常のメッセージでも
    // コマンドの控えが消える。同じ文言の user 発話が現れたときだけ置き換える。
    // `!cmd` は猶予を過ぎてから shell の入力の行として届くことがあるので、同じ本文なら置き換える。
    const shell = sentShellCommand(pending.text);
    return messages.some(
      (message) =>
        message.synthetic !== true &&
        message.at > pending.from &&
        (message.role === "user"
          ? message.text.trim() === pending.text.trim()
          : shell !== null &&
            message.role === "shell" &&
            message.shellKind === "input" &&
            message.text.trim() === shell),
    );
  }
  return messages.some(
    (message) => isSentByUser(message) && message.synthetic !== true && message.at > pending.from,
  );
}

// ask_user の控えは、その質問が pending でなくなったら短い猶予で畳む。BFF が合成する前に
// カードだけが消えた場合（TUI が回答した、Esc された）に 60 秒残さないため。
export const ANSWER_ECHO_GRACE_MS = 2_000;

export function answerEchoReleased(
  pending: PendingMessage,
  activeToolUseId: string | undefined,
): boolean {
  return (
    pending.answer === true &&
    pending.toolUseId !== undefined &&
    pending.toolUseId !== activeToolUseId
  );
}

// 解放済みの控えに一度だけ期限を付け、次の質問が来ても延ばさない。
export function answerEchoReleaseAt(
  pending: PendingMessage,
  activeToolUseId: string | undefined,
  now: number,
): number | undefined {
  if (!answerEchoReleased(pending, activeToolUseId)) return undefined;
  return pending.answerReleaseAt ?? now + ANSWER_ECHO_GRACE_MS;
}

// TUI のコマンド（/reload など）は user 発話を残さず、agent_status も working に
// ならない。待っても isPendingConfirmed では確定しないので、動き出さなかった送信は
// コマンドの控えに切り替える。`!` のシェルは入力の行が猶予より遅れても同じ本文で置き換える。
// working を観測できた echo はターンの確認まで残す。
export const PENDING_TURN_GRACE_MS = 3_000;

export function idleEchoExpired(pending: PendingMessage, now: number): boolean {
  return !pending.waiting && pending.at + PENDING_TURN_GRACE_MS <= now;
}

export type ChatRow = {
  message: ChatMessage;
  // none はセッションのメッセージ。pending は送信中の echo、command はコマンドの控え。
  echo: "none" | "pending" | "command";
  // この行までに並ぶセッションのメッセージ数。圧縮の区切りの位置を決める。
  seen: number;
};

// コマンドの控えは、送信したときに会話へあったメッセージ数を目印に差し込む。単純に末尾へ
// 足すと、次の発話が届いたときにコマンドがその後ろへ回る。
export function chatRows(
  messages: readonly ChatMessage[],
  echoes: readonly PendingMessage[],
): readonly ChatRow[] {
  const commands = new Map<number, PendingMessage[]>();
  const pending: PendingMessage[] = [];
  for (const echo of echoes) {
    if (!echo.command) {
      pending.push(echo);
      continue;
    }
    const anchor = Math.min(Math.max(0, echo.after), messages.length);
    const group = commands.get(anchor);
    if (group === undefined) commands.set(anchor, [echo]);
    else group.push(echo);
  }

  const rows: ChatRow[] = [];
  for (let index = 0; index <= messages.length; index += 1) {
    for (const echo of commands.get(index) ?? []) {
      rows.push({ message: echo, echo: "command", seen: index });
    }
    if (index === messages.length) break;
    rows.push({ message: messages[index]!, echo: "none", seen: index + 1 });
  }
  // 送信中の echo は、まだ届いていないメッセージより後ろに置く。
  for (const echo of pending) {
    rows.push({ message: echo, echo: "pending", seen: messages.length });
  }
  return rows;
}

// 圧縮の区切りはメッセージ境界に置く。同じ境界のコマンド控えは、圧縮より前に送ったものとして
// その手前に残す。末尾の送信中 echo より前を既定にする。
export function compactionInsertIndex(
  rows: readonly ChatRow[],
  compactionAt: number | null,
): number | null {
  if (compactionAt === null) return null;
  const next = rows.findIndex((row) => row.echo === "none" && row.seen > compactionAt);
  if (next !== -1) return next;
  const tail = rows.findIndex((row) => row.echo === "pending");
  return tail === -1 ? rows.length : tail;
}

// 実行中の圧縮の控えは、メッセージの末尾（後から送ったローカル echo より前）に置く。
export function echoInsertIndex(rows: readonly ChatRow[], echoAt: number): number {
  const messageEnd = rows.reduce((end, row, index) => (row.echo === "none" ? index + 1 : end), 0);
  const later = rows.findIndex((row) => row.echo !== "none" && row.message.at > echoAt);
  return later === -1 ? rows.length : Math.max(messageEnd, later);
}

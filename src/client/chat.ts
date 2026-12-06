import type { ChatMessage, ChatPending, ChatSnapshot } from "../server/chat/contract";
import type { AgentStatus, PaneState } from "../server/herdr/state";
import { reportsSessionOnStart } from "../shared/agents";
import { newSessionSnapshot } from "../shared/new-session";
export { newSessionSnapshot };
import { CHAT_POLL_ACTIVE_MS, CHAT_POLL_IDLE_MS } from "./requests/chat";

// 返答が届いている間は短く、動いていない間は長く。隠れている間に読んでも見る人はいない。
export function chatPollDelay(
  status: AgentStatus,
  visibility: DocumentVisibilityState,
): number | null {
  if (visibility === "hidden") return null;
  return status === "working" ? CHAT_POLL_ACTIVE_MS : CHAT_POLL_IDLE_MS;
}

export type PollChange = "load" | "ignore";

// 状態が変わったら、予約を待たずに 1 回読む。間隔を張り直すだけでは、待っている最中の変化に
// 追いつけない（idle の 5 秒待機中にターンが始まると、最初の取得が最大 5 秒遅れる）。
export function pollOnStatusChange(props: {
  last: AgentStatus;
  next: AgentStatus;
  visible: boolean;
}): PollChange {
  // 隠れている間は読まない。復帰したときの 1 回で追いつく。
  if (!props.visible) return "ignore";
  // マウント直後とペイン切替直後は、最初の取得と同じ状態でここへ来る。読み直す理由が無い。
  if (props.next === props.last) return "ignore";
  return "load";
}

// 会話 ID が付く前の表示。描画のたびに作ると、スナップショットを依存にする効果が毎回走る。
export const EMPTY_CHAT: ChatSnapshot = newSessionSnapshot(null);

// 会話 ID はまだ無いが、最初の送信で付く見込みのペイン。hwc が起動した、会話 ID の報告が
// 遅いエージェント（agy・codex）だけが当てはまり、起動直後を空の会話で出す。外で起動した
// ペインは、会話 ID が付くまで実物の会話を隠す理由が無いので、端末出力のままにする
// （docs/adr/codex-integration.md、docs/adr/antigravity-integration.md）。
export function awaitsFirstTurn(
  pane: Pick<PaneState, "agent" | "chat" | "launchedByHwc">,
): boolean {
  return (
    pane.launchedByHwc === true &&
    pane.agent !== null &&
    !pane.chat &&
    !reportsSessionOnStart(pane.agent)
  );
}

export type PaneBody =
  | { kind: "chat"; snapshot: ChatSnapshot }
  | { kind: "skeleton" }
  | { kind: "output" };

// 会話を持たないペイン、会話を読めない間、要対応で端末を見たい間は端末出力を出す。
// 要対応でも応答待ちが読めるときは会話を維持し、カードから端末出力へ切り替える。
export function paneBody(props: {
  chat: boolean;
  blocked: boolean;
  failed: boolean;
  snapshot: ChatSnapshot | null;
  // 利用者が端末出力を選んでいる間だけ true（応答待ちのカードのボタン、見出しの切り替え）。
  showTerminal: boolean;
}): PaneBody {
  if (!props.chat || props.failed) return { kind: "output" };
  // 選んだ間は、Herdr の状態によらず端末出力。agy の質問は blocked にならない
  // ページがあるので、blocked を条件にしない。
  if (props.showTerminal) return { kind: "output" };
  // 応答待ちが読めないときは端末出力へ倒す。誤検知で操作不能にしない。
  if (props.blocked && props.snapshot?.pending === undefined) return { kind: "output" };
  if (props.snapshot === null) return { kind: "skeleton" };
  return { kind: "chat", snapshot: props.snapshot };
}

// 応答待ちのカードは Herdr が blocked の間だけ出す。ツールが実行中の間も transcript の末尾は
// tool_use なので、pending だけでは人間待ちと決められない。例外は agy の質問で、BFF が端末の
// ダイアログと重ねて確かめた待ちだけを返す。Herdr は 2 ページ目以降や Write-in の入力中を
// blocked にしない（docs/adr/antigravity-integration.md）。
export function pendingCard(snapshot: ChatSnapshot | null, blocked: boolean): ChatPending | null {
  if (snapshot === null) return null;
  const { pending } = snapshot;
  if (pending?.kind === "question" && pending.tool === "ask_question") return pending;
  if (!blocked) return null;
  return pending ?? null;
}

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

export type NewSessionReset = {
  at: number;
  etag: string | null;
  messageIds: ReadonlySet<string>;
  compactionAt: number | null;
};

export function newSessionReset(snapshot: ChatSnapshot | null, at: number): NewSessionReset {
  return {
    at,
    etag: snapshot?.etag ?? null,
    messageIds: new Set(snapshot?.messages.map((message) => message.id)),
    compactionAt: snapshot?.compaction?.at ?? null,
  };
}

export function newSessionPending(reset: NewSessionReset, snapshot: ChatSnapshot | null): boolean {
  if (snapshot === null || snapshot.etag === reset.etag) return true;
  // モデル設定などでも etag は変わる。古い発話や圧縮が残る間は新規会話とみなさない。
  if (snapshot.messages.some((message) => reset.messageIds.has(message.id))) return true;
  if (reset.compactionAt !== null && snapshot.compaction?.at === reset.compactionAt) return true;
  // 読み込み前に /new を送った場合、最初に届く古い会話を新規会話として出さない。
  if (reset.etag === null) {
    return (
      snapshot.messages.some((message) => message.at < reset.at) ||
      (snapshot.compaction !== null && snapshot.compaction.at < reset.at)
    );
  }
  return false;
}

// 最後のエージェント側のメッセージ時刻。自分の送信ではバッジを出さない。背景タスクの完了通知は
// 応答ではないので数えない（role を否定で判定すると、通知が増えるたびに新着になる）。
export function latestReplyAt(messages: readonly ChatMessage[]): number | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message !== undefined && (message.role === "agent" || message.role === "error")) {
      return message.at;
    }
  }
  return null;
}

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

// シェルの出力は stdout と stderr に分かれて届く。コピーでは続けて 1 つにする。
export function shellCopyText(message: ChatMessage): string {
  return [message.text, message.shellStderr ?? ""].filter((part) => part !== "").join("\n");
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

export type AgentInfo = { model: string | null; effort: string | null };

// どちらも無ければ札を出さない。片方だけ分かるならそれだけ出す。
export function agentInfo(snapshot: ChatSnapshot | null): AgentInfo | null {
  if (snapshot === null) return null;
  if (snapshot.model === null && snapshot.effort === null) return null;
  return { model: snapshot.model, effort: snapshot.effort };
}

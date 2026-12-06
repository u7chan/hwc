import { useEffect, useRef, useState } from "preact/hooks";
import type {
  ChatCompaction,
  ChatContext,
  ChatFile,
  ChatLink,
  ChatMessage,
  ChatPending,
  ChatSnapshot,
  ChatUsage,
} from "../server/chat/contract";
import type { AgentStatus, PaneState } from "../server/herdr/state";
import { reportsSessionOnStart } from "../shared/agents";
import type { DelegateInfo } from "../shared/delegate-message";
import { messageFileLabel } from "../shared/message-files";
import { newSessionSnapshot } from "../shared/new-session";
export { newSessionSnapshot };
import { CHAT_POLL_ACTIVE_MS, CHAT_POLL_IDLE_MS, readChat } from "./requests/chat";
import { chatFileUrl, previewTextUrl, previewUrl } from "./requests/panes-url";
import { MARKDOWN_MAX_LENGTH, markdownImageHrefs } from "./markdown/parse";
import { startPoll } from "./poll";

// 返答が届いている間は短く、動いていない間は長く。隠れている間に読んでも見る人はいない。
export function chatPollDelay(
  status: AgentStatus,
  visibility: DocumentVisibilityState,
): number | null {
  if (visibility === "hidden") return null;
  return status === "working" ? CHAT_POLL_ACTIVE_MS : CHAT_POLL_IDLE_MS;
}

export type PollChange = "load" | "ignore";

// 本文の相対パスのリンク 1 つの行き先。text は新しいタブ、html はプレビュー、image は
// 拡大ダイアログで、html と image はチップと同じ行き先になる。
export type MessageLinkSource =
  | { kind: "text"; url: string }
  | { kind: "html"; url: string; file: ChatFile }
  | { kind: "image"; url: string; file: ChatFile };

// 本文の表記（href）から行き先を引く。一致しないリンクは原文のまま描かれる。
export function messageLinks(
  paneId: string,
  links: readonly ChatLink[] | undefined,
): ReadonlyMap<string, MessageLinkSource> | undefined {
  if (links === undefined || links.length === 0) return undefined;
  const sources = new Map<string, MessageLinkSource>();
  for (const link of links) {
    if (link.kind === "text") {
      sources.set(link.href, { kind: "text", url: previewTextUrl(paneId, link) });
      continue;
    }
    const file: ChatFile = {
      name: link.name,
      version: link.version,
      kind: link.kind,
      root: link.root,
      ...(link.rootLabel === undefined ? {} : { rootLabel: link.rootLabel }),
    };
    sources.set(link.href, {
      kind: link.kind,
      url: link.kind === "image" ? chatFileUrl(paneId, file) : previewUrl(paneId, file),
      file,
    });
  }
  return sources;
}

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

export type MessageImageSource = { url: string; label: string };

// 本文の画像記法と一致した画像は、その位置に描く。裸のパスだけで拾った画像と、
// 解析しても image ノードにならなかった画像（フェンスの中・解析上限の外）は、
// 本文に位置が無いのでメッセージ末尾の一覧に残す。
export function splitInlineImages(
  paneId: string,
  text: string,
  files: readonly ChatFile[] | undefined,
): { images: Map<string, MessageImageSource>; rest: ChatFile[] } {
  const images = new Map<string, MessageImageSource>();
  const rest: ChatFile[] = [];
  const hasRefs = (files ?? []).some(
    (file) => file.kind === "image" && file.imageRefs !== undefined,
  );
  const drawn =
    hasRefs && text.length <= MARKDOWN_MAX_LENGTH ? markdownImageHrefs(text) : undefined;
  for (const file of files ?? []) {
    const refs =
      file.kind === "image" && file.imageRefs !== undefined && drawn !== undefined
        ? file.imageRefs.filter((ref) => drawn.has(ref))
        : [];
    if (refs.length === 0) {
      rest.push(file);
      continue;
    }
    const source = { url: chatFileUrl(paneId, file), label: messageFileLabel(file.name) };
    for (const ref of refs) images.set(ref, source);
  }
  return { images, rest };
}

// チップとプレビューの見出しに出す名前。根のラベルは表示だけに使い、title は
// 根からの相対パスを出す。同じベース名が別の根にあっても、押す前に見分けられる。
export function messageFileDisplayName(name: string, rootLabel: string | undefined): string {
  const label = messageFileLabel(name);
  return rootLabel === undefined ? label : `${label} · ${rootLabel}`;
}

// チップの種別欄。チェックアウトのファイルは既定なので、種別だけで足りる。
export function messageFileKindLabel(rootLabel: string | undefined): string {
  return rootLabel === undefined ? "HTML" : `HTML · ${rootLabel}`;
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

// pi の footer と同じ丸め。桁が上がる境目で単位を切り替える。
export function formatTokens(count: number): string {
  if (count < 1_000) return count.toString();
  if (count < 10_000) return `${(count / 1_000).toFixed(1)}k`;
  if (count < 1_000_000) return `${Math.round(count / 1_000)}k`;
  if (count < 10_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  return `${Math.round(count / 1_000_000)}M`;
}

// 圧縮前の大きさは数として読ませる。ここだけ 3 桁区切りのままにする。
export function compactionLabel(compaction: ChatCompaction): string {
  if (compaction.tokensBefore === null) return "圧縮";
  return `${compaction.tokensBefore.toLocaleString("en-US")} tokens から圧縮`;
}

// 通知が運ぶ状態は CLI の文字列。知っている 3 つだけ読み替え、それ以外はそのまま見せる。
const TASK_STATUS: Record<string, { label: string; tone: "success" | "attention" | "neutral" }> = {
  completed: { label: "完了", tone: "success" },
  failed: { label: "失敗", tone: "attention" },
  stopped: { label: "停止", tone: "neutral" },
};

export function taskStatusView(status: string | undefined): {
  label: string;
  tone: "success" | "attention" | "neutral";
} {
  if (status === undefined) return { label: "通知", tone: "neutral" };
  return TASK_STATUS[status] ?? { label: status, tone: "neutral" };
}

// 別のペインのエージェントからの依頼と返却の見出し。返却の状態は、色だけに頼らず文言も添える。
// blocked は、委譲元の判断や入力がないと続けられない状態（src/server/mcp-protocol.ts の delegate_reply）。
export function delegateView(delegate: DelegateInfo): {
  noun: "依頼" | "返却";
  status: { label: string; tone: "success" | "attention" } | null;
} {
  if (delegate.kind === "request") return { noun: "依頼", status: null };
  return {
    noun: "返却",
    status:
      delegate.status === "completed"
        ? { label: "完了", tone: "success" }
        : { label: "判断待ち", tone: "attention" },
  };
}

export function contextPercent(context: ChatContext): number | null {
  const { tokens, window } = context;
  if (tokens === null || window === null || window <= 0) return null;
  return (tokens / window) * 100;
}

// pi は 90% 超を危険色にするが、hwc に危険な状態の文字色は無い。バーの長さでも差が出るので
// 段は 1 つに留める。段を増やすなら tokens.css の状態色を見直す。
export function contextTone(percent: number): "secondary" | "attention" {
  return percent > 70 ? "attention" : "secondary";
}

// 100% を超えても数値はそのまま出す。塗りだけをトラックの中に収める。
export function contextFill(percent: number): number {
  return Math.min(100, Math.max(0, percent));
}

// 材料がある分だけ出す。狭いときは「percent → tokens → ? → なし」の順に短くする。
export function contextText(context: ChatContext, narrow: boolean): string | null {
  const { tokens, window } = context;
  const percent = contextPercent(context);

  if (narrow) {
    if (percent !== null) return `${percent.toFixed(1)}%`;
    if (tokens !== null) return formatTokens(tokens);
    if (window !== null) return "?";
    return null;
  }

  if (tokens !== null && window !== null && percent !== null) {
    return `${formatTokens(tokens)}/${formatTokens(window)} (${percent.toFixed(1)}%)`;
  }
  if (tokens !== null) return `${formatTokens(tokens)}/?`;
  if (window !== null) return `?/${formatTokens(window)}`;
  return null;
}

export type ContextMeterView = {
  wide: string;
  narrow: string;
  percent: number | null;
  fill: number;
  tone: "secondary" | "attention";
};

// 1h プロンプトキャッシュの残り。期限は BFF が返した絶対時刻で、描画のたびにサーバーの
// 時計から引く。時間の表示だけで通信は増やさない（docs/adr/claude-integration.md）。
export type CacheView = {
  // 満了しているか。
  expired: boolean;
  // 入力欄・詳細パネルの値。例: `42:18`、満了後は `切れ`。
  wide: string;
  // 狭い表記。例: `42m`、1 分未満は秒、満了後は `切れ`。
  narrow: string;
};

// 期限が無い・不正なら出さない。1 分未満は秒で出し、満了後は「切れ」にする。
export function cacheView(expiresAt: number | null | undefined, now: number): CacheView | null {
  if (expiresAt === null || expiresAt === undefined || !Number.isFinite(expiresAt)) return null;
  const remainingMs = expiresAt - now;
  if (remainingMs <= 0) return { expired: true, wide: "切れ", narrow: "切れ" };
  const totalSeconds = Math.ceil(remainingMs / 1_000);
  if (totalSeconds < 60) {
    return {
      expired: false,
      wide: `0:${String(totalSeconds).padStart(2, "0")}`,
      narrow: `${totalSeconds}s`,
    };
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return {
    expired: false,
    wide: `${minutes}:${String(seconds).padStart(2, "0")}`,
    narrow: `${minutes}m`,
  };
}

// 両方が不明なら何も出さない。片方だけ分かるなら分かる方を出す。
export function contextMeter(context: ChatContext | null): ContextMeterView | null {
  if (context === null) return null;
  const wide = contextText(context, false);
  const narrow = contextText(context, true);
  if (wide === null || narrow === null) return null;
  const percent = contextPercent(context);
  return {
    wide,
    narrow,
    percent,
    fill: percent === null ? 0 : contextFill(percent),
    tone: percent === null ? "secondary" : contextTone(percent),
  };
}

export function contextDetails(
  context: ChatContext,
  usage: ChatUsage | undefined,
): [string, string][] {
  const value = (n: number | null) => (n === null ? "不明" : n.toLocaleString("en-US"));
  const rows: [string, string][] = [
    ["使用量", value(context.tokens)],
    ["設定枠", value(context.window)],
  ];
  if (usage !== undefined) {
    rows.push(
      ["入力", value(usage.input)],
      ["出力", value(usage.output)],
      ["キャッシュ読取", value(usage.cacheRead)],
      ["キャッシュ書込", value(usage.cacheWrite)],
    );
    if (usage.reasoning !== null) rows.push(["推論", value(usage.reasoning)]);
  }
  return rows;
}

type ChatEntry = { paneId: string; snapshot: ChatSnapshot };

export function usePaneChat(
  paneId: string,
  chat: boolean,
  enabled: boolean,
  status: AgentStatus,
): { snapshot: ChatSnapshot | null; failed: boolean; refresh: () => void } {
  const [latest, setLatest] = useState<ChatEntry | null>(null);
  // 失敗したペインを覚える。切り替えた直後に前のペインの失敗を出さない。
  const [failedPane, setFailedPane] = useState<string | null>(null);

  // エージェントが終了したペインは会話を持たない。最後に読んだスナップショットを残すと、
  // シェルに戻ったペインの入力欄へモデル名とコンテキストが残る。
  useEffect(() => {
    if (chat) return;
    setLatest(null);
    setFailedPane(null);
  }, [chat]);

  // 間隔や nudge の判断だけを描画のたびに更新する。effect の依存に入れると、状態が変わる
  // たびに張り直して etag を失い、同じ本文を取り直すことになる。
  const statusRef = useRef(status);
  statusRef.current = status;
  // 直近の予約が前提にした状態。状態変化を拾うためだけに持つ。
  const lastStatus = useRef(status);
  // effect の外から「今すぐ 1 回読む」を呼ぶための口。effect の寿命と一致させる。
  const nudge = useRef<(() => void) | null>(null);
  const reload = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const id = paneId;
    // 経過は effect の中で持ち回る。304 のときは本文を捨てて、この値を保つ。
    let etag: string | null = null;
    lastStatus.current = statusRef.current;

    const poll = startPoll({
      delay: () => {
        lastStatus.current = statusRef.current;
        return chatPollDelay(statusRef.current, document.visibilityState);
      },
      // 状態変化の読み直しに追い越された要求は打ち切る。結果は使わない。
      replace: true,
      // 開いた直後に隠れている場合も読まない。見えるようになったときの 1 回で追いつく。
      resume: (poll) => {
        if (document.visibilityState !== "hidden") poll.load();
      },
      read: (signal) => readChat(id, etag, signal),
      // 304 のときは本文を捨て、条件付き取得の etag を保つ。
      apply: (read) => {
        if (read.kind === "snapshot") {
          etag = read.snapshot.etag;
          setLatest({ paneId: id, snapshot: read.snapshot });
        }
        setFailedPane(read.kind === "unavailable" ? id : null);
      },
      failed: () => setFailedPane(id),
    });

    // 状態が変わったら、予約済みのタイマーを捨ててその場で読む。取得中の要求は打ち切る。
    nudge.current = () => {
      const change = pollOnStatusChange({
        last: lastStatus.current,
        next: statusRef.current,
        visible: document.visibilityState !== "hidden",
      });
      if (change === "load") poll.load();
    };
    reload.current = () => {
      if (document.visibilityState !== "hidden") poll.load();
    };

    return () => {
      nudge.current = null;
      reload.current = null;
      poll.stop();
    };
  }, [paneId, enabled]);

  useEffect(() => {
    nudge.current?.();
  }, [status]);

  // ペインを切り替えた直後に、前のペインの会話を出さない。
  return {
    snapshot: latest?.paneId === paneId ? latest.snapshot : null,
    failed: failedPane === paneId,
    refresh: () => reload.current?.(),
  };
}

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

// シェルの出力は stdout と stderr に分かれて届く。コピーでは続けて 1 つにする。
export function shellCopyText(message: ChatMessage): string {
  return [message.text, message.shellStderr ?? ""].filter((part) => part !== "").join("\n");
}

export type AgentInfo = {
  model: string | null;
  effort: string | null;
  // Codex の承認を自動レビューに任せた起動か。会話からは読めないので、起動の預かりから埋める。
  autoReview?: boolean;
};

// どちらも無ければ札を出さない。片方だけ分かるならそれだけ出す。
export function agentInfo(snapshot: ChatSnapshot | null): AgentInfo | null {
  if (snapshot === null) return null;
  if (snapshot.model === null && snapshot.effort === null) return null;
  return { model: snapshot.model, effort: snapshot.effort };
}

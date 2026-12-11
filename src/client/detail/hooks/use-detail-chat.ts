import { useState } from "preact/hooks";
import type { ChatPending, ChatSnapshot } from "../../../server/chat/contract";
import type { PaneState } from "../../../server/herdr/state";
import type { QuestionAnswer } from "../../../shared/answer";
import type { PaneActivity } from "../../../shared/activity";
import type { FolderTrustInteraction, PermissionInteraction } from "../../../shared/confirmation";
import { usePaneActivity } from "../../activity";
import { askUserAnswerText } from "../../answer";
import {
  agentInfo,
  awaitsFirstTurn,
  EMPTY_CHAT,
  newSessionPending,
  newSessionSnapshot,
  paneBody,
  pendingCard,
  type AgentInfo,
  type NewSessionReset,
  type PaneBody,
} from "../../chat";
import { isPendingConfirmed, latestUserAt, type PendingMessage } from "../../chat-echo";
import { confirmationView, type ConfirmationView } from "../../confirmation";
import { composerDisabled } from "../../input";
import { usePaneOutput } from "../../output";
import { useDefaultModel } from "../../pane/use-default-model";
import { useLaunchModel } from "../../pane/use-launch-model";
import { useOutputVersion } from "../../pane/use-output-version";
import { usePaneChat } from "../../pane/use-pane-chat";
import { usePendingEcho } from "../../pane/use-pending-echo";
import type { PendingEchoInput } from "../../pane/pending-echo";
import { useMessageReveal, type MessageReveal } from "../../reveal";
import { answerQuestion, type AnswerResult } from "../../requests/chat";
import { agentStarted } from "../../starting";
import { usePreviewReplyBadge } from "../../pane/use-preview-reply";

// 会話のセクションが読む状態。入力欄と出力の hook は、ここで決まった本文に従う。
type DetailChatOptions = {
  pane: PaneState;
  // 閉じた確認・権限の id。閉じたものは端末へ倒す。
  dismissedConfirmation: string | null;
  // /new の待ち。反映されるまで新しい会話として描く。
  sessionReset: NewSessionReset | null;
  // 起動時の指定。会話にモデルが載るまでの補いと、既定モデルを読むかの判断に使う。
  launchInfo: AgentInfo | null;
  // プレビューを開いているか。新しい返答の印を出すかの判断に使う。
  previewOpen: boolean;
};

export type DetailChat = {
  serverSnapshot: ChatSnapshot | null;
  refreshChat: () => void;
  activity: PaneActivity | null;
  resetting: boolean;
  // 会話 ID が付く前でも空の会話を出すペインか。見出しの切り替えの出し分けに使う。
  chatToStart: boolean;
  snapshot: ChatSnapshot | null;
  replying: boolean;
  pendingMessages: PendingMessage[];
  addEcho: (echo: PendingEchoInput) => void;
  resetEcho: () => void;
  pendingView: ChatPending | null;
  // 端末出力を選んでいるか。本文・見出しの押下・案内をこの 1 つの値で決める。
  terminalShown: boolean;
  showConversation: () => void;
  chooseTerminal: () => void;
  // 応答待ちのカードから端末出力へ切り替える。カードが無ければ何もしない。
  showPendingTerminal: () => void;
  answerQuestionAndRefresh: (
    target: Extract<ChatPending, { kind: "question" }>,
    answers: QuestionAnswer[],
  ) => Promise<AnswerResult>;
  view: ConfirmationView;
  readOnly: boolean;
  // 入力欄を閉じるか。folder trust の readOnly と、Claude の blocked（質問・権限確認の
  // 待ち）を同じ扱いにする。readOnly と違い、Claude の blocked は本文を端末出力のまま
  // にして、ダイアログへの入力漏れだけを塞ぐ。
  inputDisabled: boolean;
  // 実際に描く本文。確認を出している間は端末出力へ倒す。
  body: PaneBody;
  reveal: MessageReveal | null;
  failed: boolean;
  output: string | null;
  outputTruncated: boolean;
  confirmation: FolderTrustInteraction | null;
  permission: PermissionInteraction | null;
  snapshotInfo: AgentInfo | null;
  defaultInfo: AgentInfo | null;
  defaultInfoLoading: boolean;
  launchModelInfo: AgentInfo | null;
  // 承認を自動レビューに任せた起動か。モデルの補いとは別に、会話が読めた後も保つ。
  autoReview: boolean;
  previewHasNewReply: boolean;
  requestOutputRefresh: () => void;
};

// 会話の取得と、そこから決まる本文・確認の出し分け。端末出力の読み取りは、確認を
// 見分けるのと同じ 1 回の read から取るので、ここで一緒に購読する。
export function useDetailChat(options: DetailChatOptions): DetailChat {
  const { pane, dismissedConfirmation, sessionReset, launchInfo, previewOpen } = options;
  // 応答待ちのカードと、そこから切り替える端末出力。どの tool_use に対して開いたかだけを
  // 覚える。pending が変われば会話へ戻り、消えたあとに古い切り替えも残らない。
  const [terminalFor, setTerminalFor] = useState<string | null>(null);
  // 見出しの切り替えで端末出力を選んでいるか。カードの切り替えと違い、待ちが変わっても
  // 戻さない。保存もしない（開き直せば会話から始まる）。
  const [terminalChosen, setTerminalChosen] = useState(false);
  const { outputVersion, requestOutputRefresh } = useOutputVersion();

  // 要対応の間は端末を見たいので、会話の取得も止める。戻ったらその場で取り直す。
  // ただし Claude・pi・agy・OpenCode の要対応は質問の待ちで、内容は transcript・ask ファイル・
  // サービスの form にある。応答待ちを出すために、blocked の間も 5 秒間隔（chatPollDelay の
  // idle と同じ）で読み続ける。
  const blocked = pane.agentStatus === "blocked";
  const {
    snapshot: serverSnapshot,
    failed: chatFailed,
    refresh: refreshChat,
  } = usePaneChat(
    pane.id,
    pane.chat,
    pane.chat &&
      (!blocked ||
        pane.agent === "claude" ||
        pane.agent === "pi" ||
        pane.agent === "agy" ||
        pane.agent === "opencode"),
    pane.agentStatus,
  );
  // 実行中の段階は pi 拡張の sidecar、Claude は transcript の進行行から取る（docs/adr/pi-integration.md / docs/adr/claude-integration.md）。
  // blocked の間も hook は生かしたままにする。状態の遷移で保持値を捨て、取得は working の
  // 間だけに限る（blocked で effect を外すと、同じターンに戻ったとき古い段階が一瞬出る）。
  const activity = usePaneActivity(
    pane.id,
    (pane.agent === "pi" || pane.agent === "claude") && pane.chat,
    pane.agentStatus,
    pane.agent === "claude",
  );
  const resetting = sessionReset !== null && newSessionPending(sessionReset, serverSnapshot);
  // 会話 ID の報告が遅いエージェント（agy・codex）は、会話 ID が付く前でも空の会話を出す
  // （awaitsFirstTurn）。
  const chatToStart = awaitsFirstTurn(pane);
  const snapshot = resetting
    ? newSessionSnapshot(serverSnapshot)
    : (serverSnapshot ?? (chatToStart ? EMPTY_CHAT : null));
  const replying = pane.agentStatus === "working";
  // 送った本文や ask_user の回答を、ポーリングが返すまでの控えとして積む。入力欄からの送信と、
  // 会話の行から送る依頼で形を揃える。
  const {
    echoes: pending,
    add: addEcho,
    failAnswer: failAnswerEcho,
    reset: resetEcho,
  } = usePendingEcho({ snapshot, replying });
  const pendingView = pendingCard(snapshot, blocked);
  const showTerminal = pendingView !== null && terminalFor === pendingView.toolUseId;
  // 意味は DetailChat の terminalShown が持つ。
  const terminalShown = showTerminal || terminalChosen;
  // どちらの入口から選んでも、本文・見出しの押下・案内を同じ値で決める。
  const showConversation = () => {
    setTerminalFor(null);
    setTerminalChosen(false);
  };
  const chooseTerminal = () => setTerminalChosen(true);
  const showPendingTerminal = () => {
    if (pendingView !== null) setTerminalFor(pendingView.toolUseId);
  };
  // 回答の結果に関わらず、5 秒の取得を待たずに会話を読み直す。成功なら質問が消え、失敗でも
  // 質問が既に無かったなら（409）カードがすぐ消える。
  const answerQuestionAndRefresh = async (
    target: Extract<ChatPending, { kind: "question" }>,
    answers: QuestionAnswer[],
  ) => {
    // pi の ask_user は answer ファイルだけを書き、user 発話をセッションに残さない。
    // POST の応答を待たず、押した瞬間に同じ本文を控えとして積む。失敗したらこの控えだけを
    // 取り消す。成功時は BFF が tool result から合成した user メッセージが届くと畳む。
    const text = target.tool === "ask_user" ? askUserAnswerText(answers) : null;
    const echoAt = Date.now();
    if (text !== null) {
      addEcho({
        text,
        at: echoAt,
        from: latestUserAt(snapshot?.messages ?? []),
        waiting: false,
        after: snapshot?.messages.length ?? 0,
        attachments: [],
        answer: true,
        toolUseId: target.toolUseId,
      });
    }
    const result = await answerQuestion(pane.id, { toolUseId: target.toolUseId, answers });
    if (!result.ok && text !== null) failAnswerEcho(target.toolUseId, echoAt);
    refreshChat();
    return result;
  };
  const normalBody = paneBody({
    chat: pane.chat || chatToStart || resetting,
    blocked,
    failed: chatFailed && !resetting,
    snapshot,
    showTerminal: terminalShown,
  });
  const pendingMessages = pending.filter(
    (item) =>
      (!resetting || sessionReset === null || item.at >= sessionReset.at) &&
      !isPendingConfirmed(item, snapshot?.messages ?? []),
  );

  // agy の承認は、Herdr が blocked と報告しない版でも画面から見つけたいので、会話を
  // 出している間も端末の出力を読む。ただし読み取りに失敗しただけで端末表示へ倒すと、
  // 会話が見えなくなるので、対話の本文がある間は failed を当てない。
  const { read, failed } = usePaneOutput(
    pane.agent === "codex" || pane.agent === "agy" || normalBody.kind === "output" ? pane.id : null,
    outputVersion,
  );
  const interaction = read?.interaction ?? null;
  const view = confirmationView({
    pane,
    interaction,
    dismissedId: dismissedConfirmation,
    failed: failed && !(pane.agent === "agy" && normalBody.kind === "chat"),
    pending: snapshot?.pending !== undefined,
  });
  const readOnly = view !== "normal";
  // 意味は DetailChat の inputDisabled が持つ。
  const inputDisabled = composerDisabled(
    pane,
    readOnly,
    pendingView?.kind === "question" && pendingView.tool === "ask_question",
  );
  const body = readOnly ? { kind: "output" as const } : normalBody;
  const previewHasNewReply = usePreviewReplyBadge(
    previewOpen,
    body.kind === "chat" ? body.snapshot.messages : null,
  );
  // 新しく届いた返答を一度に描くと、長いときに先頭がスクロールの外へ流れる。
  // 演出は会話を出している間だけ。初期表示と入れ替えでは再生しない。
  // /new のマスク中は空の表示用スナップショットなので、比較させない。渡すと
  // マスクが解けて元の会話へ戻るときに末尾の返答を追記と誤認する。
  const reveal = useMessageReveal(resetting || body.kind !== "chat" ? null : body.snapshot);
  const confirmation =
    view === "confirm" && interaction?.kind === "folder-trust" ? interaction : null;
  const permission =
    view === "permission" && interaction?.kind === "permission" ? interaction : null;
  const output = read?.text ?? null;
  const snapshotInfo = agentInfo(snapshot);
  // 既定モデルで起動した pi は、会話にモデルが載るまで何も出せない。チャット画面を
  // 開いている間だけ既定を読み、スケルトンで待ちを示す。
  const defaultInfo = useDefaultModel(
    pane.id,
    pane.agent === "pi" &&
      pane.chat &&
      !readOnly &&
      body.kind === "chat" &&
      snapshot !== null &&
      snapshotInfo === null &&
      launchInfo === null,
  );
  // 会話を読めないペインは、hwc が預かっている起動時の指定でモデルを補う（docs/adr/agent-launch.md）。
  // agy は会話 ID が付くまで pane.chat が false のままなので、起動の完了と同じ判定を使う。
  // 会話にモデルが載るまで補う条件。Codex は承認の指定も見たいので、その間だけではなく
  // 起動している間ずっと同じ 1 回の取得から両方を導く。
  const needsLaunchModel =
    snapshotInfo === null && launchInfo === null && defaultInfo.info === null;
  const launchModel = useLaunchModel(
    pane.id,
    agentStarted(pane) && !readOnly && (needsLaunchModel || pane.agent === "codex"),
  );
  const launchModelInfo = needsLaunchModel ? launchModel : null;
  const autoReview = launchModel?.autoReview === true;

  return {
    serverSnapshot,
    refreshChat,
    activity,
    resetting,
    chatToStart,
    snapshot,
    replying,
    pendingMessages,
    addEcho,
    resetEcho,
    pendingView,
    terminalShown,
    showConversation,
    chooseTerminal,
    showPendingTerminal,
    answerQuestionAndRefresh,
    view,
    readOnly,
    inputDisabled,
    body,
    reveal,
    failed,
    output,
    outputTruncated: read?.truncated === true,
    confirmation,
    permission,
    snapshotInfo,
    defaultInfo: defaultInfo.info,
    defaultInfoLoading: defaultInfo.loading,
    launchModelInfo,
    autoReview,
    previewHasNewReply,
    requestOutputRefresh,
  };
}

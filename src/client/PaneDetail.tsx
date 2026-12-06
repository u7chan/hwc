import { createPortal, type Ref } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ChatAttachment, ChatFile, ChatPending } from "../server/chat/contract";
import type { PaneState } from "../server/herdr/state";
import type { QuestionAnswer } from "../shared/answer";
import type { FileTreeEntry } from "../shared/file-tree";
import type { GitSync } from "../shared/git";
import { attachmentKindOfFileName } from "../shared/attachments";
import {
  activityLabel,
  activitySnippet,
  activityTarget,
  showActivityFrame,
  usePaneActivity,
} from "./activity";
import { answerQuestion, editMessage } from "./requests/chat";
import { uploadAttachment } from "./requests/panes";
import { askUserAnswerText } from "./answer";
import { attachmentStore } from "./attachment-store";
import { FILE_REFERENCE_TYPE, fileReference } from "./file-reference";
import type { FileTreeAppearance } from "./file-tree-display";
import { fileTreeStore } from "./file-tree-store";
import {
  SEND_FAILED_NOTICE,
  SHELL_BUSY_NOTICE,
  STOP_FAILED_NOTICE,
  uploadFailureNotice,
} from "./attachments";
import {
  agentInfo,
  awaitsFirstTurn,
  cacheView,
  contextMeter,
  EMPTY_CHAT,
  isPendingConfirmed,
  latestUserAt,
  newSessionPending,
  newSessionReset,
  newSessionSnapshot,
  type NewSessionReset,
  paneBody,
  pendingCard,
  usePaneChat,
} from "./chat";
import { composerDisabled, waitingAgentName } from "./input";
import { useMessageReveal } from "./reveal";
import {
  type CommandId,
  commandAvailable,
  commandBlockReasonFor,
  commandCandidates,
  commandLabel,
  COMMAND_BLOCK_NOTES,
  compactAlreadyDone,
  COMPACTED_NOTICE,
  isCompactCommand,
  startsNewSession,
  supportsCommand,
  type PaneOutputHandle,
} from "./commands";
import { useCopy } from "./copy";
import { filterProjects, highlightedProject } from "./projects";
import { ModelSwitchDialog } from "./ModelSwitchDialog";
import { modelSwitchBlockReason } from "./model-switch";
import { NewSessionConfirm } from "./NewSessionConfirm";
import { ProjectDialog } from "./ProjectDialog";
import { useProjects } from "./use-projects";
import { ArrowDownIcon, StatusMark } from "./icons";
import { useElementWidth } from "./app/use-element-width";
import { isLiveOutputAgent, liveOutputTurn, usePaneOutput } from "./output";
import { LiveOutput } from "./pane/live-output";
import { ChatLog } from "./pane/chat-log";
import { OutputSkeleton } from "./pane/empty";
import { FilePreview } from "./pane/file-preview";
import { FileTree } from "./pane/file-tree";
import { FileTreeResizer } from "./pane/file-tree-resizer";
import { LiveStatus } from "./pane/live-status";
import { PaneComposer } from "./pane/pane-composer";
import { PaneHead, type HeadMenu } from "./pane/pane-head";
import { TerminalOutput } from "./pane/terminal-output";
import { useAttachments } from "./pane/use-attachments";
import { useComposer } from "./pane/use-composer";
import { type ComposerSend, canSubmitComposer, composerSend } from "./pane/composer-send";
import { useComposerHeight } from "./pane/use-composer-height";
import { useFilePreview } from "./pane/use-file-tree";
import { useFileTreePanel } from "./pane/use-file-tree-panel";
import { useTemplates } from "./pane/use-templates";
import { useCompactionEcho } from "./pane/use-compaction-echo";
import { useDefaultModel } from "./pane/use-default-model";
import { useLaunchModel } from "./pane/use-launch-model";
import { canEditMessage, editFailureNotice } from "./edit";
import { useOutputFollow } from "./pane/use-output-follow";
import { useOutputVersion } from "./pane/use-output-version";
import { usePendingEcho } from "./pane/use-pending-echo";
import { usePreviewReplyBadge } from "./pane/use-preview-reply";
import { useSelectionToolbar } from "./pane/use-selection-toolbar";
import { usePullRequest } from "./pull-request";
import { confirmationView, type ConfirmationAttempt } from "./confirmation";
import { PaneConfirmation } from "./PaneConfirmation";
import { PanePermission } from "./PanePermission";
import { canSend, canStop } from "./reply";
import type { PermissionDecision } from "../shared/confirmation";
import { isShellPane, type PaneContext } from "./select";
import { SelectionToolbar } from "./SelectionToolbar";
import { TemplateDialog } from "./TemplateDialog";
import { selectionCopyText } from "./selection-copy";
import { type PaneLaunchView, agentStarted } from "./starting";

const NEW_SESSION_TIMEOUT_MS = 60_000;

type PaneDetailProps = {
  pane: PaneState;
  context: PaneContext;
  compact: boolean;
  // 端末出力の ANSI 色を補正する基準。
  scheme: "light" | "dark";
  treeAppearance: FileTreeAppearance;
  // 枠線がハイライトしている、操作の対象になっているセルか。キーの対象を 1 つに絞る。
  current: boolean;
  // 親ペインの印をセル見出しに出す。
  parentPaneIds: ReadonlySet<string>;
  // 会話に出す別のペインの名前。閉じたペインは null。
  paneNameOf: (paneId: string) => string | null;
  // スペースのブランチ。PR のチップもこの値で引く。
  branch: string | null;
  // 上流との差。ブランチの横に添える。
  sync: GitSync | null;
  spaceMenu: HeadMenu;
  // open は、一覧から開いたメニューを含めない。
  paneMenu: HeadMenu;
  // working になってからの経過ミリ秒。working でないか、開始を観測していないときは null。
  waitingMs: number | null;
  // サーバーの時計で刻んだ「今」。キャッシュの残り時間を描画のたびにここから引く。
  now: number;
  // シェルの前景プロセスが動いているか。停止ボタンの出し分けにだけ使う。
  running: boolean;
  sending: boolean;
  // 作ったばかりで起動を頼んだペイン。入力欄の形と送信の可否を決める。
  launch: PaneLaunchView | null;
  dismissedConfirmation: string | null;
  confirmationAttempts: ReadonlyMap<string, ConfirmationAttempt>;
  onConfirmFolderTrust: (id: string) => void;
  onConfirmPermission: (id: string, decision: PermissionDecision) => void;
  onDismissConfirmation: (id: string) => void;
  // クリア後の読み直しだけ、この詳細の実行口を一覧から使う。
  outputRef: Ref<PaneOutputHandle>;
  onSubmit: (text: string, attachments: string[]) => Promise<boolean>;
  onStop: () => Promise<boolean>;
  // シェルのペインでエージェントを起動する。
  onStartAgent: () => void;
  // このペインの会話を、新しいペインの別のエージェントへ引き継ぐダイアログを開く。
  onHandoff: () => void;
  // このペインへの引継ぎ文を送らなかった・届いたか分からないときの通知。
  handoffNotice: string | null;
  // 拒否された引継ぎ文を、同じ内容でもう一度送れるか。
  canRetryHandoff: boolean;
  onRetryHandoff: () => void;
  onDismissHandoffNotice: () => void;
  // ツリーのフォルダを作業ディレクトリにしたスペースを作る。path はツリーの根からの相対パス。
  onCreateSpace: (path: string) => void;
  // 起動に失敗したペインで、同じ指定でもう一度頼む。
  onRetryLaunch: () => void;
  // 起動を諦め、残ったシェルとして使う。
  onUseShell: () => void;
  // 拡大はダイアログで行う。セルの中に置くと containment の内側に閉じる。
  onOpenImage: (url: string, name: string) => void;
  // HTML のプレビューは、タブの 1 つとして会話の外に出す。
  onOpenPreview: (file: ChatFile) => void;
};

export function PaneDetail(props: PaneDetailProps) {
  const {
    pane,
    context,
    compact,
    scheme,
    treeAppearance,
    current,
    parentPaneIds,
    paneNameOf,
    branch,
    sync,
    spaceMenu,
    paneMenu,
    waitingMs,
    now,
    running,
    sending,
    launch,
    dismissedConfirmation,
    confirmationAttempts,
    onConfirmFolderTrust,
    onConfirmPermission,
    onDismissConfirmation,
    onSubmit,
    onStop,
    onOpenImage,
    onOpenPreview,
  } = props;
  // ツリーを横に並べるかは、ウィンドウではなく実際のセル幅で決める。狭いセルでは
  // 会話の上に重ねる。
  const { ref: widthRef, width: frameWidth } = useElementWidth<HTMLDivElement>();
  const {
    view: fileTree,
    buttonRef: filesButtonRef,
    open: treeOpen,
    sideBySide,
    overlay: treeOverlay,
    shown: treeShown,
    closing: treeClosing,
    focusRequest: treeFocus,
    close: closeTree,
    toggle: toggleTree,
  } = useFileTreePanel({ paneId: pane.id, current, frameWidth, treeWidth: treeAppearance.width });
  const previewPath = useFilePreview(pane.id);
  // ライブ更新でスペースの根が変わると、取得済みの相対パスと選択中のファイルの意味が
  // 変わる。次の取得から新しい根で解決するよう、store の根を合わせる。
  useEffect(() => {
    fileTreeStore.syncRoot(pane.id, props.context.workspacePath);
  }, [pane.id, props.context.workspacePath]);
  // 狭いセルで選択したときだけ、プレビューへフォーカスを移す。
  const [previewFocus, setPreviewFocus] = useState<{ focus: boolean }>({ focus: false });
  const previewOpen = previewPath !== null;
  // 会話は DOM に残してスクロール位置を保ち、表示だけを差し替える。
  const chatHidden = treeOverlay || previewOpen;
  const [stopping, setStopping] = useState(false);
  // ツリーや質問でプレビューを外しても、同じターンなら手動で畳んだ選択を保つ。
  const [collapsedOutputTurn, setCollapsedOutputTurn] = useState<string | null>(null);
  const [switchOpen, setSwitchOpen] = useState(false);
  const { outputVersion, requestOutputRefresh } = useOutputVersion();

  const [sessionReset, setSessionReset] = useState<NewSessionReset | null>(null);
  // 入力欄の状態と遷移は useComposer が持つ。ここは添付と定型文の取得だけを残す。
  const attachments = useAttachments(pane.id);
  // + メニューの「定型文を引用」を押せるかだけに使う。読めなければ押せる側に倒す。
  const templates = useTemplates(!isShellPane(pane));

  // 要対応の間は端末を見たいので、会話の取得も止める。戻ったらその場で取り直す。
  // ただし Claude・pi・agy の要対応は質問の待ちで、内容は transcript か ask ファイルにある。
  // 応答待ちを出すために、blocked の間も 5 秒間隔（chatPollDelay の idle と同じ）で
  // 読み続ける。
  const blocked = pane.agentStatus === "blocked";
  const {
    snapshot: serverSnapshot,
    failed: chatFailed,
    refresh: refreshChat,
  } = usePaneChat(
    pane.id,
    pane.chat,
    pane.chat &&
      (!blocked || pane.agent === "claude" || pane.agent === "pi" || pane.agent === "agy"),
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
  // 分割セルも含め、見出しの PR は一覧と同じ取得結果を共有する。同じスペースを複数の
  // セルに出しても GET は 1 回で、可視復帰で更新された値がそのままチップにも出る。
  const pullRequest = usePullRequest(context.workspaceId, branch, sync?.upstreamBranch ?? null);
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
    add: echoPending,
    failAnswer: failAnswerEcho,
    reset: resetPending,
  } = usePendingEcho({ snapshot, replying });
  // 応答待ちのカードと、そこから切り替える端末出力。どの tool_use に対して開いたかだけを
  // 覚える。pending が変われば会話へ戻り、消えたあとに古い切り替えも残らない。
  const pendingView = pendingCard(snapshot, blocked);
  const [terminalFor, setTerminalFor] = useState<string | null>(null);
  const showTerminal = pendingView !== null && terminalFor === pendingView.toolUseId;
  // 見出しの切り替えで端末出力を選んでいるか。カードの切り替えと違い、待ちが変わっても
  // 戻さない。保存もしない（開き直せば会話から始まる）。
  const [terminalChosen, setTerminalChosen] = useState(false);
  // どちらの入口から選んでも、本文・見出しの押下・案内を同じ値で決める。
  const terminalShown = showTerminal || terminalChosen;
  const showConversation = () => {
    setTerminalFor(null);
    setTerminalChosen(false);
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
      echoPending({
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

  useEffect(() => {
    if (sessionReset === null) return;
    // TUI コマンドの成否は返らないため、反映されなければサーバーの表示へ戻す。
    const timer = window.setTimeout(
      () => setSessionReset(null),
      Math.max(0, sessionReset.at + NEW_SESSION_TIMEOUT_MS - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [sessionReset]);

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
  // 入力欄を閉じるか。folder trust の readOnly と、Claude の blocked（質問・権限確認の
  // 待ち）を同じ扱いにする。readOnly と違い、Claude の blocked は本文を端末出力のまま
  // にして、ダイアログへの入力漏れだけを塞ぐ。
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
  // 起動を頼んだペインは、スナップショットがエージェントを示す前でもエージェント仕様で扱う。
  // 起動中は送信・添付・コマンドを受け付けず、準備ができたら送信を開ける。
  const launchPending = launch !== null && launch.phase !== "ready";
  const launching = launch?.phase === "launching" && !readOnly;
  const launchBlocked = launchPending && !readOnly;
  const confirmation =
    view === "confirm" && interaction?.kind === "folder-trust" ? interaction : null;
  const permission =
    view === "permission" && interaction?.kind === "permission" ? interaction : null;
  const output = read?.text ?? null;
  const outputEmpty = output !== null && output.trim() === "";
  const liveOutputAgent = isLiveOutputAgent(pane.agent) ? pane.agent : null;
  const previewLiveOutput =
    liveOutputAgent !== null &&
    body.kind === "chat" &&
    !chatHidden &&
    !launching &&
    pendingView === null;
  const outputTurn = previewLiveOutput && !failed ? liveOutputTurn(pane, body, stopping) : null;
  // /compact の開始を観測できたときだけ、完了までの所要時間をログに添える。
  // リロードやペイン切り替えでは失う（永続化は別スコープ）。
  const compactionAt = snapshot?.compaction?.at ?? null;
  const {
    compactionRun,
    compactionEcho,
    compactionDuration,
    compactionElapsedMs,
    markCompaction,
    clearCompaction,
    resetCompaction,
  } = useCompactionEcho({ compactionAt, replying });
  const compacting = !resetting && compactionRun !== null;
  const visibleCompactionEcho = resetting ? null : compactionEcho;
  const chatEmpty =
    body.kind === "chat" &&
    body.snapshot.messages.length === 0 &&
    body.snapshot.compaction === null &&
    pendingMessages.length === 0 &&
    pendingView === null &&
    !compacting &&
    visibleCompactionEcho === null &&
    !replying;
  const empty =
    !launching && (body.kind === "chat" ? chatEmpty : body.kind === "output" && outputEmpty);
  const launchInfo =
    launch === null || (launch.model === null && launch.effort === null)
      ? null
      : { model: launch.model === null ? null : launch.model.id, effort: launch.effort };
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
  const launchModelInfo = useLaunchModel(
    pane.id,
    agentStarted(pane) &&
      !readOnly &&
      snapshotInfo === null &&
      launchInfo === null &&
      defaultInfo.info === null,
  );
  const info = snapshotInfo ?? launchInfo ?? defaultInfo.info ?? launchModelInfo;
  const infoLoading = info === null && defaultInfo.loading;
  // モデルと effort が無くても、コンテキストの材料があれば行を出す。
  const meter = contextMeter(snapshot?.context ?? null);
  const cache = cacheView(snapshot?.cacheExpiresAt, now);
  const content = body.kind === "chat" ? body.snapshot.messages : output;

  const scroller = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  // 入力欄の高さ・キャレット・開閉は hook が持つ。中身に合わせて測り直す条件も
  // そこに閉じてある（描画の前に合わせないと、iOS で入力欄が跳ねる）。
  const height = useComposerHeight({ compact, inputDisabled });
  const { selectionToolbar, quoting, dismissSelection, closeToolbar } = useSelectionToolbar({
    paneId: pane.id,
    scroller,
    frame,
  });

  const shell = isShellPane(pane) && launch === null;

  // 作ったペインは、閉じたダイアログの続きでそのまま打ち始められるように焦点を移す。
  // iOS は非同期の後にキーボードを出さないことがあるので、焦点だけを合わせる。
  useEffect(() => {
    if (launch === null || launch.phase !== "launching") return;
    height.field.current?.focus();
  }, [launch === null ? null : launch.phase]);

  const { copiedId, copy } = useCopy();
  const copied = copiedId === "pane";
  const copyId = () => copy("pane", pane.id);

  // 添付の保存。ペインを切り替えても止めない。送り先が消えたときだけ App が中断する。
  // 失敗したときだけ、入力欄の上に出す文言を返す（表示は composer が持つ）。
  const uploadFile = async (file: File): Promise<string | null> => {
    const { key, controller } = attachmentStore.begin(pane.id, file.size);

    const result = await uploadAttachment(pane.id, file, controller.signal);
    if (result.ok) {
      attachmentStore.settle(pane.id, key, result.name);
      return null;
    }
    // 外された添付は一覧から既に消えている。その失敗は知らせない。
    if (controller.signal.aborted) return null;
    attachmentStore.remove(pane.id, key);
    return uploadFailureNotice(result.status, attachmentKindOfFileName(file.name));
  };

  // 入力欄まわりの state は useComposer が持つ。添付と定型文の取得、送信と編集の API 呼び出しは
  // ここに残す。
  const composer = useComposer({
    pane,
    shell,
    inputDisabled,
    launchBlocked,
    sending,
    attachments,
    selection: { toolbar: selectionToolbar, dismiss: dismissSelection },
    input: {
      field: height.field,
      pendingCaret: height.pendingCaret,
      fit: height.fit,
      expanded: height.expanded,
    },
    upload: uploadFile,
  });
  const editTarget =
    snapshot?.messages.find((message) => message.id === composer.edit?.messageId) ?? null;
  const compactDone = snapshot !== null && compactAlreadyDone(snapshot);
  // 添付を持っている間は候補を出さない。候補を選ぶと本文が消えるので、貼った画像と
  // 書きかけの指示が別々のメッセージに分かれてしまう。引用は下書きの一部なので、
  // 本文の先頭が `/` でなければ候補は出ない。空の会話と圧縮済みは commandAvailable が見る。
  // 起動中も出すと、選んだ時点で下書きがチップに変わり消える。準備ができるまで出さない。
  const candidates =
    composer.edit === null &&
    !launchBlocked &&
    !inputDisabled &&
    attachments.length === 0 &&
    compactionRun === null
      ? commandCandidates(pane, composer.draft, snapshot)
      : [];
  // `@` の候補を出すかの判断は composer が持つ。取り直すのは候補を出す間だけ。
  const projects = useProjects(pane.id, composer.mention !== null);
  const suggestions =
    composer.mention !== null && !composer.mentionClosed && projects.load.kind === "ready"
      ? filterProjects(projects.load.projects, composer.mention.query)
      : [];
  const suggested = highlightedProject(suggestions, composer.mentionHighlight);
  const uploading = attachments.some((item) => item.name === null);
  const editSendable =
    composer.edit !== null &&
    composer.edit.text.trim() !== "" &&
    pane.agentStatus !== "working" &&
    !composer.edit.sending;
  const sendable =
    composer.edit !== null
      ? editSendable
      : canSend({
          uploading,
          chip: composer.activeChip,
          replying,
          draft: composer.draft,
          attachments: attachments.length,
        });
  const sendingAny = sending || composer.edit?.sending === true;
  // 停止は入力が空のときだけ出す。文字・添付・引用があれば、送信は実行中への追加指示になる。
  const stop =
    composer.edit === null &&
    canStop({
      replying,
      agent: pane.agent,
      running,
      draft: composer.draft,
      attachments: attachments.length,
      chip: composer.activeChip,
    });
  const busy = sendingAny || stopping;
  // 送信してよいかはボタンと Enter で同じ判定を使う。停止の応答待ちに Enter を押しても
  // 送らず、下書きは残る（Issue #524）。
  const canSubmit = canSubmitComposer({
    inputDisabled,
    launchBlocked,
    sending: sendingAny,
    stopping,
    stop,
    sendable,
  });
  const placeholder =
    composer.edit !== null
      ? "この発言を編集"
      : composer.activeChip === "compact"
        ? "圧縮の指示（任意）"
        : shell
          ? "コマンドを入力"
          : "メッセージを入力";
  // 圧縮のチップ中は入力欄が指示になる。長い定型文を引用する先ではない。
  const templateBlock =
    composer.edit === null && composer.activeChip === "compact" ? "圧縮の指示には使えません" : null;
  // 起動の行は、待ちと失敗の間だけ出す。準備ができたら入力欄だけを残す。
  const launchNote = launchPending ? launch : null;

  // 前景でコマンドが動いていると Herdr は起動を受け付けない。先に止めてもらう。
  const startAgent = () => {
    if (running) {
      composer.setNotice(SHELL_BUSY_NOTICE);
      return;
    }
    props.onStartAgent();
  };

  useLayoutEffect(() => {
    if (confirmation !== null && scroller.current) scroller.current.scrollTop = 0;
  }, [confirmation?.id]);

  const { atBottom, setPinned, jumpToLatest, onScroll } = useOutputFollow({
    scroller,
    quoting,
    outputRef: props.outputRef,
    requestOutputRefresh,
    content,
    replying,
    pendingCount: pendingMessages.length,
    revealLength: reveal?.text.length,
    notice: composer.notice,
    compactionRun,
    compactionEcho,
    confirmation,
  });

  // 外した添付は送らない。進行中のアップロードも止める。保存先のファイルは消さない。
  const removeAttachment = (key: string) => attachmentStore.remove(pane.id, key);

  const submitInput = async (text: string, names: string[]): Promise<boolean> => {
    const newSession = startsNewSession(pane, serverSnapshot, text, names);
    if (newSession) setSessionReset(newSessionReset(serverSnapshot, Date.now()));
    const sent = await onSubmit(text, names);
    if (newSession) {
      if (sent) {
        resetPending();
        resetCompaction();
      } else setSessionReset(null);
      refreshChat();
    }
    return sent;
  };

  // 入力欄・チップ・メニューからの送信は、この 1 本を通す。前の失敗を消して入力を
  // 閉じ、送り、送れたら最新へ戻してから、起点ごとの後片付けを呼ぶ。違うのは
  // 「何を送るか」と「送ったあとの状態」だけ。
  const deliver = async (send: ComposerSend, sent: (at: number) => void) => {
    composer.beginSend();
    if (!(await submitInput(send.text, send.names))) {
      composer.setNotice(SEND_FAILED_NOTICE);
      return;
    }
    // 猶予は送信が通った時点から測る。POST が遅いときに、届く前の echo を畳まない。
    const at = Date.now();
    // 送れたときだけ最新へ戻す。失敗したら読み返していた位置を保つ。
    setPinned(true);
    sent(at);
  };

  const sendEdit = async () => {
    if (composer.edit === null || composer.edit.sending || inputDisabled || launchBlocked) return;
    if (composer.edit.text.trim() === "") return;
    if (pane.agentStatus === "working") {
      composer.setNotice("実行中は編集できません");
      return;
    }
    const pendingEdit = { ...composer.edit, sending: true };
    composer.beginSend();
    composer.setEdit(pendingEdit);
    const result = await editMessage(
      pane.id,
      pendingEdit.messageId,
      pendingEdit.requestId,
      pendingEdit.text,
    );
    if (result.ok) {
      composer.setEdit(null);
      setPinned(true);
      refreshChat();
      return;
    }
    composer.setEditSending(false);
    composer.setNotice(editFailureNotice(result.error, result.rewound));
    if (result.rewound) refreshChat();
  };

  const sendText = async () => {
    if (composer.edit !== null) {
      void sendEdit();
      return;
    }
    if (!canSubmit) return;
    const send = composerSend({ kind: "draft", draft: composer.draft, attachments });
    // 控えのチップは手元の File のサイズで描く。次のスナップショットで実バイト数に置き換わる。
    const echoed: ChatAttachment[] = attachments.flatMap((item) =>
      item.name === null ? [] : [{ name: item.name, size: item.size }],
    );
    // 添付があると BFF が注記を後ろに付けるので、pi では /compact でもコマンドにならない。
    const compactCommand = attachments.length === 0 && isCompactCommand(send.text);
    const newCommand = startsNewSession(pane, serverSnapshot, send.text, send.names);
    if (compactCommand && compactDone) {
      composer.setNotice(COMPACTED_NOTICE);
      return;
    }
    const baselineAt = snapshot?.compaction?.at ?? null;
    const from = latestUserAt(snapshot?.messages ?? []);
    const waiting = replying;
    const after = snapshot?.messages.length ?? 0;
    // 送れたときだけ空にする。失敗したら本文も添付も残す。
    await deliver(send, (at) => {
      composer.clearDraft();
      attachmentStore.clear(pane.id);
      // シェルペインには会話が無い。控えを積むと、同じペインで後から起動した
      // エージェントの会話に、シェルで打ったコマンドが並ぶ。送信は端末にだけ届ける。
      if (!shell) {
        // /compact は user メッセージを残さない。送信カードを積むと最大 60 秒残るので、
        // 代わりに圧縮中の行を出す。
        if (compactCommand) {
          markCompaction(baselineAt, send.text);
        } else if (!newCommand) {
          echoPending({ text: send.text, at, from, waiting, after, attachments: echoed });
        }
      }
    });
  };

  const stopWorking = async () => {
    if (stopping || !stop) return;
    setStopping(true);
    composer.setNotice(null);
    if (!(await onStop())) composer.setNotice(STOP_FAILED_NOTICE);
    setStopping(false);
  };

  // 手動 compaction は Herdr の working にならないため、失敗しても agent_status から
  // 判別できない。10 分の上限だけに頼らず、進捗行から Esc を送ってローカルの開始記録を
  // 畳めるようにする。
  const cancelCompaction = async () => {
    if (stopping) return;
    setStopping(true);
    composer.setNotice(null);
    if (await onStop()) {
      clearCompaction();
    } else composer.setNotice(STOP_FAILED_NOTICE);
    setStopping(false);
  };

  // /new は user 発話を残さないので、送信中バブルを積むと最大 60 秒残る。
  // compact は draft を指示として後ろに付ける。送れたときだけ両方空にする。
  const sendCommand = async (id: CommandId) => {
    if (composer.edit !== null) return;
    if (inputDisabled || launchBlocked || sending || replying || compactionRun !== null) return;
    if (id === "compact" && compactDone) {
      composer.setNotice(COMPACTED_NOTICE);
      return;
    }
    const send = composerSend({ kind: "chip", id, draft: composer.draft });
    const baselineAt = snapshot?.compaction?.at ?? null;
    await deliver(send, () => {
      composer.setChip(null);
      composer.setDraft("");
      if (id === "compact") markCompaction(baselineAt, send.text);
    });
  };

  // メニューからはコマンド文字列だけを送る。書きかけの draft・添付は次の
  // メッセージのために残す（チップのように draft を指示には使わない）。
  const menuCommandAvailable = (id: CommandId): boolean =>
    composer.edit === null &&
    !inputDisabled &&
    !launchBlocked &&
    !sending &&
    compactionRun === null &&
    commandAvailable(id, pane, snapshot);

  const runMenuCommand = async (id: CommandId) => {
    if (composer.edit !== null || !menuCommandAvailable(id)) return;
    const send = composerSend({ kind: "menu", id });
    const baselineAt = snapshot?.compaction?.at ?? null;
    await deliver(send, () => {
      composer.setChip(null);
      if (id === "compact") markCompaction(baselineAt, send.text);
    });
  };

  const menuCommandHint = (id: CommandId): string => {
    if (sending) return "送信中は使えません";
    if (compactionRun !== null) return "圧縮中は使えません";
    if (pane.agentStatus === "working") return "実行中は使えません";
    const reason = commandBlockReasonFor(id, snapshot);
    if (reason !== null) return COMMAND_BLOCK_NOTES[reason];
    return id === "new" ? "このペインで会話を始め直す" : "履歴を要約して縮める";
  };

  // モデルと effort の切り替えは、メニューの項目から開くダイアログで行う。コマンド文字列を
  // 入力欄から送る /new・/compact とは違い、選んだ内容を BFF へ渡す。
  const modelSwitchReason =
    pane.agent === "claude" &&
    (composer.edit !== null ||
      inputDisabled ||
      launchBlocked ||
      sending ||
      replying ||
      compactionRun !== null)
      ? "操作中は使えません"
      : modelSwitchBlockReason(pane);
  const modelSwitch =
    pane.agent === "claude"
      ? {
          label: "モデルとエフォートを変更",
          available: modelSwitchReason === null,
          hint: modelSwitchReason ?? "会話を保ったまま、次の応答から切り替える",
          run: () => {
            if (modelSwitchReason === null) setSwitchOpen(true);
          },
        }
      : null;

  // 会話ビューの要件は引継ぎ元だけに課す。Codex と Antigravity の新しいペインは、最初の送信まで
  // 会話 ID が無い。無効化は案内で、送る直前の照合は BFF が行う。
  const handoffWorking = pane.agentStatus === "working";
  const handoff =
    pane.agent !== null && pane.chat
      ? {
          label: "別のエージェントで続ける",
          available: !handoffWorking,
          hint: handoffWorking
            ? "実行中は使えません"
            : "新しいペインに、会話の抜粋と作業ツリーの状態を渡す",
          run: () => {
            if (!handoffWorking) props.onHandoff();
          },
        }
      : null;

  const newSessionCommand = supportsCommand("new", pane)
    ? {
        label: commandLabel("new"),
        available: menuCommandAvailable("new"),
        hint: menuCommandHint("new"),
        run: () => {
          if (menuCommandAvailable("new")) composer.setConfirmNew(true);
        },
      }
    : null;
  const compactCommand = supportsCommand("compact", pane)
    ? {
        label: commandLabel("compact"),
        available: menuCommandAvailable("compact"),
        hint: menuCommandHint("compact"),
        run: () => void runMenuCommand("compact"),
      }
    : null;
  const composerCommands =
    newSessionCommand === null && compactCommand === null && modelSwitch === null
      ? null
      : { newSession: newSessionCommand, compact: compactCommand, modelSwitch };

  const submit = () => {
    if (!canSubmit) return;
    if (composer.edit !== null) {
      void sendEdit();
      return;
    }
    // 添付中は候補にもチップにも流さない。
    if (attachments.length === 0) {
      if (composer.activeChip !== null) {
        void sendCommand(composer.activeChip);
        return;
      }
      const first = candidates[0];
      if (first !== undefined) {
        composer.pick(first);
        return;
      }
    }
    void sendText();
  };

  // 圧縮中は hwc のローカル表示が正。拡張の段階と重ねない。
  const livePhase = compacting || activity === null ? null : activityLabel(activity);
  const liveThought = compacting || activity === null ? "" : activitySnippet(activity.text);
  const liveTarget = compacting || activity === null ? "" : activityTarget(pane.agent, activity);
  // 低いセルは会話へ高さを回すので、速度は通常セルでだけ出す。
  const liveTokPerSecond =
    compacting || compact || activity === null ? null : activity.tokPerSecond;

  const closePreview = () => {
    fileTreeStore.clearPreview(pane.id);
    // 閉じた後にフォーカスが body へ落ちないよう、ツリーの入口へ戻す。
    filesButtonRef.current?.focus();
  };

  // 行のドラッグは、プレビューの「パスをコピー」と同じ文字列を運ぶ。ツリーの根は
  // スペースのチェックアウトで、ペインの cwd とは限らない。
  const startTreeDrag = (event: DragEvent, entry: FileTreeEntry) => {
    const transfer = event.dataTransfer;
    if (transfer === null) return;
    transfer.setData(
      FILE_REFERENCE_TYPE,
      fileReference(props.context.workspacePath, entry.path, entry.kind === "dir"),
    );
    transfer.effectAllowed = "copy";
  };

  // 広いセルでは会話の左右どちらか（設定で選ぶ）、狭いセルでは会話の上に重ねる。
  // 同じ要素をどちらか一方にだけ置く。
  const treeView = treeOpen ? (
    <FileTree
      paneId={pane.id}
      view={fileTree}
      icons={treeAppearance.icons}
      side={sideBySide}
      shown={treeShown}
      closing={treeClosing}
      focusRequest={treeFocus}
      selectedPath={previewPath}
      onToggle={(path) => fileTreeStore.toggle(pane.id, path)}
      onRetry={(path) => fileTreeStore.retry(pane.id, path)}
      onSelectFile={(path) => {
        fileTreeStore.selectFile(pane.id, path);
        // 狭いセルではツリーが会話を覆う。選んだら閉じて、プレビューを見せる。
        // 同じファイルを選び直してもフォーカスが body に落ちないよう、選択ごとに要求する。
        setPreviewFocus({ focus: !sideBySide });
        if (!sideBySide) closeTree();
      }}
      onOpenImage={onOpenImage}
      onDragStart={startTreeDrag}
      onCreateSpace={props.onCreateSpace}
      onOpenMenu={(entry, trigger) =>
        fileTreeStore.openRowMenu(pane.id, {
          path: entry.path,
          name: entry.name,
          // 子を持てないフォルダ（根の外を指す symlink）は BFF がパスを解決できない。
          // その行のメニューからは作れないので、項目を出さない。
          newSpace: entry.kind === "dir" && entry.expandable,
          trigger,
          // 根はメニューを開いた時点で固める（開いた後の根の変化で文字列を組み直さない）。
          copyTarget: fileReference(props.context.workspacePath, entry.path, entry.kind === "dir"),
        })
      }
      onCloseMenu={(path) => fileTreeStore.closeRowMenu(pane.id, path)}
      onClearMenu={(path) => fileTreeStore.clearRowMenu(pane.id, path)}
      fallbackFocusRef={filesButtonRef}
    />
  ) : null;

  const treeResizer =
    sideBySide && !treeClosing && frameWidth !== null ? (
      <FileTreeResizer
        side={treeAppearance.side}
        width={treeAppearance.width}
        cellWidth={frameWidth}
        onChange={treeAppearance.onWidthChange}
        onCommit={treeAppearance.onWidthCommit}
      />
    ) : null;

  // 並べたツリーの見出し。ツリーの幅と同じ分を、選択中ファイルの在り処に使う。
  // 未選択なら何も指していないので空のままにする。長さは CSS が列幅で詰め、
  // 末尾のファイル名が残る。全文は title に置く。
  const treeHead = sideBySide ? (
    <span
      class="hwc-pane-head-tree"
      data-edge={treeAppearance.side}
      data-shown={treeShown ? "true" : "false"}
      data-closing={treeClosing ? "true" : undefined}
    >
      {previewPath === null ? null : (
        <span class="hwc-pane-head-tree-path" title={previewPath}>
          <bdi>{previewPath}</bdi>
        </span>
      )}
    </span>
  ) : null;

  return (
    <>
      <PaneHead
        pane={pane}
        context={context}
        parentPaneIds={parentPaneIds}
        branch={branch}
        sync={sync}
        pullRequest={pullRequest}
        files={{
          open: treeOpen && !treeClosing,
          buttonRef: filesButtonRef,
          onToggle: () => toggleTree(false),
          refreshing: fileTree.refreshing,
          onRefresh: () => fileTreeStore.refresh(pane.id),
        }}
        // 確認ビューの間は本文が確認カードのままで、切り替えても変わらない。
        terminal={
          (pane.chat || chatToStart) && !readOnly
            ? {
                active: terminalShown,
                onToggle: terminalShown ? showConversation : () => setTerminalChosen(true),
              }
            : null
        }
        copy={{ copied, onCopy: copyId }}
        spaceMenu={spaceMenu}
        paneMenu={paneMenu}
        leading={sideBySide && treeAppearance.side === "left" ? treeHead : null}
        trailing={sideBySide && treeAppearance.side === "right" ? treeHead : null}
      />
      <div
        class="hwc-pane-body"
        ref={widthRef}
        data-tree-split={sideBySide ? "true" : undefined}
        data-tree-side={treeAppearance.side}
      >
        {sideBySide && treeAppearance.side === "left" ? treeView : null}
        {treeAppearance.side === "left" ? treeResizer : null}
        <div class="hwc-chat-column">
          <div class="hwc-output-wrap">
            {sideBySide ? null : treeView}
            <div class="hwc-chat-view" ref={frame}>
              <div
                class="hwc-output-scroll"
                data-empty={empty}
                ref={scroller}
                onScroll={onScroll}
                aria-hidden={chatHidden ? "true" : undefined}
                inert={chatHidden}
              >
                {permission !== null ? (
                  <PanePermission
                    key={permission.id}
                    permission={permission}
                    attempt={confirmationAttempts.get(permission.id) ?? null}
                    onDecide={(decision) => onConfirmPermission(permission.id, decision)}
                    onDismiss={() => onDismissConfirmation(permission.id)}
                  />
                ) : confirmation !== null ? (
                  <PaneConfirmation
                    key={confirmation.id}
                    confirmation={confirmation}
                    attempt={confirmationAttempts.get(confirmation.id) ?? null}
                    onConfirm={() => onConfirmFolderTrust(confirmation.id)}
                    onDismiss={() => onDismissConfirmation(confirmation.id)}
                  />
                ) : launching || body.kind === "skeleton" ? (
                  <OutputSkeleton />
                ) : body.kind === "chat" ? (
                  <>
                    {body.snapshot.truncated ? (
                      <p class="hwc-output-notice">古い会話は省略されています</p>
                    ) : null}
                    <ChatLog
                      paneId={pane.id}
                      snapshot={body.snapshot}
                      replying={replying}
                      compacting={compacting}
                      copiedId={copiedId}
                      expandable={!compact}
                      compactionEcho={visibleCompactionEcho}
                      compactionDurationMs={
                        compactionDuration !== null &&
                        compactionDuration.at === body.snapshot.compaction?.at
                          ? compactionDuration.ms
                          : null
                      }
                      onCopy={copy}
                      canEdit={(row) =>
                        canEditMessage({
                          row,
                          snapshot: body.snapshot,
                          pane,
                          sending: sending || stopping,
                          editing: composer.edit !== null,
                        })
                      }
                      onEdit={composer.beginEdit}
                      onOpenImage={onOpenImage}
                      onOpenPreview={onOpenPreview}
                      paneNameOf={paneNameOf}
                      pending={pendingMessages}
                      pendingCard={pendingView}
                      onShowTerminal={() => {
                        if (pendingView !== null) setTerminalFor(pendingView.toolUseId);
                      }}
                      onAnswerQuestion={answerQuestionAndRefresh}
                      reveal={reveal}
                    />
                  </>
                ) : (
                  <TerminalOutput
                    waiting={pendingView !== null && !readOnly}
                    onBack={showConversation}
                    truncated={read?.truncated === true}
                    failed={failed}
                    output={output}
                    empty={outputEmpty}
                    scheme={scheme}
                  />
                )}
              </div>
              {/* 逐次表示の先端を背景へ溶かす。読み返しで上へ離れたら出さない。 */}
              {chatHidden || reveal === null || !atBottom ? null : (
                <div class="hwc-output-fade" aria-hidden="true" />
              )}
              {chatHidden || confirmation !== null ? null : (
                <button
                  type="button"
                  class="hwc-jump"
                  data-visible={!atBottom}
                  aria-label="最新へ"
                  aria-hidden={atBottom}
                  tabIndex={atBottom ? -1 : 0}
                  onClick={jumpToLatest}
                >
                  <ArrowDownIcon />
                </button>
              )}
              {chatHidden ? null : (
                <SelectionToolbar
                  state={selectionToolbar}
                  canQuote={!inputDisabled && !launchBlocked && pane.chat}
                  onQuote={composer.quoteSelection}
                  onCopy={() => {
                    const selection = document.getSelection();
                    const element = scroller.current;
                    if (selection === null || selection.rangeCount === 0 || element === null)
                      return "";
                    return selectionCopyText(element, selection.getRangeAt(0));
                  }}
                  onExited={closeToolbar}
                />
              )}
              {previewOpen && previewPath !== null ? (
                <FilePreview
                  key={previewPath}
                  paneId={pane.id}
                  path={previewPath}
                  workspacePath={props.context.workspacePath}
                  hasNewReply={previewHasNewReply}
                  backLabel={body.kind === "chat" ? "会話に戻る" : "出力に戻る"}
                  focusRequest={previewFocus}
                  hidden={treeOverlay && !treeClosing}
                  onOpenImage={onOpenImage}
                  onOpenPreview={onOpenPreview}
                  onClose={closePreview}
                />
              ) : null}
            </div>
          </div>

          {previewLiveOutput && liveOutputAgent !== null ? (
            <LiveOutput
              key={pane.id}
              agent={liveOutputAgent}
              screen={output}
              turn={outputTurn}
              scheme={scheme}
              collapsedTurn={collapsedOutputTurn}
              onCollapseChange={setCollapsedOutputTurn}
            />
          ) : null}
          {body.kind === "chat" ? (
            <LiveStatus
              open={replying || compacting}
              divider={previewOpen}
              phase={livePhase}
              thought={liveThought}
              target={liveTarget}
              elapsedMs={compacting ? compactionElapsedMs : waitingMs}
              compacting={compacting}
              stopping={stopping}
              showThought={showActivityFrame(pane.agent, compact, activity, compacting)}
              tokPerSecond={liveTokPerSecond}
              onCancelCompaction={() => void cancelCompaction()}
            />
          ) : null}

          {props.handoffNotice === null ? null : (
            <div class="hwc-send-notice hwc-send-notice-actions" role="alert">
              <span class="hwc-send-notice-mark">
                <StatusMark tone="attention" size={12} />
              </span>
              <span class="hwc-send-notice-text">{props.handoffNotice}</span>
              <span class="hwc-launch-actions">
                {props.canRetryHandoff ? (
                  <button type="button" class="hwc-launch-action" onClick={props.onRetryHandoff}>
                    もう一度送る
                  </button>
                ) : null}
                <button
                  type="button"
                  class="hwc-launch-action"
                  onClick={props.onDismissHandoffNotice}
                >
                  閉じる
                </button>
              </span>
            </div>
          )}

          {composer.notice === null ? null : (
            <p class="hwc-send-notice" role="status">
              <span class="hwc-send-notice-mark">
                <StatusMark tone="attention" size={12} />
              </span>
              {composer.notice}
            </p>
          )}

          {readOnly ? (
            view === "terminal" ? (
              <p class="hwc-terminal-note" role="status">
                この画面は閲覧のみです。操作は Herdr のターミナルで行ってください。
              </p>
            ) : null
          ) : inputDisabled ? (
            // 質問・承認の待ちは TUI のダイアログが入力を受け取る。入力欄ごと閉じる。質問は
            // カードから答えられる。承認と、待ちが読めないときは端末で行う
            // （docs/adr/claude-integration.md / docs/adr/pi-integration.md）。引継ぎは元の
            // ペインへ入力しないので、入口だけは残す。
            <div class="hwc-terminal-note">
              <p class="hwc-terminal-note-text" role="status">
                {pendingView?.kind === "question" && !terminalShown
                  ? `${waitingAgentName(pane.agent)} の質問です。カードから答えると、入力欄が戻ります。`
                  : pane.agent === "pi"
                    ? "pi の応答待ちです。回答は Herdr のターミナルで行ってください。"
                    : pane.agent === "agy"
                      ? "Antigravity の質問です。回答は Herdr のターミナルで行ってください。"
                      : "Claude の応答待ちです。承認と、カードに出ない質問への回答は Herdr のターミナルで行ってください。"}
              </p>
              {handoff?.available ? (
                <button type="button" class="hwc-launch-action" onClick={handoff.run}>
                  {handoff.label}
                </button>
              ) : null}
            </div>
          ) : (
            <PaneComposer
              composer={composer}
              target={{ pane, context }}
              view={{
                compact,
                expanded: height.expanded,
                shell,
                inputDisabled,
                launchBlocked,
                launchNote,
                launching,
                editTarget,
                candidates,
                commands: composerCommands,
                handoff,
                mentions: { query: composer.mention?.query ?? null, suggestions, suggested },
                attachments,
                templateCount: templates === null ? null : templates.length,
                templateBlock,
                info,
                infoLoading,
                meter,
                cache,
                context: snapshot?.context ?? null,
                usage: snapshot?.usage,
                canSubmit,
                stop,
                busy,
                sendingAny,
                stopping,
                placeholder,
              }}
              actions={{
                submit,
                stopWorking,
                startAgent,
                toggleExpanded: height.toggle,
                retryLaunch: props.onRetryLaunch,
                useShell: props.onUseShell,
                openImage: props.onOpenImage,
                removeAttachment,
              }}
            />
          )}
        </div>
        {treeAppearance.side === "right" ? treeResizer : null}
        {sideBySide && treeAppearance.side === "right" ? treeView : null}
      </div>
      {composer.projectDialog === null ? null : (
        <ProjectDialog
          paneId={pane.id}
          open={composer.projectDialog.open}
          onClose={composer.closeProjects}
          onExited={composer.projectsExited}
          onPick={composer.pickProject}
        />
      )}
      {composer.templateDialog === null ? null : (
        <TemplateDialog
          open={composer.templateDialog.open}
          onClose={composer.closeTemplates}
          onExited={composer.templatesExited}
          onPick={composer.pickTemplate}
        />
      )}
      {switchOpen
        ? createPortal(
            <ModelSwitchDialog
              paneId={pane.id}
              current={info}
              onSwitched={refreshChat}
              onClose={() => setSwitchOpen(false)}
            />,
            document.querySelector(".hwc-app") ?? document.body,
          )
        : null}
      {composer.confirmNew
        ? createPortal(
            <NewSessionConfirm
              paneId={pane.id}
              available={menuCommandAvailable("new")}
              onConfirm={() => {
                composer.setConfirmNew(false);
                void runMenuCommand("new");
              }}
              onCancel={() => composer.setConfirmNew(false)}
            />,
            document.querySelector(".hwc-app") ?? document.body,
          )
        : null}
    </>
  );
}

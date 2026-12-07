import type { Ref } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ChatFile } from "../server/chat/contract";
import type { PaneState } from "../server/herdr/state";
import type { PermissionDecision } from "../shared/confirmation";
import type { GitSync } from "../shared/git";
import { showActivityFrame } from "./activity";
import { useElementWidth } from "./app/use-element-width";
import type { NewSessionReset } from "./chat";
import type { PaneOutputHandle } from "./commands";
import type { ConfirmationAttempt } from "./confirmation";
import { useCopy } from "./copy";
import { canEditMessage } from "./edit";
import { ChatSection } from "./detail/chat-section";
import { ComposerSection } from "./detail/composer-section";
import { DialogsSection } from "./detail/dialogs-section";
import { PreviewSection, TreeHead, TreeSection } from "./detail/files-section";
import { useDetailChat } from "./detail/hooks/use-detail-chat";
import { useDetailComposer } from "./detail/hooks/use-detail-composer";
import { useDetailFiles } from "./detail/hooks/use-detail-files";
import { useDetailMenu } from "./detail/hooks/use-detail-menu";
import { useDetailOutput } from "./detail/hooks/use-detail-output";
import { useDetailSend } from "./detail/hooks/use-detail-send";
import { LiveSection, ScrollOverlay, TerminalSection } from "./detail/output-section";
import { FileTreeResizer } from "./pane/file-tree-resizer";
import type { ComposerActions, ComposerView } from "./pane/pane-composer";
import { PaneHead, type HeadMenu } from "./pane/pane-head";
import { OutputSkeleton } from "./pane/empty";
import { PaneConfirmation } from "./PaneConfirmation";
import { PanePermission } from "./PanePermission";
import { usePullRequest } from "./pull-request";
import { isShellPane } from "./select";
import type { PaneContext } from "./select-tabs";
import type { FileTreeAppearance } from "./file-tree-display";
import type { PaneLaunchView } from "./starting";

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
  const { pane, context, compact, scheme, treeAppearance, current } = props;
  // ツリーを横に並べるかは、ウィンドウではなく実際のセル幅で決める。狭いセルでは
  // 会話の上に重ねる。
  const { ref: widthRef, width: frameWidth } = useElementWidth<HTMLDivElement>();
  // 応答待ちのカードと、そこから切り替える端末出力。どの tool_use に対して開いたかだけを
  // 覚える。pending が変われば会話へ戻り、消えたあとに古い切り替えも残らない。
  const [terminalFor, setTerminalFor] = useState<string | null>(null);
  // 見出しの切り替えで端末出力を選んでいるか。カードの切り替えと違い、待ちが変わっても
  // 戻さない。保存もしない（開き直せば会話から始まる）。
  const [terminalChosen, setTerminalChosen] = useState(false);
  const [sessionReset, setSessionReset] = useState<NewSessionReset | null>(null);
  // 出力の自動追従と選択ツールバーは、同じスクロール領域と枠を見る。
  const scroller = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);

  // 起動を頼んだペインは、スナップショットがエージェントを示す前でもエージェント仕様で扱う。
  // 起動中は送信・添付・コマンドを受け付けず、準備ができたら送信を開ける。
  const launch = props.launch;
  const launchPending = launch !== null && launch.phase !== "ready";
  const shell = isShellPane(pane) && launch === null;
  // 既定モデルで起動した pi は、会話にモデルが載るまで何も出せない。会話に載るまでの補いに使う。
  const launchInfo =
    launch === null || (launch.model === null && launch.effort === null)
      ? null
      : { model: launch.model === null ? null : launch.model.id, effort: launch.effort };

  const files = useDetailFiles({
    paneId: pane.id,
    current,
    frameWidth,
    treeWidth: treeAppearance.width,
    workspacePath: context.workspacePath,
  });
  const chat = useDetailChat({
    pane,
    dismissedConfirmation: props.dismissedConfirmation,
    sessionReset,
    terminalFor,
    terminalChosen,
    launchInfo,
    previewOpen: files.previewOpen,
  });
  const launching = launch?.phase === "launching" && !chat.readOnly;
  const launchBlocked = launchPending && !chat.readOnly;
  const composer = useDetailComposer({
    pane,
    compact,
    sending: props.sending,
    inputDisabled: chat.inputDisabled,
    launchBlocked,
    launch,
    shell,
    snapshot: chat.snapshot,
    replying: chat.replying,
    resetting: chat.resetting,
    running: props.running,
    now: props.now,
    scroller,
    frame,
  });
  const output = useDetailOutput({
    pane,
    body: chat.body,
    pendingView: chat.pendingView,
    chatHidden: files.chatHidden,
    launching,
    compact,
    replying: chat.replying,
    stopping: composer.stopping,
    failed: chat.failed,
    output: chat.output,
    revealLength: chat.reveal?.text.length,
    pendingCount: chat.pendingMessages.length,
    activity: chat.activity,
    compacting: composer.compacting,
    notice: composer.composer.notice,
    compactionRun: composer.compactionRun,
    compactionEcho: composer.compactionEcho,
    confirmation: chat.confirmation,
    scroller,
    quoting: composer.quoting,
    outputRef: props.outputRef,
    requestOutputRefresh: chat.requestOutputRefresh,
  });
  // 分割セルも含め、見出しの PR は一覧と同じ取得結果を共有する。同じスペースを複数の
  // セルに出しても GET は 1 回で、可視復帰で更新された値がそのままチップにも出る。
  const pullRequest = usePullRequest(
    context.workspaceId,
    props.branch,
    props.sync?.upstreamBranch ?? null,
  );
  const launchOrSnapshot =
    chat.snapshotInfo ?? launchInfo ?? chat.defaultInfo ?? chat.launchModelInfo;
  // 承認の自動レビューは起動の指定で、会話のモデルとは出どころが違う。モデルが載った後も
  // 同じ起動の間は同じ値なので、最後に重ねる。
  const info =
    launchOrSnapshot === null ? null : { ...launchOrSnapshot, autoReview: chat.autoReview };
  const send = useDetailSend({
    pane,
    chat,
    composer,
    shell,
    inputDisabled: chat.inputDisabled,
    launchBlocked,
    sending: props.sending,
    pinLatest: () => output.setPinned(true),
    onSubmit: props.onSubmit,
    onStop: props.onStop,
    setSessionReset,
  });
  const menu = useDetailMenu({
    pane,
    chat,
    composer,
    sending: props.sending,
    inputDisabled: chat.inputDisabled,
    launchBlocked,
    running: props.running,
    onStartAgent: props.onStartAgent,
    onHandoff: props.onHandoff,
    sendMenuCommand: send.sendMenuCommand,
  });
  // 入力欄のセクションへ配る値は、props を増やさないようここで 1 つにまとめる。
  const composerView: ComposerView = {
    compact,
    expanded: composer.height.expanded,
    shell,
    inputDisabled: chat.inputDisabled,
    launchBlocked,
    launchNote: composer.launchNote,
    launching,
    editTarget: composer.editTarget,
    candidates: composer.candidates,
    commands: menu.composerCommands,
    handoff: menu.handoff,
    mentions: {
      query: composer.composer.mention?.query ?? null,
      suggestions: composer.suggestions,
      suggested: composer.suggested,
    },
    attachments: composer.attachments,
    templateCount: composer.templates === null ? null : composer.templates.length,
    templateBlock: composer.templateBlock,
    info,
    infoLoading: info === null && chat.defaultInfoLoading,
    meter: composer.meter,
    cache: composer.cache,
    context: chat.snapshot?.context ?? null,
    usage: chat.snapshot?.usage,
    canSubmit: composer.canSubmit,
    stop: composer.stop,
    busy: composer.busy,
    sendingAny: composer.sendingAny,
    stopping: composer.stopping,
    placeholder: composer.placeholder,
  };
  const composerActions: ComposerActions = {
    submit: send.submit,
    stopWorking: send.stopWorking,
    startAgent: menu.startAgent,
    toggleExpanded: composer.height.toggle,
    retryLaunch: props.onRetryLaunch,
    useShell: props.onUseShell,
    openImage: props.onOpenImage,
    removeAttachment: composer.removeAttachment,
  };
  const { copiedId, copy } = useCopy();
  const copied = copiedId === "pane";
  const copyId = () => copy("pane", pane.id);
  const { body, pendingView, pendingMessages, confirmation, permission } = chat;

  useEffect(() => {
    if (sessionReset === null) return;
    // TUI コマンドの成否は返らないため、反映されなければサーバーの表示へ戻す。
    const timer = window.setTimeout(
      () => setSessionReset(null),
      Math.max(0, sessionReset.at + NEW_SESSION_TIMEOUT_MS - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [sessionReset]);

  useLayoutEffect(() => {
    if (confirmation !== null && scroller.current) scroller.current.scrollTop = 0;
  }, [confirmation?.id]);

  // どちらの入口から選んでも、本文・見出しの押下・案内を同じ値で決める。
  const showConversation = () => {
    setTerminalFor(null);
    setTerminalChosen(false);
  };
  const chooseTerminal = () => setTerminalChosen(true);

  const chatEmpty =
    body.kind === "chat" &&
    body.snapshot.messages.length === 0 &&
    body.snapshot.compaction === null &&
    pendingMessages.length === 0 &&
    pendingView === null &&
    !composer.compacting &&
    composer.visibleCompactionEcho === null &&
    !chat.replying;
  const empty =
    !launching && (body.kind === "chat" ? chatEmpty : body.kind === "output" && output.outputEmpty);

  const treeHead = files.sideBySide ? (
    <TreeHead
      side={treeAppearance.side}
      shown={files.shown}
      closing={files.closing}
      path={files.previewPath}
    />
  ) : null;
  // 広いセルでは会話の左右どちらか（設定で選ぶ）、狭いセルでは会話の上に重ねる。
  // 同じ要素をどちらか一方にだけ置く。
  const tree = files.open ? (
    <TreeSection
      paneId={pane.id}
      view={files.view}
      icons={treeAppearance.icons}
      side={files.sideBySide}
      shown={files.shown}
      closing={files.closing}
      focusRequest={files.focusRequest}
      selectedPath={files.previewPath}
      workspacePath={context.workspacePath}
      onCreateSpace={props.onCreateSpace}
      onOpenImage={props.onOpenImage}
      onSelected={files.onFileSelected}
      fallbackFocusRef={files.buttonRef}
    />
  ) : null;
  const treeResizer =
    files.sideBySide && !files.closing && frameWidth !== null ? (
      <FileTreeResizer
        side={treeAppearance.side}
        width={treeAppearance.width}
        cellWidth={frameWidth}
        onChange={treeAppearance.onWidthChange}
        onCommit={treeAppearance.onWidthCommit}
      />
    ) : null;

  return (
    <>
      <PaneHead
        pane={pane}
        context={context}
        parentPaneIds={props.parentPaneIds}
        branch={props.branch}
        sync={props.sync}
        pullRequest={pullRequest}
        files={{
          open: files.open && !files.closing,
          buttonRef: files.buttonRef,
          onToggle: () => files.toggle(false),
          refreshing: files.view.refreshing,
          onRefresh: files.refresh,
        }}
        // 確認ビューの間は本文が確認カードのままで、切り替えても変わらない。
        terminal={
          (pane.chat || chat.chatToStart) && !chat.readOnly
            ? {
                active: chat.terminalShown,
                onToggle: chat.terminalShown ? showConversation : chooseTerminal,
              }
            : null
        }
        copy={{ copied, onCopy: copyId }}
        spaceMenu={props.spaceMenu}
        paneMenu={props.paneMenu}
        leading={files.sideBySide && treeAppearance.side === "left" ? treeHead : null}
        trailing={files.sideBySide && treeAppearance.side === "right" ? treeHead : null}
      />
      <div
        class="hwc-pane-body"
        ref={widthRef}
        data-tree-split={files.sideBySide ? "true" : undefined}
        data-tree-side={treeAppearance.side}
      >
        {files.sideBySide && treeAppearance.side === "left" ? tree : null}
        {treeAppearance.side === "left" ? treeResizer : null}
        <div class="hwc-chat-column">
          <div class="hwc-output-wrap">
            {files.sideBySide ? null : tree}
            <div class="hwc-chat-view" ref={frame}>
              <div
                class="hwc-output-scroll"
                data-empty={empty}
                ref={scroller}
                onScroll={output.onScroll}
                aria-hidden={files.chatHidden ? "true" : undefined}
                inert={files.chatHidden}
              >
                {permission !== null ? (
                  <PanePermission
                    key={permission.id}
                    permission={permission}
                    attempt={props.confirmationAttempts.get(permission.id) ?? null}
                    onDecide={(decision) => props.onConfirmPermission(permission.id, decision)}
                    onDismiss={() => props.onDismissConfirmation(permission.id)}
                  />
                ) : confirmation !== null ? (
                  <PaneConfirmation
                    key={confirmation.id}
                    confirmation={confirmation}
                    attempt={props.confirmationAttempts.get(confirmation.id) ?? null}
                    onConfirm={() => props.onConfirmFolderTrust(confirmation.id)}
                    onDismiss={() => props.onDismissConfirmation(confirmation.id)}
                  />
                ) : launching || body.kind === "skeleton" ? (
                  <OutputSkeleton />
                ) : body.kind === "chat" ? (
                  <ChatSection
                    paneId={pane.id}
                    snapshot={body.snapshot}
                    replying={chat.replying}
                    compacting={composer.compacting}
                    copiedId={copiedId}
                    compact={compact}
                    compactionEcho={composer.visibleCompactionEcho}
                    compactionDurationMs={
                      composer.compactionDuration !== null &&
                      composer.compactionDuration.at === body.snapshot.compaction?.at
                        ? composer.compactionDuration.ms
                        : null
                    }
                    onCopy={copy}
                    canEdit={(row) =>
                      canEditMessage({
                        row,
                        snapshot: body.snapshot,
                        pane,
                        sending: props.sending || composer.stopping,
                        editing: composer.composer.edit !== null,
                      })
                    }
                    onEdit={composer.composer.beginEdit}
                    onOpenImage={props.onOpenImage}
                    onOpenPreview={props.onOpenPreview}
                    onOpenLine={files.openLine}
                    paneNameOf={props.paneNameOf}
                    autoReview={chat.autoReview}
                    pending={pendingMessages}
                    pendingCard={pendingView}
                    onShowTerminal={() => {
                      if (pendingView !== null) setTerminalFor(pendingView.toolUseId);
                    }}
                    onAnswerQuestion={chat.answerQuestionAndRefresh}
                    reveal={chat.reveal}
                  />
                ) : (
                  <TerminalSection
                    waiting={pendingView !== null && !chat.readOnly}
                    onBack={showConversation}
                    truncated={chat.outputTruncated}
                    failed={chat.failed}
                    output={chat.output}
                    empty={output.outputEmpty}
                    scheme={scheme}
                  />
                )}
              </div>
              <ScrollOverlay
                hidden={files.chatHidden}
                reveal={chat.reveal}
                atBottom={output.atBottom}
                jumpToLatest={output.jumpToLatest}
                confirmation={confirmation !== null}
                selection={composer.selectionToolbar}
                canQuote={!chat.inputDisabled && !launchBlocked && pane.chat}
                onQuote={composer.composer.quoteSelection}
                onExited={composer.closeToolbar}
                scroller={scroller}
              />
              {files.previewOpen && files.previewPath !== null ? (
                <PreviewSection
                  paneId={pane.id}
                  path={files.previewPath}
                  jump={files.previewJump}
                  workspacePath={context.workspacePath}
                  hasNewReply={chat.previewHasNewReply}
                  backLabel={body.kind === "chat" ? "会話に戻る" : "出力に戻る"}
                  focusRequest={files.previewFocus}
                  hidden={files.overlay && !files.closing}
                  onOpenImage={props.onOpenImage}
                  onOpenPreview={props.onOpenPreview}
                  onClose={files.closePreview}
                />
              ) : null}
            </div>
          </div>

          <LiveSection
            paneId={pane.id}
            liveOutputAgent={output.liveOutputAgent}
            previewLiveOutput={output.previewLiveOutput}
            screen={chat.output}
            turn={output.outputTurn}
            scheme={scheme}
            collapsedTurn={output.collapsedOutputTurn}
            onCollapseChange={output.setCollapsedOutputTurn}
            chatOpen={body.kind === "chat"}
            replying={chat.replying}
            compacting={composer.compacting}
            divider={files.previewOpen}
            phase={output.livePhase}
            thought={output.liveThought}
            target={output.liveTarget}
            elapsedMs={composer.compacting ? composer.compactionElapsedMs : props.waitingMs}
            stopping={composer.stopping}
            showThought={showActivityFrame(pane.agent, compact, chat.activity, composer.compacting)}
            tokPerSecond={output.liveTokPerSecond}
            onCancelCompaction={send.cancelCompaction}
          />

          <ComposerSection
            composer={composer.composer}
            view={composerView}
            actions={composerActions}
            pane={pane}
            context={context}
            readOnly={chat.readOnly}
            confirmationView={chat.view}
            inputDisabled={chat.inputDisabled}
            pendingView={pendingView}
            terminalShown={chat.terminalShown}
            handoffNotice={props.handoffNotice}
            canRetryHandoff={props.canRetryHandoff}
            onRetryHandoff={props.onRetryHandoff}
            onDismissHandoffNotice={props.onDismissHandoffNotice}
          />
        </div>
        {treeAppearance.side === "right" ? treeResizer : null}
        {files.sideBySide && treeAppearance.side === "right" ? tree : null}
      </div>
      <DialogsSection
        paneId={pane.id}
        composer={composer.composer}
        info={info}
        onSwitched={chat.refreshChat}
        switchOpen={menu.switchOpen}
        closeSwitch={menu.closeSwitch}
        newSessionAvailable={menu.newSessionAvailable}
        confirmNewSession={menu.confirmNewSession}
        cancelNewSession={menu.cancelNewSession}
      />
    </>
  );
}

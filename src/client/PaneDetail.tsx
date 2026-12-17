import type { Ref } from "preact";
import { useRef } from "preact/hooks";
import type { ChatFile } from "../server/chat/contract";
import type { PaneState } from "../server/herdr/state";
import type { PermissionDecision } from "../shared/confirmation";
import type { GitSync } from "../shared/git";
import { showActivityFrame } from "./activity";
import { useElementWidth } from "./app/use-element-width";
import type { PaneOutputHandle } from "./commands";
import type { ConfirmationAttempt } from "./confirmation";
import { useCopy } from "./copy";
import { composerContract } from "./detail/composer-contract";
import { ComposerSection } from "./detail/composer-section";
import { ConversationSection } from "./detail/conversation-section";
import { DialogsSection } from "./detail/dialogs-section";
import { DetailHead } from "./detail/head-section";
import { useDetailChat } from "./detail/hooks/use-detail-chat";
import { useDetailComposer } from "./detail/hooks/use-detail-composer";
import { useDetailFiles } from "./detail/hooks/use-detail-files";
import { useDetailMenu } from "./detail/hooks/use-detail-menu";
import { useDetailOutput } from "./detail/hooks/use-detail-output";
import { useDetailSend } from "./detail/hooks/use-detail-send";
import { useSessionReset } from "./detail/hooks/use-session-reset";
import { LiveSection } from "./detail/output-section";
import { TreeAside, TreeOverlay, type TreeColumnView } from "./detail/tree-column";
import type { HeadMenu } from "./pane/pane-head";
import { isShellPane } from "./select";
import type { PaneContext } from "./select-tabs";
import type { FileTreeAppearance } from "./file-tree-display";
import type { PaneLaunchView } from "./starting";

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
  const { sessionReset, setSessionReset } = useSessionReset();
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
    chatLoaded: chat.serverSnapshot !== null,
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
  const {
    view: composerView,
    actions: composerActions,
    info,
  } = composerContract({
    compact,
    shell,
    launching,
    launchBlocked,
    launchInfo,
    chat,
    composer,
    menu,
    send,
    onRetryLaunch: props.onRetryLaunch,
    onUseShell: props.onUseShell,
    onOpenImage: props.onOpenImage,
  });
  const { copiedId, copy } = useCopy();
  const copied = copiedId === "pane";
  const copyId = () => copy("pane", pane.id);
  const { body, pendingView } = chat;
  const tree: TreeColumnView = {
    paneId: pane.id,
    files,
    appearance: treeAppearance,
    frameWidth,
    workspacePath: context.workspacePath,
    onCreateSpace: props.onCreateSpace,
    onOpenImage: props.onOpenImage,
  };

  return (
    <>
      <DetailHead
        pane={pane}
        context={context}
        parentPaneIds={props.parentPaneIds}
        branch={props.branch}
        sync={props.sync}
        spaceMenu={props.spaceMenu}
        paneMenu={props.paneMenu}
        files={files}
        chat={chat}
        treeAppearance={treeAppearance}
        copied={copied}
        onCopy={copyId}
      />
      <div
        class="hwc-pane-body"
        ref={widthRef}
        data-tree-split={files.sideBySide ? "true" : undefined}
        data-tree-side={treeAppearance.side}
      >
        <TreeAside view={tree} position="left" />
        <div class="hwc-chat-column">
          <div class="hwc-output-wrap">
            <TreeOverlay view={tree} />
            <ConversationSection
              pane={pane}
              chat={chat}
              composer={composer}
              files={files}
              output={output}
              sending={props.sending}
              launchBlocked={launchBlocked}
              compact={compact}
              scheme={scheme}
              copiedId={copiedId}
              onCopy={copy}
              confirmationAttempts={props.confirmationAttempts}
              onConfirmFolderTrust={props.onConfirmFolderTrust}
              onConfirmPermission={props.onConfirmPermission}
              onDismissConfirmation={props.onDismissConfirmation}
              paneNameOf={props.paneNameOf}
              onOpenImage={props.onOpenImage}
              onOpenPreview={props.onOpenPreview}
              launching={launching}
              workspacePath={context.workspacePath}
              scroller={scroller}
              frame={frame}
            />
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
        <TreeAside view={tree} position="right" />
      </div>
      <DialogsSection
        paneId={pane.id}
        agent={pane.agent}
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

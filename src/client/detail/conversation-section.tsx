import type { RefObject } from "preact";
import type { ChatFile } from "../../server/chat/contract";
import type { PaneState } from "../../server/herdr/state";
import type { PermissionDecision } from "../../shared/confirmation";
import type { ConfirmationAttempt } from "../confirmation";
import { canEditMessage } from "../edit";
import { PaneConfirmation } from "../PaneConfirmation";
import { PanePermission } from "../PanePermission";
import { OutputSkeleton } from "../pane/empty";
import { ChatSection } from "./chat-section";
import { PreviewSection } from "./files-section";
import type { DetailChat } from "./hooks/use-detail-chat";
import type { DetailComposer } from "./hooks/use-detail-composer";
import type { DetailFiles } from "./hooks/use-detail-files";
import type { DetailOutput } from "./hooks/use-detail-output";
import { ScrollOverlay, TerminalSection } from "./output-section";

// 会話の列の本文。確認・権限・スケルトン・会話・端末のどれを出すかと、その上に重ねる
// 追従・プレビューを決める。
export function ConversationSection(props: {
  pane: PaneState;
  chat: DetailChat;
  composer: DetailComposer;
  files: DetailFiles;
  output: DetailOutput;
  // 送信中か。会話の行から編集できるかの判断に使う。
  sending: boolean;
  // 起動の待ちで、送信・添付・コマンドを受け付けないか。引用を出せるかの判断に使う。
  launchBlocked: boolean;
  // 本文のセルが低いか。会話の行を畳むかの判断に使う。
  compact: boolean;
  scheme: "light" | "dark";
  copiedId: string | null;
  onCopy: (id: string, text: string) => void;
  confirmationAttempts: ReadonlyMap<string, ConfirmationAttempt>;
  onConfirmFolderTrust: (id: string) => void;
  onConfirmPermission: (id: string, decision: PermissionDecision) => void;
  onDismissConfirmation: (id: string) => void;
  paneNameOf: (paneId: string) => string | null;
  onOpenImage: (url: string, name: string) => void;
  onOpenPreview: (file: ChatFile) => void;
  // 起動中はスケルトンを出す。会話が空でも、起動の完了までは空表示にしない。
  launching: boolean;
  workspacePath: string | null;
  scroller: RefObject<HTMLDivElement | null>;
  frame: RefObject<HTMLDivElement | null>;
}) {
  const { pane, chat, composer, files, output } = props;
  const { body, pendingView, pendingMessages, confirmation, permission } = chat;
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
    !props.launching &&
    (body.kind === "chat" ? chatEmpty : body.kind === "output" && output.outputEmpty);
  return (
    <div class="hwc-chat-view" ref={props.frame}>
      <div
        class="hwc-output-scroll"
        data-empty={empty}
        ref={props.scroller}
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
        ) : props.launching || body.kind === "skeleton" ? (
          <OutputSkeleton />
        ) : body.kind === "chat" ? (
          <ChatSection
            paneId={pane.id}
            snapshot={body.snapshot}
            replying={chat.replying}
            compacting={composer.compacting}
            copiedId={props.copiedId}
            compact={props.compact}
            compactionEcho={composer.visibleCompactionEcho}
            compactionDurationMs={
              composer.compactionDuration !== null &&
              composer.compactionDuration.at === body.snapshot.compaction?.at
                ? composer.compactionDuration.ms
                : null
            }
            onCopy={props.onCopy}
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
            onShowTerminal={chat.showPendingTerminal}
            onAnswerQuestion={chat.answerQuestionAndRefresh}
            reveal={chat.reveal}
          />
        ) : (
          <TerminalSection
            waiting={pendingView !== null && !chat.readOnly}
            onBack={chat.showConversation}
            truncated={chat.outputTruncated}
            failed={chat.failed}
            output={chat.output}
            empty={output.outputEmpty}
            scheme={props.scheme}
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
        canQuote={!chat.inputDisabled && !props.launchBlocked && pane.chat}
        onQuote={composer.composer.quoteSelection}
        onExited={composer.closeToolbar}
        scroller={props.scroller}
      />
      {files.previewOpen && files.previewPath !== null ? (
        <PreviewSection
          paneId={pane.id}
          path={files.previewPath}
          jump={files.previewJump}
          workspacePath={props.workspacePath}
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
  );
}

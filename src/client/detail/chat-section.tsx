import type { ChatFile, ChatMessage, ChatPending, ChatSnapshot } from "../../server/chat/contract";
import type { QuestionAnswer } from "../../shared/answer";
import type { ChatRow, PendingMessage } from "../chat-echo";
import type { OpenLine } from "../chat-view";
import { ChatLog } from "../pane/chat-log";
import type { CompactionEcho } from "../pane/use-compaction-echo";
import type { MessageReveal } from "../reveal";
import type { AnswerResult } from "../requests/chat";

// 会話のセクション。見出しや入力欄から切り替えられる「端末出力」ではない側で、
// 会話の並びと、そこから送る依頼（コピー・編集・回答）を持つ。
export function ChatSection(props: {
  paneId: string;
  snapshot: ChatSnapshot;
  replying: boolean;
  compacting: boolean;
  copiedId: string | null;
  compact: boolean;
  compactionEcho: CompactionEcho | null;
  compactionDurationMs: number | null;
  onCopy: (id: string, text: string) => void;
  canEdit: (row: ChatRow) => boolean;
  onEdit: (message: ChatMessage) => void;
  onOpenImage: (url: string, name: string) => void;
  onOpenPreview: (file: ChatFile) => void;
  onOpenLine: OpenLine;
  paneNameOf: (paneId: string) => string | null;
  pending: readonly PendingMessage[];
  pendingCard: ChatPending | null;
  onShowTerminal: () => void;
  onAnswerQuestion: (
    pending: Extract<ChatPending, { kind: "question" }>,
    answers: QuestionAnswer[],
  ) => Promise<AnswerResult>;
  reveal: MessageReveal | null;
  autoReview: boolean;
}) {
  const { snapshot } = props;
  return (
    <>
      {snapshot.truncated ? <p class="hwc-output-notice">古い会話は省略されています</p> : null}
      <ChatLog
        paneId={props.paneId}
        snapshot={snapshot}
        replying={props.replying}
        compacting={props.compacting}
        copiedId={props.copiedId}
        expandable={!props.compact}
        compactionEcho={props.compactionEcho}
        compactionDurationMs={props.compactionDurationMs}
        onCopy={props.onCopy}
        canEdit={props.canEdit}
        onEdit={props.onEdit}
        onOpenImage={props.onOpenImage}
        onOpenPreview={props.onOpenPreview}
        onOpenLine={props.onOpenLine}
        paneNameOf={props.paneNameOf}
        pending={props.pending}
        pendingCard={props.pendingCard}
        onShowTerminal={props.onShowTerminal}
        onAnswerQuestion={props.onAnswerQuestion}
        reveal={props.reveal}
        autoReview={props.autoReview}
      />
    </>
  );
}

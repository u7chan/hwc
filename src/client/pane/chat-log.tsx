import { Fragment } from "preact";
import type { ChatFile, ChatMessage, ChatPending, ChatSnapshot } from "../../server/chat/contract";
import type { QuestionAnswer } from "../../shared/answer";
import { launchView, type OpenLine } from "../chat-view";
import { shellCopyText } from "../chat";
import {
  chatRows,
  compactionInsertIndex,
  echoInsertIndex,
  type ChatRow,
  type PendingMessage,
} from "../chat-echo";
import type { AnswerResult } from "../requests/chat";
import { executionGroups } from "../executions";
import { CopyGlyph, PencilIcon } from "../icons";
import { useModelLabels } from "../launch-candidates";
import { type MessageReveal } from "../reveal";
import { ChatEmpty } from "./empty";
import {
  AgentMessage,
  CommandEcho,
  Compaction,
  ErrorMessage,
  ShellInput,
  ShellOutput,
  DelegateMessage,
  LaunchRow,
  TaskNotice,
  UserMessage,
} from "./message";
import { ExecutionLog } from "./executions";
import { PendingCard } from "./pending";

// 会話として読むための並び。ユーザーは右、エージェントは左。
// どのエージェントかは入力欄の側に出しているので、ここでは繰り返さない。
export function ChatLog(props: {
  paneId: string;
  snapshot: ChatSnapshot;
  replying: boolean;
  compacting: boolean;
  copiedId: string | null;
  expandable: boolean;
  compactionDurationMs: number | null;
  compactionEcho: { text: string; at: number; completedAt: number | null } | null;
  onCopy: (id: string, text: string) => void;
  canEdit: (row: ChatRow) => boolean;
  onEdit: (message: ChatMessage) => void;
  onOpenImage: (url: string, name: string) => void;
  onOpenPreview: (file: ChatFile) => void;
  onOpenLine: OpenLine;
  paneNameOf: (paneId: string) => string | null;
  pending: readonly PendingMessage[];
  // 人間の応答待ち。Herdr が blocked の間だけ入る（chat.ts の pendingCard）。
  pendingCard: ChatPending | null;
  onShowTerminal: () => void;
  onAnswerQuestion: (
    pending: Extract<ChatPending, { kind: "question" }>,
    answers: QuestionAnswer[],
  ) => Promise<AnswerResult>;
  reveal: MessageReveal | null;
  // 承認を自動レビューに任せた起動のペインか。実行ログの見出しに札を出す。
  autoReview: boolean;
}) {
  const copyButton = (message: ChatMessage, text = message.text) => {
    const copied = props.copiedId === message.id;
    return (
      <button
        type="button"
        class="hwc-msg-copy"
        data-copied={copied}
        aria-label={copied ? "コピーしました" : "このメッセージをコピー"}
        onClick={() => props.onCopy(message.id, text)}
      >
        <CopyGlyph copied={copied} size={14} />
      </button>
    );
  };
  // 画像だけのメッセージは本文が無い。空文字をコピーさせない。
  const userCopyButton = (message: ChatMessage) =>
    message.text === "" ? null : copyButton(message);
  const editButton = (message: ChatMessage) => (
    <button
      type="button"
      class="hwc-msg-edit"
      aria-label="このメッセージを編集"
      onClick={() => props.onEdit(message)}
    >
      <PencilIcon size={14} />
    </button>
  );

  // ツール実行だけのターンはメッセージを残さない（塊は別に出る）。返答待ちの表示だけが動いていることを示す。
  const rows = chatRows(props.snapshot.messages, props.pending);
  // Claude のモデル名は、起動結果の行が名指ししたときだけ引く。
  const modelLabels = useModelLabels(
    props.snapshot.messages.some(
      ({ launch }) =>
        launch?.launched === true && launch.agent === "claude" && launch.model !== null,
    ),
  );
  // 実行の塊は、直前に来るメッセージの後ろに置く。時刻ではなく並びで決めるのは、
  // CLI の時刻がメッセージの順と一致しないため（src/server/chat/codex.ts）。
  const executionGroupsByAnchor = new Map<string, ReturnType<typeof executionGroups>>();
  let headExecutions: ReturnType<typeof executionGroups> = [];
  for (const group of executionGroups(
    props.snapshot.executions ?? [],
    props.snapshot.executionsTruncated === true,
  )) {
    if (group.afterId === null) {
      headExecutions = [...headExecutions, group];
      continue;
    }
    const groups = executionGroupsByAnchor.get(group.afterId) ?? [];
    executionGroupsByAnchor.set(group.afterId, [...groups, group]);
  }
  const executionRow = (group: (typeof headExecutions)[number]) => (
    <li class="hwc-exec-row" key={group.key}>
      <ExecutionLog group={group} autoReview={props.autoReview} />
    </li>
  );
  const compaction = props.snapshot.compaction;
  // サーバーが返す位置は messages 基準。再取得の境目で欠けても落ちないよう clamp する。
  const compactionAt =
    compaction === null
      ? null
      : Math.min(Math.max(0, compaction.index), props.snapshot.messages.length);
  const compactionRow =
    compaction === null ? null : (
      <li class="hwc-compaction-row">
        <Compaction
          compaction={compaction}
          expandable={props.expandable}
          durationMs={props.compactionDurationMs}
        />
      </li>
    );
  const echo = props.compactionEcho;
  const echoPending = echo !== null && echo.completedAt === null;
  const echoAtLog =
    echo !== null && echo.completedAt !== null && compaction?.at === echo.completedAt;
  const echoVisible = echoPending || echoAtLog;
  const echoRow =
    echoVisible && echo !== null ? <CommandEcho text={echo.text} at={echo.at} /> : null;
  // 実行中はメッセージの末尾（後から送った echo より前）、完了後は compaction の
  // 区切りの直前に置く。
  const echoIndex = echoPending && echo !== null ? echoInsertIndex(rows, echo.at) : null;
  // 圧縮の区切りはメッセージ境界に置く。同じ境界のコマンドの控えは、その手前に残す。
  const compactionIndex = compactionInsertIndex(rows, compactionAt);
  const compactionBlock =
    compactionRow === null ? null : (
      <>
        {echoAtLog ? echoRow : null}
        {compactionRow}
      </>
    );
  if (
    rows.length === 0 &&
    !props.replying &&
    !props.compacting &&
    compaction === null &&
    !echoVisible &&
    headExecutions.length === 0 &&
    props.pendingCard === null
  )
    return <ChatEmpty />;
  return (
    <ol class="hwc-chat">
      {headExecutions.map(executionRow)}
      {rows.map((row, index) => {
        const reveal = props.reveal;
        const revealing = reveal !== null && row.message.id === reveal.id;
        const message = revealing ? { ...row.message, text: reveal.text } : row.message;
        return (
          <Fragment key={row.message.id}>
            {echoIndex === index ? echoRow : null}
            {compactionIndex === index ? compactionBlock : null}
            {row.echo === "command" ? (
              <CommandEcho text={row.message.text} at={row.message.at} />
            ) : (
              <li
                class="hwc-msg"
                data-role={row.message.role}
                data-shell={row.message.shellKind}
                data-delegate={row.message.delegate?.kind}
                data-pending={row.echo === "pending" ? "true" : undefined}
              >
                {row.message.role === "agent" ? (
                  <AgentMessage
                    paneId={props.paneId}
                    message={message}
                    taskScope={`${index + 1}番目のメッセージ`}
                    complete={!revealing}
                    // 途中までしか見えていない本文をコピーさせない。出きってから記号を出す。
                    copyButton={revealing ? null : copyButton(row.message)}
                    onOpenImage={props.onOpenImage}
                    onOpenPreview={props.onOpenPreview}
                    onOpenLine={props.onOpenLine}
                  />
                ) : row.message.role === "error" ? (
                  <ErrorMessage message={row.message} copyButton={copyButton(row.message)} />
                ) : row.message.role === "task" ? (
                  <TaskNotice message={row.message} />
                ) : row.message.launch !== undefined ? (
                  <LaunchRow
                    at={row.message.at}
                    view={launchView(row.message.launch, modelLabels)}
                  />
                ) : row.message.role === "shell" ? (
                  row.message.shellKind === "input" ? (
                    <ShellInput message={row.message} copyButton={copyButton(row.message)} />
                  ) : (
                    <ShellOutput
                      message={row.message}
                      copyButton={
                        shellCopyText(row.message) === ""
                          ? null
                          : copyButton(row.message, shellCopyText(row.message))
                      }
                    />
                  )
                ) : row.message.delegate !== undefined ? (
                  <DelegateMessage
                    message={row.message}
                    delegate={row.message.delegate}
                    sender={
                      props.paneNameOf(row.message.delegate.from) ?? row.message.delegate.from
                    }
                    copyButton={userCopyButton(row.message)}
                  />
                ) : (
                  <UserMessage
                    paneId={props.paneId}
                    message={row.message}
                    copyButton={userCopyButton(row.message)}
                    editButton={props.canEdit(row) ? editButton(row.message) : null}
                    onOpenImage={props.onOpenImage}
                    pending={row.echo === "pending"}
                  />
                )}
              </li>
            )}
            {executionGroupsByAnchor.get(row.message.id)?.map(executionRow)}
          </Fragment>
        );
      })}
      {echoIndex === rows.length ? echoRow : null}
      {compactionIndex === rows.length ? compactionBlock : null}
      {props.pendingCard === null ? null : (
        <PendingCard
          pending={props.pendingCard}
          onShowTerminal={props.onShowTerminal}
          onAnswer={props.onAnswerQuestion}
        />
      )}
    </ol>
  );
}

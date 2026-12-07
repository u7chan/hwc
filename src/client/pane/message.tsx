import { type ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type {
  ChatAskOption,
  ChatAttachment,
  ChatCompaction,
  ChatFile,
  ChatMessage,
} from "../../server/chat/contract";
import { attachmentExtFromName, formatFileSize } from "../../shared/attachments";
import type { DelegateInfo } from "../../shared/delegate-message";
import { messageFileLabel } from "../../shared/message-files";
import { attachmentUrl, chatFileUrl } from "../requests/panes-url";
import {
  compactionLabel,
  delegateView,
  messageFileKindLabel,
  messageLinks,
  type OpenLine,
  splitInlineImages,
  taskStatusView,
  type LaunchView,
} from "../chat-view";
import {
  ArrowDownLeftIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronRightIcon,
  EyeIcon,
  ReplyIcon,
  StatusMark,
  WarningIcon,
} from "../icons";
import { Markdown } from "../Markdown";
import { formatClock, formatElapsed } from "../time";

const USER_MESSAGE_CLAMP_LINES = 5;
const USER_MESSAGE_CLAMP_FALLBACK = 128;

function MessageAttachments(props: {
  paneId: string;
  attachments: ChatAttachment[];
  onOpen: (url: string, name: string) => void;
}) {
  return (
    <div class="hwc-msg-attachments">
      {props.attachments.map((attachment) => {
        const { name, size } = attachment;
        // 配信するのは画像だけ。それ以外は名前と大きさを残し、押しても何も開かない。
        if (attachmentExtFromName(name) === null) {
          return (
            <span class="hwc-msg-attachment-file" key={name} title={name}>
              <span class="hwc-msg-attachment-name">{name}</span>
              {size === null ? null : (
                <span class="hwc-msg-attachment-size">{formatFileSize(size)}</span>
              )}
            </span>
          );
        }
        const url = attachmentUrl(props.paneId, name);
        return (
          <button
            type="button"
            class="hwc-msg-attachment"
            key={name}
            aria-label="添付画像を拡大"
            aria-haspopup="dialog"
            onClick={() => props.onOpen(url, name)}
          >
            <img class="hwc-msg-attachment-image" src={url} alt="" loading="lazy" />
          </button>
        );
      })}
    </div>
  );
}

// エージェントが本文で示したファイル。画像はユーザーの添付と同じ見た目で拡大し、
// HTML はプレビューのタブで開く。
function MessageFiles(props: {
  paneId: string;
  files: ChatFile[];
  onOpen: (url: string, name: string) => void;
  onPreview: (file: ChatFile) => void;
}) {
  const images = props.files.filter((file) => file.kind === "image");
  const pages = props.files.filter((file) => file.kind === "html");
  return (
    <>
      {images.length === 0 ? null : (
        <div class="hwc-msg-attachments">
          {images.map((file) => {
            const url = chatFileUrl(props.paneId, file);
            const label = messageFileLabel(file.name);
            return (
              <button
                type="button"
                class="hwc-msg-attachment"
                key={`${file.name}@${file.version}`}
                aria-label={`${label} を拡大`}
                aria-haspopup="dialog"
                onClick={() => props.onOpen(url, label)}
              >
                <img class="hwc-msg-attachment-image" src={url} alt="" loading="lazy" />
              </button>
            );
          })}
        </div>
      )}
      {pages.length === 0 ? null : (
        <div class="hwc-msg-pages">
          {pages.map((file) => (
            <button
              type="button"
              class="hwc-msg-page"
              key={`${file.name}@${file.version}`}
              title={file.name}
              onClick={() => props.onPreview(file)}
            >
              <EyeIcon size={16} />
              <span class="hwc-msg-page-name">{messageFileLabel(file.name)}</span>
              <span class="hwc-msg-page-kind">{messageFileKindLabel(file.rootLabel)}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

// 根の外にあったファイル。hwc は根の外を配信しないので、チップを出せない理由だけを
// 1 行で示す（docs/adr/file-serving.md）。移すかどうかは会話で決める。
function OutsideFileNote(props: { name: string }) {
  return (
    <p class="hwc-msg-outside">
      <span class="hwc-msg-outside-name">{props.name}</span> はチェックアウトと /tmp
      の外にあるため、プレビューできません
    </p>
  );
}

// 合成した ask_user の質問に、選択肢と選択済み・推奨を残す。履歴だけを読む人にも
// 何から選んだか分かるようにする。回答済みで押せないので、質問カードの行から枠と面と
// 丸い印を外し、押せそうに見えない記録にする。選択済みはチェックと太字で示す。
function AskOptions(props: { options: ChatAskOption[] }) {
  return (
    <ul class="hwc-ask-options" aria-label="質問の選択肢">
      {props.options.map((option, index) => (
        <li
          class="hwc-ask-option"
          data-selected={option.selected ? "true" : undefined}
          key={`${option.label}-${index}`}
        >
          <span class="hwc-ask-option-mark" aria-hidden="true">
            {option.selected ? <CheckIcon size={14} /> : null}
          </span>
          <span class="hwc-ask-option-text">
            <span class="hwc-ask-option-label">{option.label}</span>
            {option.recommended ? <span class="hwc-ask-option-note">推奨💡</span> : null}
          </span>
          {option.selected ? <span class="hwc-visually-hidden">選択済み</span> : null}
        </li>
      ))}
    </ul>
  );
}

// 画像記法の位置に描いた画像は、末尾の一覧から外す。裸パスだけの画像と HTML は
// 本文に位置が無いので、メッセージの後ろに並べる。
export function AgentMessage(props: {
  paneId: string;
  message: ChatMessage;
  taskScope: string;
  copyButton: ComponentChildren;
  // 逐次表示の途中は本文がまだ途中。末尾の一覧と根の外の注記は、本文が出きってから出す。
  complete?: boolean;
  onOpenImage: (url: string, name: string) => void;
  onOpenPreview: (file: ChatFile) => void;
  onOpenLine: OpenLine;
}) {
  const { images, rest } = splitInlineImages(props.paneId, props.message.text, props.message.files);
  const links = messageLinks(props.paneId, props.message.links);
  const complete = props.complete !== false;
  return (
    <>
      <Markdown
        text={props.message.text}
        taskScope={props.taskScope}
        images={images}
        links={links}
        onOpenImage={props.onOpenImage}
        onOpenPreview={props.onOpenPreview}
        onOpenLine={props.onOpenLine}
      />
      {props.message.askOptions === undefined ? null : (
        <AskOptions options={props.message.askOptions} />
      )}
      {!complete || rest.length === 0 ? null : (
        <MessageFiles
          paneId={props.paneId}
          files={rest}
          onOpen={props.onOpenImage}
          onPreview={props.onOpenPreview}
        />
      )}
      {!complete || props.message.outsideFile === undefined ? null : (
        <OutsideFileNote name={props.message.outsideFile} />
      )}
      {complete ? (
        <div class="hwc-msg-meta">
          <span class="hwc-msg-time">{formatClock(props.message.at)}</span>
          {props.copyButton}
        </div>
      ) : null}
    </>
  );
}

export function UserMessage(props: {
  paneId: string;
  message: ChatMessage;
  copyButton: ComponentChildren;
  editButton?: ComponentChildren;
  onOpenImage: (url: string, name: string) => void;
  pending?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [contentHeight, setContentHeight] = useState(0);
  const [lineHeight, setLineHeight] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  const textId = `hwc-msg-text-${props.message.id}`;

  useLayoutEffect(() => {
    const element = content.current;
    if (!element) return;
    const measure = () => {
      setContentHeight(element.scrollHeight);
      setLineHeight(Number.parseFloat(getComputedStyle(element).lineHeight) || 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [props.message.text]);

  const clampHeight =
    lineHeight > 0 ? lineHeight * USER_MESSAGE_CLAMP_LINES : USER_MESSAGE_CLAMP_FALLBACK;
  const overflowing = contentHeight > clampHeight + 1;

  return (
    <>
      <div class="hwc-msg-bubble">
        {props.message.text === "" ? null : (
          <div
            class="hwc-msg-body"
            id={textId}
            ref={content}
            style={{ maxHeight: `${expanded ? contentHeight : clampHeight}px` }}
          >
            {props.message.text}
            {overflowing && !expanded ? (
              <span class="hwc-msg-more" aria-hidden="true">
                …
              </span>
            ) : null}
          </div>
        )}
        {overflowing ? (
          <button
            type="button"
            class="hwc-msg-expand"
            aria-expanded={expanded}
            aria-controls={textId}
            onClick={() => setExpanded((value) => !value)}
          >
            <span>{expanded ? "閉じる" : "もっとみる"}</span>
            <span class="hwc-msg-expand-icon">
              <ChevronRightIcon size={16} />
            </span>
          </button>
        ) : null}
        {props.message.attachments === undefined ? null : (
          <MessageAttachments
            paneId={props.paneId}
            attachments={props.message.attachments}
            onOpen={props.onOpenImage}
          />
        )}
      </div>
      <div class="hwc-msg-meta">
        {props.editButton}
        {props.copyButton}
        {props.message.answerKind === undefined ? null : (
          <span class="hwc-msg-kind">
            {props.message.answerKind === "option" ? "選択肢" : "自由入力"}
          </span>
        )}
        <span class="hwc-msg-time">{props.pending ? "送信中" : formatClock(props.message.at)}</span>
      </div>
    </>
  );
}

// 別のペインのエージェントからの依頼と返却。CLI が user の行として書くが、利用者の発話ではない。
// 吹き出しにせず、左の線と見出し 1 行に畳む。本文は開いたときだけ出す。線の色が状態なので、
// 閉じたまま並んでも拾える（色だけに頼らず、記号と文言も添える）。開閉は文字でなく SVG のボタン。
// 5 行での折り畳みは持たない。閉じていれば足りる。
export function DelegateMessage(props: {
  message: ChatMessage;
  delegate: DelegateInfo;
  // 見出しに出す送り元。ペインが閉じていれば ID。
  sender: string;
  copyButton: ComponentChildren;
}) {
  const [open, setOpen] = useState(false);
  const { message, delegate } = props;
  const { noun, status } = delegateView(delegate);
  const bodyId = `hwc-delegate-body-${message.id}`;
  return (
    <div
      class="hwc-delegate"
      data-kind={delegate.kind}
      data-tone={status?.tone}
      data-open={open ? "true" : undefined}
    >
      <div class="hwc-delegate-head">
        <span class="hwc-delegate-main">
          <span class="hwc-delegate-kind">
            {delegate.kind === "request" ? (
              <ArrowDownLeftIcon size={16} />
            ) : (
              <ReplyIcon size={16} />
            )}
          </span>
          <span class="hwc-delegate-label" title={delegate.from}>
            <span class="hwc-delegate-from">{props.sender}</span> からの{noun}
            {status === null ? null : (
              <span class="hwc-delegate-status">
                <StatusMark tone={status.tone} size={14} />
                {status.label}
              </span>
            )}
          </span>
        </span>
        <span class="hwc-msg-time">{formatClock(message.at)}</span>
        <button
          type="button"
          class="hwc-delegate-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          aria-label={`${noun}の本文`}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronRightIcon size={20} />
        </button>
      </div>
      {/* 閉じている間は中身を読み上げ・Tab 移動・選択から外す。高さだけ 0 にしても残るため。 */}
      <div class="hwc-delegate-fold" id={bodyId} inert={!open}>
        <div class="hwc-delegate-clip">
          <div class="hwc-delegate-body">
            <p class="hwc-delegate-text">{message.text}</p>
            <div class="hwc-msg-meta">{props.copyButton}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

// hwc でエージェントを起動した結果。委譲の行と同じ左の線で、中身は開かずに読めるようにする。
export function LaunchRow(props: { at: number; view: LaunchView }) {
  const { view } = props;
  return (
    <div class="hwc-delegate hwc-launch" data-tone={view.tone}>
      <div class="hwc-delegate-head">
        <span class="hwc-delegate-main">
          <span class="hwc-delegate-kind">
            {view.tone === "attention" ? <WarningIcon size={16} /> : <ArrowUpRightIcon size={16} />}
          </span>
          <span class="hwc-delegate-label">
            <span class="hwc-delegate-from">{view.title}</span>
            {view.lines.map((line) => (
              <span key={line} class="hwc-launch-line">
                {line}
              </span>
            ))}
          </span>
        </span>
        <span class="hwc-msg-time">{formatClock(props.at)}</span>
      </div>
    </div>
  );
}

// 圧縮の境目。吹き出しではなく、履歴が切り替わる区切りとして置く。
function CompactionRule() {
  return <span class="hwc-compaction-rule" aria-hidden="true" />;
}

// 要約は開かないと読めない。畳んだ 1 行だけでも、ここより前が圧縮されたことが分かる。
// 所要時間は開始を観測できたときだけ添える。リロード後は tokens とホバー時刻だけになる。
export function Compaction(props: {
  compaction: ChatCompaction;
  expandable: boolean;
  durationMs: number | null;
}) {
  const label = compactionLabel(props.compaction);
  const shown = props.durationMs === null ? label : `${formatElapsed(props.durationMs)} · ${label}`;
  const title = `${formatClock(props.compaction.at)} に圧縮`;
  if (!props.expandable || props.compaction.summary === "") {
    return (
      <p class="hwc-compaction">
        <CompactionRule />
        <span class="hwc-compaction-label" title={title}>
          {shown}
        </span>
        <CompactionRule />
      </p>
    );
  }

  return (
    <details class="hwc-compaction">
      <summary class="hwc-compaction-head">
        <CompactionRule />
        <span class="hwc-compaction-label" title={title}>
          {shown}
        </span>
        <span class="hwc-compaction-icon">
          <ChevronRightIcon size={16} />
        </span>
        <CompactionRule />
      </summary>
      <div class="hwc-compaction-body">{props.compaction.summary}</div>
    </details>
  );
}

// 背景タスクの完了通知。CLI が user の行として書くが、利用者の発話でもエージェントの発話でもない。
// 吹き出しにせず、状態と要約の 1 行に畳む。開くと要約の全文と、通知が運んだ本文を出す。
export function TaskNotice(props: { message: ChatMessage }) {
  const [open, setOpen] = useState(false);
  const { message } = props;
  const { label, tone } = taskStatusView(message.taskStatus);
  const bodyId = `hwc-task-body-${message.id}`;
  return (
    <div class="hwc-task" data-tone={tone} data-open={open ? "true" : undefined}>
      <button
        type="button"
        class="hwc-task-head"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((value) => !value)}
      >
        <StatusMark tone={tone} size={14} />
        <span class="hwc-task-status">{label}</span>
        <span class="hwc-task-summary">{message.text}</span>
        <span class="hwc-task-icon">
          <ChevronRightIcon size={16} />
        </span>
      </button>
      {/* 閉じている間は中身を読み上げ・Tab 移動・選択から外す。高さだけ 0 にしても残るため。 */}
      <div class="hwc-task-fold" id={bodyId} inert={!open}>
        <div class="hwc-task-clip">
          <div class="hwc-task-body">
            <p class="hwc-task-text">{message.text}</p>
            {message.taskDetail === undefined ? null : (
              <pre class="hwc-task-detail">{message.taskDetail}</pre>
            )}
            <span class="hwc-msg-time">{formatClock(message.at)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// `!` で打ったシェルの入力。利用者が打ったものなので右に置くが、発話の青い吹き出しにはせず、
// コマンドの控えと同じ面にして発話と区別する。
export function ShellInput(props: { message: ChatMessage; copyButton: ComponentChildren }) {
  return (
    <>
      <div class="hwc-shell-input">
        <span class="hwc-visually-hidden">シェルで実行: </span>
        <span class="hwc-shell-prompt" aria-hidden="true">
          !
        </span>
        <span class="hwc-shell-command">{props.message.text}</span>
      </div>
      <div class="hwc-msg-meta">
        {props.copyButton}
        <span class="hwc-msg-time">{formatClock(props.message.at)}</span>
      </div>
    </>
  );
}

// シェルの出力。stdout と stderr は混ぜず、stderr は記号と見出しで分ける。本文は端末の出力なので
// Markdown として解釈せず、そのまま出す。
export function ShellOutput(props: { message: ChatMessage; copyButton: ComponentChildren }) {
  const { text, shellStderr } = props.message;
  return (
    <>
      <div class="hwc-shell-output">
        {text === "" && shellStderr === undefined ? <p class="hwc-shell-empty">出力なし</p> : null}
        {text === "" ? null : <pre class="hwc-shell-stdout">{text}</pre>}
        {shellStderr === undefined ? null : (
          <div class="hwc-shell-stderr">
            <span class="hwc-shell-stderr-head">
              <StatusMark tone="attention" size={12} />
              stderr
            </span>
            <pre class="hwc-shell-stderr-text">{shellStderr}</pre>
          </div>
        )}
      </div>
      <div class="hwc-msg-meta">
        <span class="hwc-msg-time">{formatClock(props.message.at)}</span>
        {props.copyButton}
      </div>
    </>
  );
}

// ローカルで送った /compact の控え。セッションには残らないので、リロードや
// ペイン切り替えで消える。完了した compaction の直前、実行中は後から送ったメッセージの前に置く。
export function CommandEcho(props: { text: string; at: number }) {
  return (
    <li class="hwc-msg" data-role="command">
      <div class="hwc-command-echo">{props.text}</div>
      <div class="hwc-msg-meta">
        <span class="hwc-msg-time">{formatClock(props.at)}</span>
      </div>
    </li>
  );
}

// 失敗したターン。吹き出しにはせず、応答が返らなかった記録として置く。
// 本文はプロバイダが返した生の文言なので、Markdown として解釈せずそのまま出す。
export function ErrorMessage(props: { message: ChatMessage; copyButton: ComponentChildren }) {
  const count = props.message.count ?? 1;
  return (
    <>
      <div class="hwc-error">
        <span class="hwc-error-head">
          <StatusMark tone="attention" size={12} />
          応答に失敗しました
          {count > 1 ? <span class="hwc-error-count">{count} 回</span> : null}
        </span>
        <p class="hwc-error-text">{props.message.text}</p>
      </div>
      <div class="hwc-msg-meta">
        <span class="hwc-msg-time">{formatClock(props.message.at)}</span>
        {props.copyButton}
      </div>
    </>
  );
}

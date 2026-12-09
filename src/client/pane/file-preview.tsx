import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ChatFile } from "../../server/chat/contract";
import { formatFileSize } from "../../shared/attachments";
import type { FileDiff } from "../../shared/file-diff";
import {
  isHtmlName,
  looksBinary,
  messageFileLabel,
  messageLinkKindFromName,
  previewContentType,
} from "../../shared/message-files";
import { readFileDiff } from "../requests/panes-read";
import { previewTextUrl, previewUrl } from "../requests/panes-url";
import type { MessageImageSource, MessageLinkSource } from "../chat-view";
import { useCopy } from "../copy";
import { fileReference } from "../file-reference";
import { ChevronLeftIcon, CodeIcon, CopyGlyph, DiffIcon, EyeIcon } from "../icons";
import { Markdown } from "../Markdown";
import { markdownHrefs } from "../markdown/parse";
import { PreviewFrame } from "../PreviewFrame";
import { Spinner } from "../Spinner";
import { diffView } from "./diff-text";
import { FileDiffView } from "./file-diff";
import {
  isMarkdownPreviewPath,
  normalizePreviewText,
  previewLineNumbers,
  previewSlice,
  previewTokens,
  resolvePreviewReference,
} from "./preview-text";

// チャット領域に出すプレーン表示の上限。10MB のファイルをそのまま DOM に置くと、
// スマホでスクロールが重くなる。全文は既存の raw リンクから開ける。
const PREVIEW_DISPLAY_BYTES = 256 * 1024;

type PreviewBody =
  | { kind: "loading" }
  // firstLine は text の 1 行目がファイルの何行目か。
  | { kind: "text"; text: string; firstLine: number; totalBytes: number }
  | { kind: "binary" }
  | { kind: "error"; message: string };

async function readPreview(
  paneId: string,
  path: string,
  line: number | null,
  signal: AbortSignal,
): Promise<PreviewBody> {
  let response: Response;
  try {
    response = await fetch(previewTextUrl(paneId, { root: 0, name: path }), { signal });
  } catch {
    if (signal.aborted) return { kind: "loading" };
    return { kind: "error", message: "ファイルを読み込めませんでした。" };
  }

  if (response.status === 415) return { kind: "binary" };
  if (response.status === 404) return { kind: "error", message: "ファイルが見つかりません。" };
  if (!response.ok) return { kind: "error", message: "ファイルを読み込めませんでした。" };

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    if (signal.aborted) return { kind: "loading" };
    return { kind: "error", message: "ファイルを読み込めませんでした。" };
  }

  // 配信側も text/plain の NUL を見て 415 にするが、HTML など型の違う経路が増えても
  // 表示だけは必ず止まるよう、クライアントでも同じ判定をする。
  if (looksBinary(bytes)) return { kind: "binary" };

  const slice = previewSlice(bytes, line, PREVIEW_DISPLAY_BYTES);
  return {
    kind: "text",
    text: normalizePreviewText(new TextDecoder().decode(slice.bytes)),
    firstLine: slice.firstLine,
    totalBytes: bytes.byteLength,
  };
}

type FilePreviewProps = {
  paneId: string;
  path: string;
  // 開いたときに見せる行（1 始まり）。指定が無ければ null。
  line: number | null;
  // パスのコピーに使うスペースの作業ディレクトリ。分からないときは根からの相対パスをコピーする。
  workspacePath: string | null;
  // プレビュー中に新しい返答が届いたか。会話に戻るボタンにバッジを付ける。
  hasNewReply: boolean;
  // 戻り先の名前。シェルのペインでは端末出力に戻る。
  backLabel: string;
  // 狭いセルでツリーの行が消えるときだけ、この選択でここへフォーカスを移す。
  focusRequest: { focus: boolean };
  // 狭いセルでツリーを重ねている間は、プレビューを入力と読み上げから外す。
  hidden: boolean;
  onOpenImage: (url: string, name: string) => void;
  onOpenPreview: (file: ChatFile) => void;
  onClose: () => void;
};

type PreviewRefs = {
  images: Map<string, MessageImageSource>;
  links: Map<string, MessageLinkSource>;
};

// Markdown の相対参照を、表示中のファイルの場所を基準に BFF の URL へ直す。実在は
// 確かめない（会話のチップと違い、任意のファイルを開くための解決 API を通していない）。
// 配信できない形式の画像は原文のまま残し、リンクは会話と同じ行き先にする。
function previewRefs(paneId: string, path: string, text: string): PreviewRefs | undefined {
  const hrefs = markdownHrefs(text);
  if (hrefs.images.size === 0 && hrefs.links.size === 0) return undefined;
  const images = new Map<string, MessageImageSource>();
  const links = new Map<string, MessageLinkSource>();

  for (const href of hrefs.images) {
    const name = resolvePreviewReference(href, path);
    if (name === null || !previewContentType(name)?.startsWith("image/")) continue;
    images.set(href, {
      url: previewUrl(paneId, { root: 0, name }),
      label: messageFileLabel(name),
    });
  }

  for (const href of hrefs.links) {
    const name = resolvePreviewReference(href, path);
    if (name === null) continue;
    const kind = messageLinkKindFromName(name);
    if (kind === null) continue;
    if (kind === "text") {
      links.set(href, { kind, url: previewTextUrl(paneId, { root: 0, name }) });
      continue;
    }
    // 版は配信 URL に使わない（プレビューは no-store）。ChatFile の形に合わせて空にする。
    const file: ChatFile = { name, version: "", kind, root: 0 };
    links.set(href, { kind, url: previewUrl(paneId, file), file });
  }

  return images.size === 0 && links.size === 0 ? undefined : { images, links };
}

export function FilePreview(props: FilePreviewProps) {
  const [body, setBody] = useState<PreviewBody>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  // 行はソースの行なので、行を指して開いたときはソースから始める。
  const [source, setSource] = useState(props.line !== null);
  // 差分は、変更のあるファイルにだけ切り替えのボタンが出る。既定は本文のまま。
  const [diff, setDiff] = useState(false);
  const [fileDiff, setFileDiff] = useState<FileDiff | null>(null);
  const { copiedId, copy } = useCopy();
  const copied = copiedId === "path";
  const backRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLSpanElement>(null);
  // Markdown と HTML は既定でプレビューを出し、同じボタンでソースと切り替える。
  const markdown = isMarkdownPreviewPath(props.path);
  const html = isHtmlName(props.path);
  const previewLabel = markdown ? "Markdown" : "HTML";
  const showPreview = (markdown || html) && !source;
  const showMarkdown = markdown && showPreview;
  const showHtml = html && showPreview;
  // コピーするのは、貼り付け先でそのまま使える絶対パス。ツリーの行を composer へ
  // 落としたときと同じ文字列になるよう、組み立ては fileReference に任せる。
  const copyPath = fileReference(props.workspacePath, props.path, false);

  useEffect(() => {
    const controller = new AbortController();
    setBody({ kind: "loading" });
    void readPreview(props.paneId, props.path, props.line, controller.signal).then((next) => {
      if (!controller.signal.aborted) setBody(next);
    });
    return () => controller.abort();
  }, [props.paneId, props.path, props.line, attempt]);

  // 差分は本文とは別に読む。読めない・変更が無いときはボタンを出さないだけで、プレビューは動かす。
  useEffect(() => {
    const controller = new AbortController();
    setFileDiff(null);
    void readFileDiff(props.paneId, props.path, controller.signal).then((next) => {
      if (!controller.signal.aborted) setFileDiff(next);
    });
    return () => controller.abort();
  }, [props.paneId, props.path, attempt]);

  // 狭いセルでは選択時にツリーの行が消える。そのときだけフォーカスをプレビューへ
  // 移し、キーボードと読み上げが document の先頭へ戻らないようにする。同じファイルを
  // 選び直したときも store は通知しないので、選択ごとの要求で動かす。広いセルでは
  // ツリーにフォーカスを残し、続けてファイルを選べるようにする。
  useEffect(() => {
    if (!props.focusRequest.focus || props.hidden) return;
    backRef.current?.focus();
  }, [props.focusRequest, props.hidden]);

  const name = messageFileLabel(props.path);
  const diffRows = useMemo(() => (fileDiff === null ? null : diffView(fileDiff.diff)), [fileDiff]);
  const hasDiff = diffRows !== null && diffRows.rows.length > 0;
  const showDiff = diff && hasDiff;
  // 行番号と色付けは本文が届いたときに 1 回だけ作る。トークン列から VNode まで
  // 作っておき、新しい返答のバッジなど無関係な再描画で作り直さない。
  const code = useMemo(() => {
    if (body.kind !== "text" || showPreview) return null;
    const tokens = previewTokens(body.text, props.path);
    const numbers = previewLineNumbers(body.text, body.firstLine);
    return {
      numbers,
      firstLine: body.firstLine,
      lastLine: Number(numbers.slice(numbers.lastIndexOf("\n") + 1)),
      content:
        tokens === null
          ? body.text
          : tokens.map((token, index) =>
              // 演算子と句読点は色を分けない。数が多いわりに読みやすさへ寄与せず、
              // span を減らすことがスマホの描画時間に効く。
              token.kind === "plain" || token.kind === "op" ? (
                token.text
              ) : (
                <span key={index} class={`hwc-tok-${token.kind}`}>
                  {token.text}
                </span>
              ),
            ),
    };
  }, [body, props.path, showPreview]);
  // 帯を置く位置。表示している何行目かで、書き換えで無くなった行は指せない。
  const markRow =
    props.line !== null && code !== null && props.line <= code.lastLine
      ? props.line - code.firstLine
      : null;

  // scrollIntoView は外側の枠まで動かすので、プレビューのスクロールだけを送る。
  useLayoutEffect(() => {
    const scroller = bodyRef.current;
    const mark = markRef.current;
    if (scroller === null || mark === null) return;
    const offset = mark.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    scroller.scrollTop += offset - scroller.clientHeight / 3;
  }, [code]);

  // Markdown を描くときだけ、本文中の相対参照を URL へ直す。ソース表示では使わない。
  const refs = useMemo(() => {
    if (body.kind !== "text" || !showMarkdown) return undefined;
    return previewRefs(props.paneId, props.path, body.text);
  }, [body, props.paneId, props.path, showMarkdown]);
  return (
    <section
      class="hwc-file-preview"
      role="region"
      aria-label={`${name} のプレビュー`}
      inert={props.hidden}
    >
      <div class="hwc-file-preview-head">
        <button
          ref={backRef}
          type="button"
          class="hwc-file-preview-back"
          aria-label={
            props.hasNewReply ? `${props.backLabel}。新しい応答があります` : props.backLabel
          }
          onClick={props.onClose}
        >
          <ChevronLeftIcon size={16} />
          <span>{props.backLabel}</span>
          {props.hasNewReply ? <span class="hwc-file-preview-new" aria-hidden="true" /> : null}
        </button>
        <span class="hwc-file-preview-name">
          <span class="hwc-file-preview-name-text" title={props.path}>
            {name}
          </span>
          <button
            type="button"
            class="hwc-file-preview-copy"
            aria-label={copied ? "コピーしました" : "ファイルのパスをコピー"}
            onClick={() => copy("path", copyPath)}
          >
            <CopyGlyph copied={copied} />
          </button>
        </span>
        {hasDiff ? (
          <button
            type="button"
            class="hwc-file-preview-mode"
            data-active={showDiff ? "true" : undefined}
            aria-label={showDiff ? "差分を閉じる" : "差分を表示"}
            onClick={() => setDiff((current) => !current)}
          >
            <DiffIcon size={16} />
          </button>
        ) : null}
        {markdown || html ? (
          <button
            type="button"
            class="hwc-file-preview-mode"
            aria-label={
              source ? `${previewLabel} のプレビューを表示` : `${previewLabel} のソースを表示`
            }
            onClick={() => {
              // 差分から押したときも、ラベルどおりのプレビューかソースへ移る。
              setDiff(false);
              setSource((current) => !current);
            }}
          >
            {source ? <EyeIcon size={16} /> : <CodeIcon size={16} />}
          </button>
        ) : null}
      </div>
      <div
        // 切り替えるとスクロール位置が引き継がれるので、作り直して先頭から始める。
        key={showDiff ? "diff" : "content"}
        ref={bodyRef}
        class="hwc-file-preview-body"
        data-state={showDiff ? "diff" : body.kind}
      >
        {showDiff ? (
          <FileDiffView view={diffRows} truncated={fileDiff?.truncated === true} />
        ) : body.kind === "loading" ? (
          <div class="hwc-file-preview-center">
            <Spinner size={16} />
            <span role="status">読み込み中</span>
          </div>
        ) : body.kind === "binary" ? (
          <div class="hwc-file-preview-center">
            <span role="status">バイナリファイルのため表示できません</span>
          </div>
        ) : body.kind === "error" ? (
          <div class="hwc-file-preview-center">
            <span role="status">{body.message}</span>
            <button
              type="button"
              class="hwc-file-preview-retry"
              onClick={() => setAttempt((current) => current + 1)}
            >
              再試行
            </button>
          </div>
        ) : (
          <>
            {!showHtml && body.totalBytes > PREVIEW_DISPLAY_BYTES ? (
              <p class="hwc-output-notice hwc-file-preview-notice">
                大きいファイルのため
                {body.firstLine === 1 ? "先頭 " : ` ${body.firstLine} 行目から `}
                256KB を表示しています（全{formatFileSize(body.totalBytes)}）。
                <a
                  class="hwc-file-preview-more"
                  href={previewTextUrl(props.paneId, { root: 0, name: props.path })}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  全文を開く
                </a>
              </p>
            ) : null}
            {showMarkdown ? (
              <div class="hwc-file-preview-md">
                <Markdown
                  text={body.text}
                  taskScope={name}
                  images={refs?.images}
                  links={refs?.links}
                  onOpenImage={props.onOpenImage}
                  onOpenPreview={props.onOpenPreview}
                />
              </div>
            ) : showHtml ? (
              <div class="hwc-file-preview-html">
                <PreviewFrame
                  paneId={props.paneId}
                  file={{ root: 0, name: props.path }}
                  title={`${name} のプレビュー`}
                />
              </div>
            ) : (
              <div class="hwc-file-preview-code">
                <pre class="hwc-file-preview-lines" aria-hidden="true">
                  {code?.numbers}
                </pre>
                <pre class="hwc-file-preview-text">{code?.content}</pre>
                {markRow === null ? null : (
                  <pre class="hwc-file-preview-mark" aria-hidden="true">
                    {"\n".repeat(markRow)}
                    <span ref={markRef} class="hwc-file-preview-mark-line">
                      {" "}
                    </span>
                  </pre>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

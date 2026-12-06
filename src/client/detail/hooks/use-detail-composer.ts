import { useEffect, useState } from "preact/hooks";
import type { RefObject } from "preact";
import type { ChatMessage, ChatSnapshot } from "../../../server/chat/contract";
import type { PaneState } from "../../../server/herdr/state";
import type { ProjectEntry } from "../../../shared/projects";
import type { Template } from "../../../shared/templates";
import { attachmentKindOfFileName } from "../../../shared/attachments";
import { attachmentStore, type AttachedFile } from "../../attachment-store";
import { uploadFailureNotice } from "../../attachments";
import { cacheView, contextMeter, type CacheView, type ContextMeterView } from "../../chat";
import { type CommandId, commandCandidates, compactAlreadyDone } from "../../commands";
import { filterProjects, highlightedProject } from "../../projects";
import { canSend, canStop } from "../../reply";
import { isShellPane } from "../../select";
import { uploadAttachment } from "../../requests/panes";
import type { SelectionToolbarState } from "../../SelectionToolbar";
import type { PaneLaunchView } from "../../starting";
import { useAttachments } from "../../pane/use-attachments";
import { type Composer, useComposer } from "../../pane/use-composer";
import { canSubmitComposer } from "../../pane/composer-send";
import { type ComposerHeight, useComposerHeight } from "../../pane/use-composer-height";
import {
  useCompactionEcho,
  type CompactionDuration,
  type CompactionEcho,
  type CompactionRun,
} from "../../pane/use-compaction-echo";
import { useProjects } from "../../use-projects";
import { useSelectionToolbar } from "../../pane/use-selection-toolbar";
import { useTemplates } from "../../pane/use-templates";

// 入力欄のセクションが読む状態。送信・停止の通信は actions 側に残し、ここは入力欄の
// 状態と、ボタンを押せるかの判断を持つ。
type DetailComposerOptions = {
  pane: PaneState;
  compact: boolean;
  sending: boolean;
  // 入力欄を閉じているか。
  inputDisabled: boolean;
  // 起動の待ちで、送信・添付・コマンドを受け付けないか。
  launchBlocked: boolean;
  // 起動の待ち・失敗の行。準備ができていれば null。
  launchNote: PaneLaunchView | null;
  // 起動を頼んだペイン。入力欄へ焦点を移す契機に使う。
  launch: PaneLaunchView | null;
  shell: boolean;
  snapshot: ChatSnapshot | null;
  replying: boolean;
  resetting: boolean;
  running: boolean;
  // サーバーの時計で刻んだ「今」。キャッシュの残り時間をここから引く。
  now: number;
  scroller: RefObject<HTMLDivElement | null>;
  frame: RefObject<HTMLDivElement | null>;
};

export type DetailComposer = {
  composer: Composer;
  height: ComposerHeight;
  selectionToolbar: SelectionToolbarState | null;
  quoting: RefObject<boolean>;
  dismissSelection: () => void;
  closeToolbar: () => void;
  attachments: readonly AttachedFile[];
  templates: Template[] | null;
  editTarget: ChatMessage | null;
  compactDone: boolean;
  candidates: readonly CommandId[];
  suggestions: readonly ProjectEntry[];
  suggested: ProjectEntry | null;
  sendable: boolean;
  stop: boolean;
  sendingAny: boolean;
  busy: boolean;
  // 送信ボタンと Enter が同じ判定を使う。停止中はどちらも送らない。
  canSubmit: boolean;
  placeholder: string;
  templateBlock: string | null;
  launchNote: PaneLaunchView | null;
  compactionRun: CompactionRun | null;
  compactionEcho: CompactionEcho | null;
  compactionDuration: CompactionDuration | null;
  compactionElapsedMs: number | null;
  visibleCompactionEcho: CompactionEcho | null;
  compacting: boolean;
  markCompaction: (baselineAt: number | null, text: string) => void;
  clearCompaction: () => void;
  resetCompaction: () => void;
  stopping: boolean;
  setStopping: (stopping: boolean) => void;
  removeAttachment: (key: string) => void;
  meter: ContextMeterView | null;
  cache: CacheView | null;
};

export function useDetailComposer(options: DetailComposerOptions): DetailComposer {
  const {
    pane,
    compact,
    sending,
    inputDisabled,
    launchBlocked,
    launchNote,
    launch,
    shell,
    snapshot,
    replying,
    resetting,
    running,
    now,
    scroller,
    frame,
  } = options;
  // 入力欄の状態と遷移は useComposer が持つ。ここは添付と定型文の取得だけを残す。
  const attachments = useAttachments(pane.id);
  // + メニューの「定型文を引用」を押せるかだけに使う。読めなければ押せる側に倒す。
  const templates = useTemplates(!isShellPane(pane));
  // 入力欄の高さ・キャレット・開閉は hook が持つ。中身に合わせて測り直す条件も
  // そこに閉じてある（描画の前に合わせないと、iOS で入力欄が跳ねる）。
  const height = useComposerHeight({ compact, inputDisabled });
  const { selectionToolbar, quoting, dismissSelection, closeToolbar } = useSelectionToolbar({
    paneId: pane.id,
    scroller,
    frame,
  });

  // 作ったペインは、閉じたダイアログの続きでそのまま打ち始められるように焦点を移す。
  // iOS は非同期の後にキーボードを出さないことがあるので、焦点だけを合わせる。
  useEffect(() => {
    if (launch === null || launch.phase !== "launching") return;
    height.field.current?.focus();
  }, [launch === null ? null : launch.phase]);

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
  // hooks/use-detail-actions に残す。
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
  const [stopping, setStopping] = useState(false);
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
  // モデルと effort が無くても、コンテキストの材料があれば行を出す。
  const meter = contextMeter(snapshot?.context ?? null);
  const cache = cacheView(snapshot?.cacheExpiresAt, now);

  // 外した添付は送らない。進行中のアップロードも止める。保存先のファイルは消さない。
  const removeAttachment = (key: string) => attachmentStore.remove(pane.id, key);

  return {
    composer,
    height,
    selectionToolbar,
    quoting,
    dismissSelection,
    closeToolbar,
    attachments,
    templates,
    editTarget,
    compactDone,
    candidates,
    suggestions,
    suggested,
    sendable,
    stop,
    sendingAny,
    busy,
    canSubmit,
    placeholder,
    templateBlock,
    launchNote,
    compactionRun,
    compactionEcho,
    compactionDuration,
    compactionElapsedMs,
    visibleCompactionEcho,
    compacting,
    markCompaction,
    clearCompaction,
    resetCompaction,
    stopping,
    setStopping,
    removeAttachment,
    meter,
    cache,
  };
}

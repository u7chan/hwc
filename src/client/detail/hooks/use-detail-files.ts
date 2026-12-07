import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import type { OpenLine } from "../../chat-view";
import { fileTreeStore, type FileTreeView, type LineJump } from "../../file-tree-store";
import type { TreeFocusRequest } from "../../pane/file-tree";
import { useFilePreview, useFilePreviewJump } from "../../pane/use-file-tree";
import { useFileTreePanel } from "../../pane/use-file-tree-panel";

// ファイルのセクションが読む状態。ツリーの開閉とプレビューの対象は、見出しのボタン・
// 会話の重なり方・プレビューの 3 か所が同じ値を読むので、ここに 1 つだけ置く。
type DetailFilesOptions = {
  paneId: string;
  // 意味は PaneDetailProps の current が持つ。
  current: boolean;
  // 意味は use-file-tree-panel の frameWidth が持つ。
  frameWidth: number | null;
  // 意味は use-file-tree-panel の treeWidth が持つ。
  treeWidth: number;
  // ツリーの根。ライブ更新で変わると、取得済みの相対パスの意味が変わる。
  workspacePath: string | null;
};

export type DetailFiles = {
  view: FileTreeView;
  buttonRef: RefObject<HTMLButtonElement | null>;
  open: boolean;
  sideBySide: boolean;
  overlay: boolean;
  shown: boolean;
  closing: boolean;
  focusRequest: TreeFocusRequest;
  // focus はキーで開いたときだけ true。ポインタで開いたときに焦点を飛ばさない。
  toggle: (focus: boolean) => void;
  refresh: () => void;
  previewPath: string | null;
  previewJump: LineJump | null;
  previewFocus: { focus: boolean };
  previewOpen: boolean;
  // 会話を隠しているか。ツリーの重なりとプレビューのどちらでも隠す。
  chatHidden: boolean;
  // 狭いセルではツリーが会話を覆う。選んだら閉じて、プレビューを見せる。
  onFileSelected: () => void;
  openLine: OpenLine;
  closePreview: () => void;
};

export function useDetailFiles(options: DetailFilesOptions): DetailFiles {
  const { paneId, current, frameWidth, treeWidth, workspacePath } = options;
  const {
    view,
    buttonRef,
    open,
    sideBySide,
    overlay,
    shown,
    closing,
    focusRequest,
    close,
    toggle,
  } = useFileTreePanel({ paneId, current, frameWidth, treeWidth });
  const previewPath = useFilePreview(paneId);
  const previewJump = useFilePreviewJump(paneId);
  // ライブ更新でスペースの根が変わると、取得済みの相対パスと選択中のファイルの意味が
  // 変わる。次の取得から新しい根で解決するよう、store の根を合わせる。
  useEffect(() => {
    fileTreeStore.syncRoot(paneId, workspacePath);
  }, [paneId, workspacePath]);
  // 狭いセルで選択したときだけ、プレビューへフォーカスを移す。
  const [previewFocus, setPreviewFocus] = useState<{ focus: boolean }>({ focus: false });
  const previewOpen = previewPath !== null;
  // 会話は DOM に残してスクロール位置を保ち、表示だけを差し替える。
  const chatHidden = overlay || previewOpen;

  // 本文のリンクから開いたときの戻り先。ツリーから選び直したら捨てる。
  const openerRef = useRef<HTMLElement | null>(null);

  const onFileSelected = () => {
    openerRef.current = null;
    // 同じファイルを選び直してもフォーカスが body に落ちないよう、選択ごとに要求する。
    setPreviewFocus({ focus: !sideBySide });
    if (!sideBySide) close();
  };

  // 本文のリンクから開く。プレビューは会話を覆うので、広いセルでも焦点を移す。
  const openLine: OpenLine = (target, opener) => {
    openerRef.current = opener;
    fileTreeStore.selectFile(paneId, target.path, target.line);
    setPreviewFocus({ focus: true });
  };

  const closePreview = () => {
    fileTreeStore.clearPreview(paneId);
    // 閉じた後にフォーカスが body へ落ちないよう、ツリーの入口へ戻す。
    if (openerRef.current === null) buttonRef.current?.focus();
  };

  // 押したリンクは会話の inert が外れるまで焦点を受けないので、描き直した後に戻す。
  useLayoutEffect(() => {
    const opener = openerRef.current;
    if (previewOpen || opener === null) return;
    openerRef.current = null;
    if (opener.isConnected) opener.focus({ preventScroll: true });
    else buttonRef.current?.focus();
  }, [previewOpen, buttonRef]);

  return {
    view,
    buttonRef,
    open,
    sideBySide,
    overlay,
    shown,
    closing,
    focusRequest,
    toggle,
    refresh: () => fileTreeStore.refresh(paneId),
    previewPath,
    previewJump,
    previewFocus,
    previewOpen,
    chatHidden,
    onFileSelected,
    openLine,
    closePreview,
  };
}

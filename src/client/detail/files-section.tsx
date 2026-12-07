import type { RefObject } from "preact";
import type { ChatFile } from "../../server/chat/contract";
import type { FileTreeEntry } from "../../shared/file-tree";
import { FILE_REFERENCE_TYPE, fileReference } from "../file-reference";
import type { FileTreeIcons } from "../file-tree-display";
import { fileTreeStore, type FileTreeView, type LineJump } from "../file-tree-store";
import { FilePreview } from "../pane/file-preview";
import { FileTree, type TreeFocusRequest } from "../pane/file-tree";
import type { FileTreeSide } from "../file-tree-side";

// ツリーの 1 枚。開閉のアニメーションと、行から広げる操作（選択・メニュー・D&D）を持つ。
export function TreeSection(props: {
  paneId: string;
  view: FileTreeView;
  icons: FileTreeIcons;
  // 広いセルでは会話の左右どちらか、狭いセルでは会話の上に重ねる。
  side: boolean;
  shown: boolean;
  closing: boolean;
  focusRequest: TreeFocusRequest;
  selectedPath: string | null;
  // ツリーの根。行を運ぶパス文字列と、メニューの「パスをコピー」をここから組み立てる。
  workspacePath: string | null;
  onCreateSpace: (path: string) => void;
  onOpenImage: (url: string, name: string) => void;
  // 行を選んだあと。狭いセルではツリーを閉じてプレビューを見せる。
  onSelected: () => void;
  // メニューを閉じたとき、行ごと消えて戻り先が無ければここへ焦点を戻す。
  fallbackFocusRef: RefObject<HTMLElement | null>;
}) {
  // 行のドラッグは、プレビューの「パスをコピー」と同じ文字列を運ぶ。ツリーの根は
  // スペースのチェックアウトで、ペインの cwd とは限らない。
  const startDrag = (event: DragEvent, entry: FileTreeEntry) => {
    const transfer = event.dataTransfer;
    if (transfer === null) return;
    transfer.setData(
      FILE_REFERENCE_TYPE,
      fileReference(props.workspacePath, entry.path, entry.kind === "dir"),
    );
    transfer.effectAllowed = "copy";
  };
  return (
    <FileTree
      paneId={props.paneId}
      view={props.view}
      icons={props.icons}
      side={props.side}
      shown={props.shown}
      closing={props.closing}
      focusRequest={props.focusRequest}
      selectedPath={props.selectedPath}
      onToggle={(path) => fileTreeStore.toggle(props.paneId, path)}
      onRetry={(path) => fileTreeStore.retry(props.paneId, path)}
      onSelectFile={(path) => {
        fileTreeStore.selectFile(props.paneId, path);
        props.onSelected();
      }}
      onOpenImage={props.onOpenImage}
      onDragStart={startDrag}
      onCreateSpace={props.onCreateSpace}
      onOpenMenu={(entry, trigger) =>
        fileTreeStore.openRowMenu(props.paneId, {
          path: entry.path,
          name: entry.name,
          // 子を持てないフォルダ（根の外を指す symlink）は BFF がパスを解決できない。
          // その行のメニューからは作れないので、項目を出さない。
          newSpace: entry.kind === "dir" && entry.expandable,
          trigger,
          // 根はメニューを開いた時点で固める（開いた後の根の変化で文字列を組み直さない）。
          copyTarget: fileReference(props.workspacePath, entry.path, entry.kind === "dir"),
        })
      }
      onCloseMenu={(path) => fileTreeStore.closeRowMenu(props.paneId, path)}
      onClearMenu={(path) => fileTreeStore.clearRowMenu(props.paneId, path)}
      fallbackFocusRef={props.fallbackFocusRef}
    />
  );
}

// 並べたツリーの見出し。ツリーの幅と同じ分を、選択中ファイルの在り処に使う。
// 未選択なら何も指していないので空のままにする。長さは CSS が列幅で詰め、
// 末尾のファイル名が残る。全文は title に置く。
export function TreeHead(props: {
  side: FileTreeSide;
  shown: boolean;
  closing: boolean;
  // 選択中のファイル。未選択なら null。
  path: string | null;
}) {
  return (
    <span
      class="hwc-pane-head-tree"
      data-edge={props.side}
      data-shown={props.shown ? "true" : "false"}
      data-closing={props.closing ? "true" : undefined}
    >
      {props.path === null ? null : (
        <span class="hwc-pane-head-tree-path" title={props.path}>
          <bdi>{props.path}</bdi>
        </span>
      )}
    </span>
  );
}

// 選択中のファイル。会話の上に重ね、戻ると同じ位置の会話へ返す。
export function PreviewSection(props: {
  paneId: string;
  path: string;
  jump: LineJump | null;
  workspacePath: string | null;
  hasNewReply: boolean;
  // 戻り先の名前。会話か端末出力か。
  backLabel: string;
  focusRequest: { focus: boolean };
  hidden: boolean;
  onOpenImage: (url: string, name: string) => void;
  onOpenPreview: (file: ChatFile) => void;
  onClose: () => void;
}) {
  return (
    <FilePreview
      // 行を指すたびに作り直し、最新の中身をソース表示で開き直す。
      key={`${props.path}#${props.jump?.seq ?? ""}`}
      paneId={props.paneId}
      path={props.path}
      line={props.jump?.line ?? null}
      workspacePath={props.workspacePath}
      hasNewReply={props.hasNewReply}
      backLabel={props.backLabel}
      focusRequest={props.focusRequest}
      hidden={props.hidden}
      onOpenImage={props.onOpenImage}
      onOpenPreview={props.onOpenPreview}
      onClose={props.onClose}
    />
  );
}

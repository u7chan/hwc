import type { FileTreeAppearance } from "../file-tree-display";
import { FileTreeResizer } from "../pane/file-tree-resizer";
import { TreeSection } from "./files-section";
import type { DetailFiles } from "./hooks/use-detail-files";

// ツリーの列が読む値。左右のどちらに置くかは見え方の設定、並べるかはセルの幅で決まる。
export type TreeColumnView = {
  paneId: string;
  files: DetailFiles;
  appearance: FileTreeAppearance;
  frameWidth: number | null;
  workspacePath: string | null;
  onCreateSpace: (path: string) => void;
  onOpenImage: (url: string, name: string) => void;
};

const treeElement = (view: TreeColumnView) => (
  <TreeSection
    paneId={view.paneId}
    view={view.files.view}
    icons={view.appearance.icons}
    side={view.files.sideBySide}
    shown={view.files.shown}
    closing={view.files.closing}
    focusRequest={view.files.focusRequest}
    selectedPath={view.files.previewPath}
    workspacePath={view.workspacePath}
    onCreateSpace={view.onCreateSpace}
    onOpenImage={view.onOpenImage}
    onSelected={view.files.onFileSelected}
    fallbackFocusRef={view.files.buttonRef}
  />
);

// 並べたツリー。position は本文の左右どちらの枠かで、設定の side と合う側だけを描く。
export function TreeAside(props: { view: TreeColumnView; position: "left" | "right" }) {
  const { view } = props;
  if (!view.files.sideBySide || view.appearance.side !== props.position) return null;
  const resizer =
    !view.files.closing && view.frameWidth !== null ? (
      <FileTreeResizer
        side={props.position}
        width={view.appearance.width}
        cellWidth={view.frameWidth}
        onChange={view.appearance.onWidthChange}
        onCommit={view.appearance.onWidthCommit}
      />
    ) : null;
  return (
    <>
      {props.position === "right" ? resizer : null}
      {treeElement(view)}
      {props.position === "left" ? resizer : null}
    </>
  );
}

// 狭いセルでは、開いたツリーを会話の上に重ねる。
export function TreeOverlay(props: { view: TreeColumnView }) {
  if (!props.view.files.open || props.view.files.sideBySide) return null;
  return treeElement(props.view);
}

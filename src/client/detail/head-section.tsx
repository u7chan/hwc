import type { PaneState } from "../../server/herdr/state";
import type { GitSync } from "../../shared/git";
import type { FileTreeAppearance } from "../file-tree-display";
import { PaneHead, type HeadMenu } from "../pane/pane-head";
import { usePullRequest } from "../pull-request";
import type { PaneContext } from "../select-tabs";
import { TreeHead } from "./files-section";
import type { DetailChat } from "./hooks/use-detail-chat";
import type { DetailFiles } from "./hooks/use-detail-files";

// セルの見出し。分割セルも含め、PR は一覧と同じ取得結果を共有する（GET は 1 回）。
export function DetailHead(props: {
  pane: PaneState;
  context: PaneContext;
  parentPaneIds: ReadonlySet<string>;
  branch: string | null;
  sync: GitSync | null;
  spaceMenu: HeadMenu;
  paneMenu: HeadMenu;
  files: DetailFiles;
  chat: DetailChat;
  treeAppearance: FileTreeAppearance;
  copied: boolean;
  onCopy: () => void;
}) {
  const pullRequest = usePullRequest(
    props.context.workspaceId,
    props.branch,
    props.sync?.upstreamBranch ?? null,
  );
  const treeHead = props.files.sideBySide ? (
    <TreeHead
      side={props.treeAppearance.side}
      shown={props.files.shown}
      closing={props.files.closing}
      path={props.files.previewPath}
    />
  ) : null;
  return (
    <PaneHead
      pane={props.pane}
      context={props.context}
      parentPaneIds={props.parentPaneIds}
      branch={props.branch}
      sync={props.sync}
      pullRequest={pullRequest}
      files={{
        open: props.files.open && !props.files.closing,
        buttonRef: props.files.buttonRef,
        onToggle: () => props.files.toggle(false),
        refreshing: props.files.view.refreshing,
        onRefresh: props.files.refresh,
      }}
      // 確認ビューの間は本文が確認カードのままで、切り替えても変わらない。
      terminal={
        (props.pane.chat || props.chat.chatToStart) && !props.chat.readOnly
          ? {
              active: props.chat.terminalShown,
              onToggle: props.chat.terminalShown
                ? props.chat.showConversation
                : props.chat.chooseTerminal,
            }
          : null
      }
      copy={{ copied: props.copied, onCopy: props.onCopy }}
      spaceMenu={props.spaceMenu}
      paneMenu={props.paneMenu}
      leading={props.files.sideBySide && props.treeAppearance.side === "left" ? treeHead : null}
      trailing={props.files.sideBySide && props.treeAppearance.side === "right" ? treeHead : null}
    />
  );
}

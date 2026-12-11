import type { PaneState, WorkspaceState } from "../../server/herdr/state";
import { CloseConfirm } from "../CloseConfirm";
import { CloseSpaceConfirm } from "../CloseSpaceConfirm";
import { CreatePane } from "../CreatePane";
import { DragGhost } from "../DragGhost";
import { GitHubMenu } from "../GitHubMenu";
import { ArrowUpIcon, ChevronRightIcon, TrashIcon, WorktreeIcon } from "../icons";
import { ImageViewer } from "../ImageViewer";
import { shortenSpaceName } from "../labels";
import { Menu } from "../Menu";
import { PaneMenu } from "../PaneMenu";
import { RenamePane } from "../RenamePane";
import { RemoveWorktreeConfirm } from "../RemoveWorktreeConfirm";
import type { LaunchIntent } from "../starting";
import { WorkspaceGitActions } from "../WorkspaceGitActions";
import { WorkspaceMenuHead } from "../WorkspaceMenuHead";
import type { MenuView } from "./menu";
import type {
  Closing,
  ClosingSpace,
  CreatingPane,
  DropTarget,
  OperationMenu,
  Removing,
  RenamingPane,
  RemovingPhase,
} from "./types";
import type { ConfirmFlow } from "./hooks/use-confirm-flow";
import type { GitActionName } from "../requests/workspaces";

// メニューの中身と、その項目が呼ぶ操作。開いていなければ operation が null。
export type MenuOverlay = MenuView & {
  operation: OperationMenu | null;
  dismiss: () => void;
  close: () => void;
  // 閉じるアニメーションが終わったメニューを落とす。
  exited: () => void;
  openCreate: (paneId: string) => void;
  openRename: (pane: PaneState) => void;
  clearOutput: (paneId: string) => Promise<boolean>;
  openCloseConfirm: () => void;
  openCreateWorktree: () => void;
  openRemoveWorktree: () => void;
  openCloseSpace: () => void;
  moveToTop: () => void;
  runGitAction: (workspaceId: string, action: GitActionName) => Promise<void>;
};

// 確認はどれも、フロー（送信中・失敗の表示）と対象の表示名だけを渡す。
export type ClosingOverlay = { flow: ConfirmFlow<Closing>; pane: PaneState | null };

export type RemovingOverlay = {
  flow: ConfirmFlow<Removing, RemovingPhase>;
  workspace: WorkspaceState | null;
};

export type ClosingSpaceOverlay = { flow: ConfirmFlow<ClosingSpace> };

export type AppOverlaysProps = {
  wide: boolean;
  dragging: { paneId: string; target: DropTarget | null } | null;
  draggingLabel: string;
  menu: MenuOverlay;
  closing: ClosingOverlay;
  removing: RemovingOverlay;
  closingSpace: ClosingSpaceOverlay;
  creating: CreatingPane | null;
  mcpEnabled: boolean | null;
  setCreating: (value: CreatingPane | null) => void;
  renaming: RenamingPane | null;
  setRenaming: (value: RenamingPane | null) => void;
  setPendingSelect: (value: string | null) => void;
  beginLaunch: (paneId: string, intent: LaunchIntent | null) => void;
  viewer: { url: string; name: string } | null;
  setViewer: (value: { url: string; name: string } | null) => void;
};

export function AppOverlays(props: AppOverlaysProps) {
  const {
    wide,
    dragging,
    draggingLabel,
    menu,
    closing,
    removing,
    closingSpace,
    creating,
    mcpEnabled,
    setCreating,
    renaming,
    setRenaming,
    setPendingSelect,
    beginLaunch,
    viewer,
    setViewer,
  } = props;
  const { operation, pane: menuPane, workspace: menuWorkspace } = menu;
  const { flow: closingFlow, pane: closingPane } = closing;
  const { flow: removingFlow, workspace: removingWorkspace } = removing;
  const closingSpaceFlow = closingSpace.flow;

  return (
    <>
      {dragging === null ? null : <DragGhost label={draggingLabel} />}

      {operation === null || (menuPane === null && menuWorkspace === null) ? null : (
        <Menu
          key={`${operation.target.kind}:${operation.target.id}`}
          label={`${menuWorkspace?.label ?? menu.paneId} の操作`}
          trigger={operation.trigger}
          open={operation.open}
          onClose={menu.dismiss}
          onExited={menu.exited}
          closeOnScroll={operation.listScope !== null}
        >
          {menuPane === null ? null : (
            <PaneMenu
              pane={menuPane}
              workspacePath={menu.row?.workspace.path ?? null}
              closeAction={menu.closeAction}
              treeRefreshInMenu={!wide}
              onCreate={() => menu.openCreate(menuPane.id)}
              onRename={() => menu.openRename(menuPane)}
              onClearOutput={() => menu.clearOutput(menuPane.id)}
              onClosePane={menu.openCloseConfirm}
              onDismiss={menu.close}
            />
          )}
          {menuWorkspace === null ? null : (
            <>
              <WorkspaceMenuHead
                label={shortenSpaceName(menuWorkspace)}
                branch={menuWorkspace.branch ?? null}
                path={menuWorkspace.path ?? null}
              />
              {menu.pullRequest === null && menu.repoUrl === null ? null : (
                <>
                  <hr class="hwc-menu-separator" />
                  {menu.pullRequest === null ? null : (
                    <a
                      class="hwc-menu-item"
                      role="menuitem"
                      href={menu.pullRequest.url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={menu.close}
                    >
                      <ChevronRightIcon size={14} />
                      PR #{menu.pullRequest.number} を開く
                    </a>
                  )}
                  {menu.repoUrl === null ? null : (
                    // 退場中に同じメニューを開き直すと Menu は作り直されない。開閉のたびに
                    // 作り直し、隣のカードやシートの開閉を次のオープンへ持ち越さない。
                    <GitHubMenu
                      key={operation.open ? "open" : "closed"}
                      repoUrl={menu.repoUrl}
                      wide={wide}
                      onNavigate={menu.close}
                    />
                  )}
                </>
              )}
              <WorkspaceGitActions
                sync={menuWorkspace.sync ?? null}
                detached={menu.detached}
                canSwitch={menu.canSwitchBranch}
                busy={menu.gitBusy}
                failed={menu.gitFailed}
                onRun={(action) => void menu.runGitAction(menuWorkspace.id, action)}
              />
              {menu.canMoveToTop ? (
                <>
                  <hr class="hwc-menu-separator" />
                  <button
                    type="button"
                    role="menuitem"
                    class="hwc-menu-item"
                    onClick={menu.moveToTop}
                  >
                    <ArrowUpIcon size={14} />
                    先頭へ移動
                  </button>
                </>
              ) : null}
              {menu.canCreateWorktree ? (
                <>
                  <hr class="hwc-menu-separator" />
                  <button
                    type="button"
                    role="menuitem"
                    class="hwc-menu-item"
                    onClick={menu.openCreateWorktree}
                  >
                    <WorktreeIcon size={14} />
                    新しいワークツリー
                  </button>
                </>
              ) : null}
              {menuWorkspace.worktree?.managed === true &&
              menuWorkspace.worktree.isLinkedWorktree ? (
                <>
                  <hr class="hwc-menu-separator" />
                  <button
                    type="button"
                    role="menuitem"
                    class="hwc-menu-item hwc-menu-item--danger"
                    onClick={menu.openRemoveWorktree}
                  >
                    <TrashIcon size={14} />
                    ワークツリーを削除
                  </button>
                </>
              ) : null}
              {menu.canCloseSpace ? (
                <>
                  <hr class="hwc-menu-separator" />
                  <button
                    type="button"
                    role="menuitem"
                    class="hwc-menu-item hwc-menu-item--danger"
                    onClick={menu.openCloseSpace}
                  >
                    <TrashIcon size={14} />
                    スペースを閉じる
                  </button>
                </>
              ) : null}
            </>
          )}
        </Menu>
      )}

      {closingFlow.state === null || closingPane === null ? null : (
        <CloseConfirm
          pane={closingPane}
          action={closingFlow.state.target.action}
          available={closingFlow.available}
          busy={closingFlow.state.phase === "busy"}
          failed={closingFlow.state.phase === "failed"}
          onConfirm={closingFlow.confirm}
          onCancel={closingFlow.cancel}
        />
      )}

      {removingFlow.state === null ||
      removingFlow.state.phase === "leave" ||
      removingWorkspace === null ? null : (
        <RemoveWorktreeConfirm
          label={removingFlow.state.target.label}
          checkoutPath={removingFlow.state.target.checkoutPath}
          available={removingFlow.available}
          busy={removingFlow.state.phase === "busy"}
          failed={removingFlow.state.phase === "failed"}
          onConfirm={removingFlow.confirm}
          onCancel={removingFlow.cancel}
        />
      )}

      {closingSpaceFlow.state === null ? null : (
        <CloseSpaceConfirm
          label={closingSpaceFlow.state.target.label}
          path={closingSpaceFlow.state.target.path}
          available={closingSpaceFlow.available}
          busy={closingSpaceFlow.state.phase === "busy"}
          failed={closingSpaceFlow.state.phase === "failed"}
          onConfirm={closingSpaceFlow.confirm}
          onCancel={closingSpaceFlow.cancel}
        />
      )}

      {creating === null ? null : (
        <CreatePane
          paneId={creating.paneId}
          target={creating.target}
          mcpEnabled={mcpEnabled}
          onCreated={(paneId, launch) => {
            setPendingSelect(paneId);
            beginLaunch(paneId, launch);
          }}
          onClose={() => setCreating(null)}
        />
      )}

      {renaming === null ? null : (
        <RenamePane
          key={renaming.paneId}
          paneId={renaming.paneId}
          label={renaming.label}
          onClose={() => setRenaming(null)}
        />
      )}

      {viewer === null ? null : (
        <ImageViewer url={viewer.url} name={viewer.name} onClose={() => setViewer(null)} />
      )}
    </>
  );
}

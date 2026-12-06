import { useRef, useState } from "preact/hooks";
import type { AppState } from "../../../server/herdr/state";
import { paneCloseAction } from "../../../shared/pane-close";
import type { PullRequest } from "../../../shared/pull-request";
import { runWorkspaceGit, type GitActionName } from "../../requests/workspaces";
import type { ListScope } from "../../scope";
import { successorTab, type SplitView } from "../../split-view";
import { menuView, type MenuView } from "../menu";
import type { GitAction, OperationMenu } from "../types";
import type { UseLeaveAnimation } from "./use-leave-animation";

export type UseAppMenus = {
  menu: OperationMenu | null;
  gitAction: GitAction | null;
  // 開いているメニューの中身。閉じていれば空。
  menuItems: MenuView;
  openPaneMenu: (paneId: string, trigger: HTMLElement, listScope?: ListScope | null) => void;
  openWorkspaceMenu: (
    workspaceId: string,
    trigger: HTMLElement,
    listScope?: ListScope | null,
  ) => void;
  closeMenu: () => void;
  dropClosedMenu: () => void;
  dismissMenu: () => void;
  runGitAction: (workspaceId: string, action: GitActionName) => Promise<void>;
  // 一覧の「先頭へ移動」。一覧がアニメーションを 1 度だけ起こせるよう、token で示す。
  moveToTop: { workspaceId: string; token: number } | null;
  handledMoveToTop: () => void;
  moveWorkspaceToTop: () => void;
  openCloseConfirm: () => void;
  openRemoveWorktreeConfirm: () => void;
  openCloseSpaceConfirm: () => void;
};

type AppMenusOptions = {
  state: AppState | null;
  split: SplitView;
  pullRequests: ReadonlyMap<string, PullRequest | null>;
  leave: UseLeaveAnimation;
};

// メニューと、その項目が呼ぶ操作を 1 つのまとまりにする。メニューはセルの外（App 直下）に
// 1 つだけ出す。セルは container-type を持ち、内側の fixed はセル基準になるため。
export function useAppMenus(options: AppMenusOptions): UseAppMenus {
  const { state, split, pullRequests, leave } = options;
  const { closing, removing, closingSpace } = leave;
  const [menu, setMenu] = useState<OperationMenu | null>(null);
  // メニューを閉じても続く操作。busy はメニューの外に置き、開き直しても実行中を出す。
  const [gitAction, setGitAction] = useState<GitAction | null>(null);
  const gitActionInFlight = useRef(false);
  const [moveToTop, setMoveToTop] = useState<{ workspaceId: string; token: number } | null>(null);
  const moveToTopSeq = useRef(0);

  const openPaneMenu = (
    paneId: string,
    trigger: HTMLElement,
    listScope: ListScope | null = null,
  ) => {
    setMenu({ target: { kind: "pane", id: paneId }, trigger, listScope, open: true });
  };

  // スペースの状態表示と見出しの「…」は同じメニューを開く。操作の入口を 1 つに保つ。
  const openWorkspaceMenu = (
    workspaceId: string,
    trigger: HTMLElement,
    listScope: ListScope | null = null,
  ) => {
    // 前回の失敗を今回の結果として見せない。開き直したときは空の状態から始める。
    setGitAction((current) => (current?.phase === "failed" ? null : current));
    setMenu({ target: { kind: "workspace", id: workspaceId }, trigger, listScope, open: true });
  };

  const closeMenu = () => {
    // 送信中に別のメニューを開き直しても、古い応答で新しいメニューを閉じない。
    setMenu((current) =>
      current !== null && current === menu ? { ...current, open: false } : current,
    );
  };

  // 閉じるアニメーションが終わったメニューを落とす。開き直していたら残す。
  const dropClosedMenu = () => setMenu((current) => (current?.open === false ? null : current));

  // fetch / pull / 切り替えの実行中は、背景のタップや Esc でメニューを閉じない。閉じても操作は
  // 続くが、結果の表示先が無くなる。明示的な項目（PR リンクなど）はそのまま閉じられる。
  const dismissMenu = () => {
    if (
      gitAction !== null &&
      gitAction.phase === "busy" &&
      menu !== null &&
      menu.target.kind === "workspace" &&
      menu.target.id === gitAction.workspaceId
    ) {
      return;
    }
    closeMenu();
  };

  const runGitAction = async (workspaceId: string, action: GitActionName) => {
    if (gitActionInFlight.current) return;
    gitActionInFlight.current = true;
    setGitAction({ workspaceId, action, phase: "busy" });
    const outcome = await runWorkspaceGit(workspaceId, action);
    gitActionInFlight.current = false;
    if (outcome.ok) {
      setGitAction(null);
      closeMenu();
      return;
    }
    setGitAction({ workspaceId, action, phase: "failed", error: outcome.error });
  };

  // 確認を開く時点のスナップショットで、閉じたあとに選ぶペインを決めておく。SSE が
  // 閉じたペインを落とした後では、後継を引けない。
  const requestClose = (paneId: string) => {
    if (state === null) return;
    const action = paneCloseAction(state, paneId);
    if (action === null || action === "keep") return;
    closing.open({ paneId, action, next: successorTab(split, paneId) });
  };

  const openCloseConfirm = () => {
    if (menu === null || menu.target.kind !== "pane") return;
    const paneId = menu.target.id;
    closeMenu();
    requestClose(paneId);
  };

  // チェックアウトの削除は取り消せない。Herdr の TUI と同じく、確認は 1 回だけにする。
  const openRemoveWorktreeConfirm = () => {
    if (menu === null || menu.target.kind !== "workspace" || state === null) return;
    const workspace = state.workspaces.find((item) => item.id === menu.target.id);
    if (workspace === undefined) return;
    // 削除できない対象（Herdr の作った linked worktree でない）なら開かない。
    // そのときはメニューも開いたままにして、別の操作を選べるようにする。
    const opened = removing.open({
      workspaceId: workspace.id,
      label: workspace.label,
      checkoutPath: workspace.worktree?.checkoutPath ?? null,
    });
    if (opened) closeMenu();
  };

  // 最後の 1 つは残す。それ以外は、重複していなくても閉じられる。
  const openCloseSpaceConfirm = () => {
    if (menu === null || menu.target.kind !== "workspace" || state === null) return;
    const workspace = state.workspaces.find((item) => item.id === menu.target.id);
    if (workspace === undefined) return;
    const opened = closingSpace.open({
      workspaceId: workspace.id,
      label: workspace.label,
      path: workspace.path ?? null,
    });
    if (opened) closeMenu();
  };

  const menuItems = menuView({ state, menu, pullRequests, gitAction });

  const moveWorkspaceToTop = () => {
    const workspace = menuItems.workspace;
    if (workspace === null) return;
    moveToTopSeq.current += 1;
    setMoveToTop({ workspaceId: workspace.id, token: moveToTopSeq.current });
    closeMenu();
  };

  const handledMoveToTop = () => setMoveToTop(null);

  return {
    menu,
    gitAction,
    menuItems,
    openPaneMenu,
    openWorkspaceMenu,
    closeMenu,
    dropClosedMenu,
    dismissMenu,
    runGitAction,
    moveToTop,
    handledMoveToTop,
    moveWorkspaceToTop,
    openCloseConfirm,
    openRemoveWorktreeConfirm,
    openCloseSpaceConfirm,
  };
}

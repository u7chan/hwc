import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AppState, PaneState } from "../server/herdr/state";
import type { UsageAgent } from "../shared/usage-providers";
import { messageFileLabel } from "../shared/message-files";
import { attachmentStore } from "./attachment-store";
import { codeFontSize } from "./code-font-size";
import { fileTreeFontSize } from "./file-tree-display";
import { fileTreeStore } from "./file-tree-store";
import { paneScrollStore } from "./pane-scroll-store";
import { PaneList } from "./PaneList";
import { Settings } from "./settings/Settings";
import type { CreatingPane, RenamingPane } from "./app/types";
import { useMediaQuery } from "./app/use-media-query";
import { usePaneDrag } from "./app/use-pane-drag";
import { toTimes } from "./app/times";
import { ListPlaceholder, Placeholder } from "./app/Placeholders";
import { SidebarFoot } from "./app/SidebarFoot";
import { AppOverlays, type AppOverlaysProps } from "./app/AppOverlays";
import { CellTree, type CellActions, type CellContext } from "./app/cells";
import { tabRows } from "./app/tab-rows";
import { useAppMenus } from "./app/hooks/use-app-menus";
import { useAppStream } from "./app/hooks/use-app-stream";
import { useDelegation } from "./app/hooks/use-delegation";
import { usePaneInputs } from "./app/hooks/use-pane-inputs";
import { usePaneSelection } from "./app/hooks/use-pane-selection";
import { useLeaveAnimation } from "./app/hooks/use-leave-animation";
import { useSplitLayout } from "./app/hooks/use-split-layout";
import { useFavicon } from "./app/hooks/use-favicon";
import { useCodeFontSize } from "./app/hooks/use-code-font-size";
import { useFileTreeDisplay } from "./app/hooks/use-file-tree-display";
import { useFileTreeSide } from "./app/hooks/use-file-tree-side";
import { useLaunches } from "./app/hooks/use-launches";
import { useListScope } from "./app/hooks/use-list-scope";
import { useLiveUpdate } from "./app/hooks/use-live-update";
import { useLiveUpdateTick } from "./app/hooks/use-live-update-tick";
import { useOpenGroups } from "./app/hooks/use-open-groups";
import { useReloadOnNewBundle } from "./app/hooks/use-reload-on-new-bundle";
import { useRevision } from "./app/hooks/use-revision";
import { useUsageDirection } from "./app/hooks/use-usage-direction";
import { useUsageRefresh } from "./app/hooks/use-usage-refresh";
import { useUsageSave } from "./app/hooks/use-usage-save";
import { useServerClock } from "./app/hooks/use-server-clock";
import { useSidebarCollapsed } from "./app/hooks/use-sidebar-collapsed";
import { useSidebarWidth } from "./app/hooks/use-sidebar-width";
import { useSplitPreference } from "./app/hooks/use-split-preference";
import { useThemePreference } from "./app/hooks/use-theme-preference";
import { moveWorkspaceBlock, saveActiveOrder } from "./requests/workspaces";
import { visibleUsage } from "./usage";
import { liveUpdateMs } from "./live-update";
import { DelegationToast } from "./DelegationToast";
import { splitMotionDuration } from "./split-prefs";
import { ConnectionChip } from "./ConnectionChip";
import { ChevronRightIcon, HwcMark, SettingsIcon } from "./icons";
import { paneTabName, usePaneProcesses } from "./process";
import { useWorkspacePullRequests } from "./pull-request";
import { shortenPaneName, shortenSpaceName, tabLabel, tabLabelText } from "./labels";
import { findPane, findPaneRow, markedParentPaneIds } from "./select";
import { defaultPaneOf, expandForWorkspace, workspaceGroupIds } from "./selection";
import {
  PREVIEW_TAB,
  activePanes,
  leafOfPane,
  projectPreviewTab,
  readingOrder,
} from "./split-view";
import type { ListScope } from "./scope";
import {
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_STEP,
  WIDE_LAYOUT_QUERY,
  clampSidebarWidth,
} from "./layout";

const NO_PARENT_PANE_IDS: ReadonlySet<string> = new Set();

export function App() {
  // スナップショットの正は BFF。購読・分割・演出の 3 つの hook が同じ状態を読むので App が持つ。
  const [state, setState] = useState<AppState | null>(null);
  // 一覧の見出しに出す最新の PR。ペイン見出しのチップとは別に、表示中の一覧ぶんをまとめて持つ。
  const pullRequests = useWorkspacePullRequests(state);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dismissedConfirmations, setDismissedConfirmations] = useState<Record<string, string>>({});
  const wide = useMediaQuery(WIDE_LAYOUT_QUERY);
  const { openGroups, rememberOpen } = useOpenGroups();
  // 帯から「すべて」の場所へ移ったとき、一覧をその見出しまで送るための要求。
  // 同じ場所を何度も開けるよう、token で 1 回ずつ処理する。
  const [reveal, setReveal] = useState<{ workspaceId: string; token: number } | null>(null);
  const revealSeq = useRef(0);
  // 作ったばかりのペインを一覧で見せる要求。狭い画面は詳細を開いている間、一覧が
  // display:none でスクロールできないので、一覧が見えるまでペイン id だけ預かる。
  const [createdPane, setCreatedPane] = useState<string | null>(null);
  const [scrollTo, setScrollTo] = useState<{
    paneId: string;
    scope: ListScope;
    token: number;
  } | null>(null);
  const scrollToSeq = useRef(0);
  const { scope, changeScope } = useListScope(() => setReveal(null));
  const [creating, setCreating] = useState<CreatingPane | null>(null);
  const [renaming, setRenaming] = useState<RenamingPane | null>(null);
  // 拡大中の画像。ダイアログは App 直下。
  const [viewer, setViewer] = useState<{ url: string; name: string } | null>(null);
  const { now, skew, receive } = useServerClock();

  const splitLayout = useSplitLayout({ state, wide, openGroups });
  const { split, expanded, splitRef, preview, openPreview, showPreview, closePreview } =
    splitLayout;
  const leave = useLeaveAnimation({ state, splitRef, removeTab: splitLayout.removeTab });
  const { closing, removing, closingSpace, leavingTab } = leave;
  const { connection, streamEpoch, streamStates, resynced } = useAppStream({
    setState,
    receive,
    leave,
    splitRef,
  });
  const inputs = usePaneInputs();
  const { dragging, startPaneDrag, startListPaneDrag, consumeDraggedClick } = usePaneDrag({
    wide,
    split: splitRef,
    onDrop: splitLayout.dropPane,
  });
  const selection = usePaneSelection({
    state,
    expanded,
    showPane: splitLayout.showPane,
    clearCurrent: splitLayout.clearCurrent,
    rememberOpen,
    clearReveal: () => setReveal(null),
    closeSettings: () => setSettingsOpen(false),
    consumeDraggedClick,
  });
  const { moveTo, select, selectFromList, selectFromTab, openActivePane, back } = selection;
  const { pendingSelect, setPendingSelect } = selection;

  const revision = useRevision();
  useReloadOnNewBundle(connection === "live");
  const { saving: usageSaving, failed: usageSaveFailed, save: saveUsageProvider } = useUsageSave();
  const { refreshing: usageRefreshing, refresh: refreshUsage } = useUsageRefresh(
    connection === "live",
  );
  // 自分がオンにして保存できたときだけ取得を頼む。別の端末の変更や保存の失敗では頼まない。
  const changeUsageProvider = async (agent: UsageAgent, enabled: boolean) => {
    if ((await saveUsageProvider(agent, enabled)) && enabled) await refreshUsage("auto");
  };
  const { theme, scheme, changeTheme } = useThemePreference();
  const { prefs: splitPrefs, change: changeSplitPrefs } = useSplitPreference();
  const { side: treeSide, change: changeTreeSide } = useFileTreeSide();
  const {
    size: treeSize,
    width: treeWidth,
    icons: treeIcons,
    changeSize: changeTreeSize,
    changeWidth: changeTreeWidth,
    saveWidth: saveTreeWidth,
    changeIcons: changeTreeIcons,
  } = useFileTreeDisplay();
  const { size: codeSize, change: changeCodeSize } = useCodeFontSize();
  const { direction: usageDirection, change: changeUsageDirection } = useUsageDirection();
  const { interval: liveUpdate, change: changeLiveUpdate } = useLiveUpdate();
  useLiveUpdateTick(liveUpdateMs(liveUpdate));
  const delegation = useDelegation({
    state,
    wide,
    autoSplit: splitPrefs.autoSplit,
    toastEnabled: splitPrefs.toast,
    pendingSelect,
    splitRef,
    showSplit: splitLayout.showSplit,
    resynced,
  });
  const menus = useAppMenus({ state, split, pullRequests, leave });
  const {
    menu,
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
  } = menus;

  // 時刻は BFF が持つ。描画のたびに一度だけ Map へ引き直し、表示側の型は変えない。
  const workingSince = toTimes(state?.times.workingSince);
  const finishedAt = toTimes(state?.times.finishedAt);

  useFavicon(state);
  const parentPaneIds = state === null ? NO_PARENT_PANE_IDS : markedParentPaneIds(state);

  const selectedPaneId = split.current;
  const pane = state ? findPane(state, selectedPaneId) : null;
  // 表示する葉。広い画面は木の全部、狭い画面はフォーカス中の葉（無ければ最初）だけを
  // 1 セルとして投影する。他の葉は状態に残し、広い画面に戻ったときに復元する。
  const leaves = readingOrder(split.layout);
  const focused = leafOfPane(split.layout, split.current ?? "");
  const projectedBase = focused ?? leaves[0] ?? null;

  // プレビューが別の葉にある狭い画面では、対象ペインの葉へプレビューのタブを投影する。
  // 分割の木は変えないので、広い画面に戻れば元の位置に戻る。
  const projected =
    !wide && preview !== null && projectedBase !== null && splitLayout.previewDetached
      ? projectPreviewTab(projectedBase, preview.paneId, splitLayout.narrowPreviewShown)
      : projectedBase;
  const shownLeaves = wide ? leaves : projected === null ? [] : [projected];
  const splitCells = wide && leaves.length > 1;
  const compact = splitCells;
  // セルに描く木。広い画面は木の全部、狭い画面は 1 枚だけ。どちらも同じ部品へ渡す。
  // 分岐で部品を変えると、画面幅をまたいだ再描画でセルが作り直され、入力中の本文・
  // フォーカス・スクロール位置が消える。
  const cellRoot = wide ? split.layout : projected;
  const displayFocused = wide ? focused : projected;

  // ペインがスナップショットから消えたら、その添付と進行中のアップロードを捨てる。
  // ペインを切り替えただけでは捨てない（戻ってから送れるようにする）。
  useEffect(() => {
    if (state === null) return;
    attachmentStore.prune((paneId) => findPane(state, paneId) !== null);
    // ツリーも同じ。閉じたペインの開閉と取得済みノードを残さない。
    fileTreeStore.prune((paneId) => findPane(state, paneId) !== null);
    paneScrollStore.prune((paneId) => findPane(state, paneId)?.chat === true);
  }, [state]);
  // 確認の文言は状態を開いた時点で固定しない。ダイアログ中に変わればその値で読む。
  // スナップショットから消えたペインはもう無いので、確認は出さない。
  const closingPane =
    state === null || closing.state === null ? null : findPane(state, closing.state.target.paneId);
  const removingTarget = removing.state?.target ?? null;
  const removingWorkspace =
    state === null || removingTarget === null
      ? null
      : (state.workspaces.find((workspace) => workspace.id === removingTarget.workspaceId) ?? null);

  // 作ったペインを一覧で見せる。広い画面は一覧が常に出ているのでそのまま送り、狭い画面は
  // 詳細から戻って一覧が見えたときに送る。作成直後は移動待ちの間だけ一覧が見えるので、
  // その間に送っても詳細を開いた時点で scrollTop が 0 に戻る。移動が済むまで待つ。
  useLayoutEffect(() => {
    if (createdPane === null) return;
    if (state === null || findPane(state, createdPane) === null) return;
    if (!wide && (pane !== null || settingsOpen || pendingSelect !== null)) return;
    setCreatedPane(null);
    setScrollTo({ paneId: createdPane, scope, token: ++scrollToSeq.current });
  }, [createdPane, state, wide, pane, settingsOpen, pendingSelect, scope]);

  // 名前とエージェントはダイアログで決める。メニューは入口だけ。
  const openCreateDialog = (paneId: string) => {
    setCreating({ paneId, target: { kind: "tab" } });
    closeMenu();
  };

  // 名前の入力はダイアログで行う。メニューは入口だけ。
  const openRenameDialog = (pane: PaneState) => {
    setRenaming({ paneId: pane.id, label: pane.label ?? "" });
    closeMenu();
  };

  // シェルペインの入力欄から起動する。ペインは作らないので、名前も追加先も持たない。
  const openStartAgentDialog = (paneId: string) => {
    setCreating({ paneId, target: { kind: "start" } });
  };

  // 会話を持つペインの + メニューから開く。分割先はこのペインのタブで、引継ぎ元もこのペイン。
  const openHandoffDialog = (paneId: string) => {
    setCreating({ paneId, target: { kind: "handoff" } });
  };

  // ツリーで選んだフォルダを作業ディレクトリにしたスペースを作る。モデル一覧は
  // 起点のペインの cwd で読み、起動時の再検証は新しい root pane の cwd で BFF が行う。
  const openCreateSpaceDialog = (paneId: string, path: string) => {
    setCreating({ paneId, target: { kind: "space", path } });
  };

  // ワークツリーはリポジトリ本体のスペースからだけ作る。モデル一覧は起点スペースの先頭ペイン
  // から読み、起動時の再検証は新しい root pane の cwd で BFF が行う。
  const openCreateWorktreeDialog = () => {
    if (menu === null || menu.target.kind !== "workspace" || state === null) return;
    const workspace = state.workspaces.find((item) => item.id === menu.target.id);
    if (workspace === undefined || workspace.worktree === null) return;
    if (workspace.worktree.isLinkedWorktree) return;
    const paneId = workspace.tabs.flatMap((tab) => tab.panes)[0]?.id;
    if (paneId === undefined) return;
    closeMenu();
    setCreating({ paneId, target: { kind: "worktree", workspaceId: workspace.id } });
  };

  // 起動の記録と要求は hook が持つ。ここは、いま表示しているペインの起動の段階だけを読む。
  const { launches, beginLaunch, retryLaunch, useShell, handoffs, retryHandoff, dismissHandoff } =
    useLaunches({ state, now, skew });

  // タブの × はタブから外すだけ。ペインは閉じず、Herdr 側で動き続ける。
  const removeFromTabs = (paneId: string) => leave.beginTabLeave(paneId);

  const toggle = (groupId: string) => {
    setReveal(null);
    const next = new Set(expanded);
    if (next.has(groupId)) next.delete(groupId);
    else next.add(groupId);
    splitLayout.setExpanded(next);
    rememberOpen([groupId], next.has(groupId));
  };

  // シェルの前景プロセスは Herdr のイベントに載らない。各セルが表示しているペインと
  // current のシェルだけを読む。葉の全タブを読むと、3 秒ごとの要求が増える。
  const polledIds =
    state === null
      ? []
      : [
          ...new Set([...activePanes(split), ...(selectedPaneId === null ? [] : [selectedPaneId])]),
        ].filter((id) => findPane(state, id)?.agent === null);
  const processes = usePaneProcesses(polledIds);

  const { sidebarWidth, setSidebarWidth, saveSidebarWidth, drag } = useSidebarWidth();
  const { sidebarCollapsed, toggleSidebar } = useSidebarCollapsed();
  // 押したボタンは、閉じる側では inert な一覧の中に残り、開く側では DOM から外れて、焦点が
  // body に落ちる。ボタンで開閉したあとだけ、いま見えている側のボタンへ焦点を移す。
  const refocusToggle = useRef(false);
  const toggleSidebarFromButton = () => {
    refocusToggle.current = true;
    toggleSidebar();
  };
  useEffect(() => {
    if (!refocusToggle.current) return;
    refocusToggle.current = false;
    document
      .getElementById(sidebarCollapsed ? "hwc-sidebar-open" : "hwc-sidebar-close")
      ?.focus({ preventScroll: true });
  }, [sidebarCollapsed]);

  // アクティブの帯から「すべて」のその場所へ移る。スコープと一覧のスクロールは PaneList が
  // 持ち、ここでは代表ペインと開閉だけを決める。狭い画面は一覧と詳細を同時に出せず、
  // 目的はワークツリーメニューなので、代表ペインは選ばず一覧のまま移る。
  const revealWorkspace = (workspaceId: string) => {
    if (state === null) return;
    const workspace = state.workspaces.find((item) => item.id === workspaceId);
    if (workspace === undefined) return;
    const nextExpanded = expandForWorkspace(state, workspaceId, expanded);
    if (nextExpanded === null) return;
    const target = defaultPaneOf(workspace);
    moveTo(wide && target !== null ? target.pane.id : null, false, nextExpanded);
    rememberOpen(workspaceGroupIds(state, workspace), true);
    setReveal({ workspaceId, token: ++revealSeq.current });
  };

  const connChip = <ConnectionChip status={connection} />;
  const toast = delegation.toast;
  // 状態を受け取るまでは設定が分からない。分からない間は何も出さない。
  const usageProviders = state?.usageProviders ?? null;
  const mcp = state?.mcp ?? null;
  const usage = visibleUsage(state?.usage ?? [], usageProviders);

  // 足元は入口だけ。出口は設定の左上にあり、開いている間はその面の色で示す。
  const actions = (
    <button
      type="button"
      class="hwc-icon-button hwc-foot-button"
      aria-label="設定"
      aria-pressed={settingsOpen}
      data-current={settingsOpen ? "true" : undefined}
      onClick={() => setSettingsOpen((open) => !open)}
    >
      <SettingsIcon />
    </button>
  );

  // 接続の異常は一覧の足元（Usage の代わり）に出す。チャットは狭い画面で足元が隠れるので、
  // タブバーの右端にも出す。正常な間は何も出さず、タブの幅を空けておく。
  const detailStatus = wide || connection === "live" ? null : connChip;

  // 掴んでいるタブの見出し。タブバーと同じ名前と、掴んだペインの葉の
  // スペース前置きを使い、掴んだものがそのまま付いてくるようにする。
  const draggedRow =
    state === null || dragging === null ? null : findPaneRow(state, dragging.paneId);
  const draggedLeaf =
    draggedRow === null || state === null ? null : leafOfPane(split.layout, draggedRow.pane.id);
  const draggedMultiSpace =
    draggedLeaf === null || state === null ? false : tabRows(state, draggedLeaf.tabs).multiSpace;
  const draggingPreview = dragging?.paneId === PREVIEW_TAB;
  const draggingLabel = draggingPreview
    ? preview === null
      ? ""
      : messageFileLabel(preview.file.name)
    : draggedRow === null
      ? ""
      : tabLabelText(
          tabLabel(
            shortenSpaceName(draggedRow.workspace),
            shortenPaneName(
              paneTabName(draggedRow.pane, processes.get(draggedRow.pane.id) ?? null),
              draggedRow.workspace,
            ),
            draggedMultiSpace,
          ),
        );

  const leavingPaneId = leavingTab?.paneId ?? null;

  const cellContext: CellContext = {
    state,
    compact,
    wide,
    focused: displayFocused,
    parentPaneIds,
    menu,
    menuPaneId: menuItems.paneId,
    processes,
    leavingPaneId,
    entering: delegation.entering,
    dragging,
    detailStatus,
    suppressFocusActivation: leave.suppressFocusActivation,
    clearFocusSuppression: leave.clearFocusSuppression,
    scheme,
    treeAppearance: {
      side: treeSide,
      width: treeWidth,
      icons: treeIcons,
      onWidthChange: changeTreeWidth,
      onWidthCommit: saveTreeWidth,
    },
    launches,
    handoffs,
    now,
    workingSince,
    inputsInFlight: inputs.inputsInFlight,
    dismissedConfirmations,
    confirmationAttempts: inputs.confirmationAttempts,
    preview,
  };
  const cellActions: CellActions = {
    select,
    selectFromTab,
    removeFromTabs,
    finishTabLeave: leave.finishTabLeave,
    // タブのドラッグ後に出る click で、プレビューを選び直さない。
    showPreview: () => {
      if (consumeDraggedClick()) return;
      showPreview();
    },
    closePreview,
    back,
    startPaneDrag,
    openPaneMenu,
    openWorkspaceMenu,
    send: inputs.send,
    stop: inputs.stop,
    startAgent: openStartAgentDialog,
    handoff: openHandoffDialog,
    retryHandoff,
    dismissHandoff,
    createSpace: openCreateSpaceDialog,
    retryLaunch,
    useShell,
    openImage: (url, name) => setViewer({ url, name }),
    openPreview,
    confirmFolderTrust: (paneId, id) => void inputs.confirmFolderTrust(paneId, id),
    confirmPermission: (paneId, id, decision) =>
      void inputs.confirmPermission(paneId, id, decision),
    dismissConfirmation: (paneId, id) =>
      setDismissedConfirmations((current) => ({ ...current, [paneId]: id })),
    outputRef: inputs.outputRef,
  };

  const overlays: AppOverlaysProps = {
    wide,
    dragging,
    draggingLabel,
    // メニューは中身と、その項目が呼ぶ操作を 1 つのまとまりで渡す。
    menu: {
      ...menuItems,
      operation: menu,
      dismiss: dismissMenu,
      close: closeMenu,
      exited: dropClosedMenu,
      openCreate: openCreateDialog,
      openRename: openRenameDialog,
      clearOutput: inputs.clearOutput,
      openCloseConfirm,
      openCreateWorktree: openCreateWorktreeDialog,
      openRemoveWorktree: openRemoveWorktreeConfirm,
      openCloseSpace: openCloseSpaceConfirm,
      moveToTop: moveWorkspaceToTop,
      runGitAction,
    },
    closing: { flow: closing, pane: closingPane },
    removing: { flow: removing, workspace: removingWorkspace },
    closingSpace: { flow: closingSpace },
    creating,
    mcpEnabled: mcp === null ? null : mcp.hwc,
    setCreating,
    renaming,
    setRenaming,
    // hwc から作ったペインは、自動分割の対象にしない。
    setPendingSelect: (paneId) => {
      if (paneId !== null) {
        delegation.noteCreated(paneId);
        setCreatedPane(paneId);
      }
      setPendingSelect(paneId);
    },
    beginLaunch,
    viewer,
    setViewer,
  };

  // 広い画面は詳細側の Placeholder が同じ案内を出すので、状態が届くまで一覧は出さない。
  // 狭い画面は一覧しか見えないので、そちらに案内を出す。
  const listHidden = wide && state === null;

  return (
    <div
      class="hwc-app"
      data-view={settingsOpen ? "settings" : pane ? "detail" : "list"}
      data-sidebar={sidebarCollapsed ? "collapsed" : "open"}
      style={{
        "--hwc-sidebar-width": `${sidebarWidth}px`,
        "--hwc-split-duration": `${splitMotionDuration(splitPrefs.motion)}ms`,
        "--hwc-tree-width": `${treeWidth}px`,
        "--hwc-tree-font-size": fileTreeFontSize(treeSize),
        "--hwc-code-font-size": codeFontSize(codeSize),
      }}
    >
      <div class="hwc-body">
        {listHidden ? null : (
          <aside
            class="hwc-list"
            id="hwc-sidebar"
            aria-label="ペイン一覧"
            inert={wide && sidebarCollapsed}
          >
            {state === null ? (
              <ListPlaceholder connection={connection} />
            ) : (
              <PaneList
                state={state}
                selectedPaneId={selectedPaneId}
                parentPaneIds={parentPaneIds}
                scope={scope}
                onScope={changeScope}
                expanded={expanded}
                onSelect={selectFromList}
                onOpen={openActivePane}
                onDragStart={startListPaneDrag}
                onRevealWorkspace={revealWorkspace}
                reveal={reveal}
                scrollTo={scrollTo}
                onToggle={toggle}
                openPaneMenuId={
                  menu?.open === true && menu.listScope !== null ? menuItems.paneId : null
                }
                openWorkspaceMenuId={menu?.open === true ? (menuItems.workspace?.id ?? null) : null}
                onPaneMenu={(paneId, trigger) => openPaneMenu(paneId, trigger, scope)}
                onWorkspaceMenu={(workspaceId, trigger) =>
                  openWorkspaceMenu(workspaceId, trigger, scope)
                }
                moveToTop={moveToTop}
                onMoveToTopHandled={handledMoveToTop}
                onMoveWorkspaces={(workspaceIds, beforeWorkspaceId) =>
                  moveWorkspaceBlock(workspaceIds, beforeWorkspaceId)
                }
                onReorderActive={(workspaceIds) => saveActiveOrder(workspaceIds)}
                stream={{
                  epoch: streamEpoch,
                  current: streamStates.current.get(state) === streamEpoch,
                  version: state.version,
                }}
                removal={
                  removing.state === null
                    ? null
                    : {
                        workspaceId: removing.state.target.workspaceId,
                        phase: removing.state.phase,
                      }
                }
                onRemovalFinished={leave.finishRemoval}
                workingSince={workingSince}
                finishedAt={finishedAt}
                pullRequests={pullRequests}
                now={now}
                onCollapse={wide && !settingsOpen ? toggleSidebarFromButton : null}
              />
            )}
            <SidebarFoot
              usage={usage}
              usageDirection={usageDirection}
              now={now}
              refreshing={usageRefreshing}
              onRefreshUsage={() => void refreshUsage("manual")}
              wide={wide}
              connection={connection}
              actions={actions}
            />
          </aside>
        )}

        {listHidden ? null : (
          <div
            class="hwc-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="一覧の幅"
            aria-valuenow={sidebarWidth}
            aria-valuemin={SIDEBAR_MIN_WIDTH}
            aria-valuemax={SIDEBAR_MAX_WIDTH}
            tabIndex={0}
            onPointerDown={(event) => {
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = { startX: event.clientX, startWidth: sidebarWidth };
            }}
            onPointerMove={(event) => {
              if (!drag.current) return;
              setSidebarWidth(
                clampSidebarWidth(
                  drag.current.startWidth + event.clientX - drag.current.startX,
                  window.innerWidth,
                ),
              );
            }}
            onPointerUp={(event) => {
              if (!drag.current) return;
              drag.current = null;
              event.currentTarget.releasePointerCapture(event.pointerId);
              saveSidebarWidth(sidebarWidth);
            }}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              saveSidebarWidth(
                sidebarWidth + (event.key === "ArrowLeft" ? -SIDEBAR_STEP : SIDEBAR_STEP),
              );
            }}
          />
        )}

        {/* 畳んだ一覧を開くボタン。畳むと足元ごと画面外へ出るので、閉じるボタンとは別に詳細の左上へ出す。
            タブバーの中には置かない。空状態・読み込み中はタブバーが無く、畳んだまま開けなくなる。
            設定は左上が戻るボタンなので出さない。戻れば開くボタンがある。 */}
        {!listHidden && wide && sidebarCollapsed && !settingsOpen ? (
          <div class="hwc-sidebar-edge">
            <button
              type="button"
              id="hwc-sidebar-open"
              class="hwc-sidebar-toggle"
              aria-label="一覧を開く"
              aria-controls="hwc-sidebar"
              aria-expanded={!sidebarCollapsed}
              onClick={toggleSidebarFromButton}
            >
              <ChevronRightIcon size={20} />
            </button>
          </div>
        ) : null}

        <main class="hwc-detail">
          {settingsOpen ? (
            <Settings
              key="settings"
              theme={theme}
              onThemeChange={changeTheme}
              splitPrefs={splitPrefs}
              onSplitPrefsChange={changeSplitPrefs}
              liveUpdate={liveUpdate}
              onLiveUpdateChange={changeLiveUpdate}
              treeSide={treeSide}
              onTreeSideChange={changeTreeSide}
              treeSize={treeSize}
              onTreeSizeChange={changeTreeSize}
              treeIcons={treeIcons}
              onTreeIconsChange={changeTreeIcons}
              codeSize={codeSize}
              onCodeSizeChange={changeCodeSize}
              usageProviders={usageProviders}
              mcp={mcp}
              usage={usage}
              usageDirection={usageDirection}
              onUsageDirectionChange={changeUsageDirection}
              usageSaving={usageSaving}
              usageSaveFailed={usageSaveFailed}
              onUsageProviderChange={changeUsageProvider}
              revision={revision}
              connection={connection}
              wide={wide}
              onClose={() => setSettingsOpen(false)}
            />
          ) : state === null ? (
            <Placeholder connection={connection} />
          ) : split.layout !== null && shownLeaves.length > 0 ? (
            <div class="hwc-detail-inner">
              <div class="hwc-detail-grid" data-single={shownLeaves.length === 1}>
                {cellRoot === null ? null : (
                  <CellTree
                    node={cellRoot}
                    parentDir={null}
                    context={cellContext}
                    actions={cellActions}
                  />
                )}
              </div>
            </div>
          ) : (
            <div class="hwc-empty hwc-empty--detail">
              <div class="hwc-empty-mark hwc-empty-mark--app">
                <HwcMark size={40} />
              </div>
              <h2 class="hwc-empty-title">ペインを選んでください</h2>
              <p class="hwc-empty-text">一覧からペインを選ぶと、出力と入力欄が出ます。</p>
            </div>
          )}
        </main>
      </div>

      <AppOverlays {...overlays} />

      {/* 知らせは詳細の右上に出す。狭い画面は 1 枚しか見えないので出さない。 */}
      {wide && toast !== null ? (
        <DelegationToast
          notice={toast}
          onOpen={() => {
            const paneId = toast.pane.id;
            delegation.setToast(null);
            if (state !== null && findPane(state, paneId) !== null) moveTo(paneId);
          }}
          onDismiss={() => delegation.setToast(null)}
        />
      ) : null}
    </div>
  );
}

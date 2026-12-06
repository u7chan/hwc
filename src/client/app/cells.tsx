import type { ComponentChildren, RefObject } from "preact";
import type { ChatFile } from "../../server/chat/contract";
import type { AppState, PaneState } from "../../server/herdr/state";
import { messageFileLabel } from "../../shared/message-files";
import type { HandoffResult } from "../../shared/handoff";
import type { PaneProcess } from "../../shared/panes";
import { canRetryHandoff, handoffNotice } from "../handoff";
import { PaneDetail } from "../PaneDetail";
import { Preview } from "../Preview";
import { TabBar, type TabItem } from "../TabBar";
import type { PaneOutputHandle } from "../commands";
import type { PermissionDecision } from "../../shared/confirmation";
import type { ConfirmationAttempt } from "../confirmation";
import type { FileTreeAppearance } from "../file-tree-display";
import { findPane, paneNameById } from "../select";
import { findPaneContext, type PaneContext } from "../select-tabs";
import {
  PREVIEW_TAB,
  isPreviewTab,
  type DropZone,
  type SplitLeaf,
  type SplitNode,
  type TabSide,
} from "../split-view";
import { launchPhase, type PaneLaunch, type PaneLaunchView } from "../starting";
import { workingMs } from "../time";
import { tabRows, type TabRows } from "./tab-rows";
import type { DropTarget, OperationMenu, PreviewTarget } from "./types";

// セルの描画に要る、App が持っている状態。セルごとに変わらないものを 1 つにまとめ、
// App はこれを渡すだけにする。
export type CellContext = {
  // 一覧を出している間はまだ状態が無い。セルは状態が届いてから描く。
  state: AppState | null;
  compact: boolean;
  wide: boolean;
  focused: SplitLeaf | null;
  parentPaneIds: ReadonlySet<string>;
  menu: OperationMenu | null;
  menuPaneId: string | null;
  processes: ReadonlyMap<string, PaneProcess>;
  leavingPaneId: string | null;
  entering: string | null;
  dragging: { paneId: string; target: DropTarget | null } | null;
  detailStatus: ComponentChildren;
  // タブを外した直後の、ブラウザによる自動フォーカス移動を無視する目印。
  suppressFocusActivation: RefObject<boolean>;
  clearFocusSuppression: () => void;
  scheme: "light" | "dark";
  treeAppearance: FileTreeAppearance;
  launches: ReadonlyMap<string, PaneLaunch>;
  handoffs: ReadonlyMap<string, HandoffResult>;
  now: number;
  workingSince: ReadonlyMap<string, number>;
  inputsInFlight: ReadonlySet<string>;
  dismissedConfirmations: Record<string, string>;
  confirmationAttempts: ReadonlyMap<string, ConfirmationAttempt>;
  // 一時タブのプレビュー。どの葉に出すかは葉の tabs の PREVIEW_TAB が持つ。
  preview: PreviewTarget | null;
};

// セルの中の操作。対象のペインは呼ぶ側が決める。
export type CellActions = {
  select: (paneId: string) => void;
  selectFromTab: (paneId: string) => void;
  removeFromTabs: (paneId: string) => void;
  finishTabLeave: (paneId: string) => void;
  showPreview: () => void;
  closePreview: () => void;
  back: (() => void) | null;
  startPaneDrag: (event: PointerEvent, paneId: string) => void;
  openPaneMenu: (paneId: string, trigger: HTMLElement) => void;
  openWorkspaceMenu: (workspaceId: string, trigger: HTMLElement) => void;
  send: (paneId: string, text: string, attachments: string[]) => Promise<boolean>;
  stop: (paneId: string) => Promise<boolean>;
  startAgent: (paneId: string) => void;
  handoff: (paneId: string) => void;
  retryHandoff: (paneId: string) => void;
  dismissHandoff: (paneId: string) => void;
  createSpace: (paneId: string, path: string) => void;
  retryLaunch: (paneId: string) => void;
  useShell: (paneId: string) => void;
  openImage: (url: string, name: string) => void;
  openPreview: (paneId: string, file: ChatFile) => void;
  confirmFolderTrust: (paneId: string, id: string) => void;
  confirmPermission: (paneId: string, id: string, decision: PermissionDecision) => void;
  dismissConfirmation: (paneId: string, id: string) => void;
  outputRef: (paneId: string, handle: PaneOutputHandle | null) => void;
};

type CellProps = {
  leaf: SplitLeaf;
  parentDir: "row" | "col" | null;
  context: CellContext;
  actions: CellActions;
};

type CellTreeProps = {
  node: SplitNode;
  parentDir: "row" | "col" | null;
  context: CellContext;
  actions: CellActions;
};

const launchViewOf = (
  launch: PaneLaunch | null,
  item: PaneState,
  now: number,
): PaneLaunchView | null => {
  const phase = launchPhase(launch, item, now);
  if (launch === null || phase === null) return null;
  return {
    phase,
    agent: launch.agent,
    model: launch.model,
    effort: launch.effort,
    error: launch.request === "failed" ? launch.error : null,
  };
};

function PaneBody(props: {
  pane: PaneState;
  where: PaneContext;
  compact: boolean;
  current: boolean;
  context: CellContext;
  actions: CellActions;
}) {
  const { pane: item, where, compact, current, context, actions } = props;
  const { menu, menuPaneId, processes, launches, handoffs, now, workingSince } = context;
  const handoff = handoffs.get(item.id);
  return (
    <PaneDetail
      key={item.id}
      pane={item}
      context={where}
      compact={compact}
      scheme={context.scheme}
      treeAppearance={context.treeAppearance}
      current={current}
      // 親ペインの印はセル見出しに出す。
      parentPaneIds={context.parentPaneIds}
      paneNameOf={(paneId) => (context.state === null ? null : paneNameById(context.state, paneId))}
      // セル見出しはブランチと作成元スペースだけを出す。名前はタブ列が言う。
      branch={where.branch}
      sync={where.sync}
      spaceMenu={{
        open:
          menu?.open === true &&
          menu.target.kind === "workspace" &&
          menu.target.id === where.workspaceId,
        onOpen: (trigger) => actions.openWorkspaceMenu(where.workspaceId, trigger),
      }}
      paneMenu={{
        open: menu?.open === true && menu.listScope === null && menuPaneId === item.id,
        onOpen: (trigger) => actions.openPaneMenu(item.id, trigger),
      }}
      waitingMs={item.agentStatus === "working" ? workingMs(workingSince, item.id, now) : null}
      now={now}
      running={processes.get(item.id)?.running === true}
      sending={context.inputsInFlight.has(item.id)}
      launch={launchViewOf(launches.get(item.id) ?? null, item, now)}
      dismissedConfirmation={context.dismissedConfirmations[item.id] ?? null}
      confirmationAttempts={context.confirmationAttempts}
      onConfirmFolderTrust={(id) => actions.confirmFolderTrust(item.id, id)}
      onConfirmPermission={(id, decision) => actions.confirmPermission(item.id, id, decision)}
      onDismissConfirmation={(id) => actions.dismissConfirmation(item.id, id)}
      outputRef={(handle) => actions.outputRef(item.id, handle)}
      onSubmit={(text, attachments) => actions.send(item.id, text, attachments)}
      onStop={() => actions.stop(item.id)}
      onStartAgent={() => actions.startAgent(item.id)}
      onHandoff={() => actions.handoff(item.id)}
      handoffNotice={handoff === undefined ? null : handoffNotice(handoff)}
      canRetryHandoff={handoff !== undefined && canRetryHandoff(handoff)}
      onRetryHandoff={() => actions.retryHandoff(item.id)}
      onDismissHandoffNotice={() => actions.dismissHandoff(item.id)}
      onCreateSpace={(path) => actions.createSpace(item.id, path)}
      onRetryLaunch={() => actions.retryLaunch(item.id)}
      onUseShell={() => actions.useShell(item.id)}
      onOpenImage={(url, name) => actions.openImage(url, name)}
      onOpenPreview={(file) => actions.openPreview(item.id, file)}
    />
  );
}

// フォーカスやドラッグの起点になる操作要素。セルの見出しのどこを掴んだかは、
// この要素の上かどうかで決める。DOM 構造に依存するので、文字列は 1 つに保つ。
const OPERABLE_ELEMENTS =
  "button, input, textarea, select, a[href], [contenteditable]:not([contenteditable='false'])";

// ドラッグ中のプレビューの文言。中央はセルの末尾への移動、端は分割。
const dropLabel = (zone: DropZone): string => {
  if (zone !== "center") {
    return { top: "上に追加", bottom: "下に追加", left: "左に追加", right: "右に追加" }[zone];
  }
  return "ここへ移動";
};

type CellTabsProps = {
  leaf: SplitLeaf;
  tabs: TabRows;
  focused: boolean;
  status: ComponentChildren;
  tabDrop: { pane: string; side: TabSide } | null;
  context: CellContext;
  actions: CellActions;
};

// タブ列の props の組み立て。葉の tabs の並びのまま、ペイン行とプレビューを混ぜる。
function CellTabs(props: CellTabsProps) {
  const { leaf, tabs, focused, status, tabDrop, context, actions } = props;
  const target = context.preview;
  const rows = new Map(tabs.rows.map((row) => [row.pane.id, row]));
  const items: TabItem[] = leaf.tabs.flatMap((id): TabItem[] => {
    if (isPreviewTab(id)) {
      return target === null
        ? []
        : [{ kind: "preview" as const, name: messageFileLabel(target.file.name) }];
    }
    const row = rows.get(id);
    return row === undefined ? [] : [{ kind: "pane" as const, row }];
  });
  return (
    <TabBar
      leafId={leaf.id}
      tabs={items}
      currentPaneId={leaf.active}
      focused={focused}
      multiSpace={tabs.multiSpace}
      parentPaneIds={context.parentPaneIds}
      processes={context.processes}
      status={status}
      leavingPaneId={context.leavingPaneId}
      onSelectPane={actions.selectFromTab}
      onRemoveTab={actions.removeFromTabs}
      onLeaveFinished={actions.finishTabLeave}
      onSelectPreview={actions.showPreview}
      onClosePreview={actions.closePreview}
      onBack={context.wide ? null : actions.back}
      onDragStart={actions.startPaneDrag}
      tabDrop={tabDrop}
    />
  );
}

// セルは木の葉。タブ列を上端に置き、active のペイン（プレビューならファイル）を
// 本文に出す。親の分割軸を data 属性に置き、ドラッグ中の向き判定に使う。
function Cell(props: CellProps) {
  const { leaf, parentDir, context, actions } = props;
  const { state, focused, compact, dragging, entering, preview } = context;
  if (state === null) return null;
  const previewing = leaf.active === PREVIEW_TAB;
  const item = previewing ? null : findPane(state, leaf.active);
  if (!previewing && item === null) return null;
  const where = item === null ? null : findPaneContext(state, item.id);
  if (!previewing && where === null) return null;
  // 落とし先はセルそのもの。選んでいるタブを印にすると、プレビューだけのセルも
  // 同じ落とし先の決め方で扱える。
  const dropId = leaf.active;
  const tabs = tabRows(state, leaf.tabs);
  const isCurrent = focused !== null && leaf === focused;
  // クリックしたセルを current にする。Herdr のフォーカスに追従させると、
  // HWC から動かせないセルが current のままになる。プレビューだけの面は
  // ペインを持たないので、クリックで active を戻さない。
  const activate = () => {
    if (item === null) return;
    if (!isCurrent) actions.select(item.id);
  };
  // 見出しの focus() などプログラム的なフォーカスで current を動かさない。
  // 操作できる要素へフォーカスが入ったときだけ、そのセルを選ぶ。
  const activateFromFocus = (event: FocusEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (context.suppressFocusActivation.current) {
      context.clearFocusSuppression();
      return;
    }
    if (target.closest(OPERABLE_ELEMENTS) === null) return;
    activate();
  };
  // ドラッグはセルの見出しからだけ始める。出力と入力の選択・操作を奪わない。
  const dragFromHead = (event: PointerEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest(".hwc-pane-head") === null) return;
    if (target.closest(OPERABLE_ELEMENTS) !== null) return;
    actions.startPaneDrag(event, item?.id ?? dropId);
  };
  const target =
    dragging?.target?.kind === "cell" && dragging.target.pane === dropId ? dragging.target : null;
  const tabDrop =
    dragging?.target?.kind === "tab" && leaf.tabs.includes(dragging.target.pane)
      ? { pane: dragging.target.pane, side: dragging.target.side }
      : null;
  return (
    <section
      class="hwc-split-cell"
      data-compact={compact}
      data-drop-pane={dropId}
      data-drop-parent={parentDir ?? undefined}
      data-flip-cell={leaf.id}
      data-split-enter={dropId === entering ? "true" : undefined}
      key={leaf.id}
      onPointerDown={(event) => {
        activate();
        dragFromHead(event);
      }}
      onFocusIn={activateFromFocus}
    >
      <CellTabs
        leaf={leaf}
        tabs={tabs}
        focused={isCurrent}
        status={context.wide ? null : context.detailStatus}
        tabDrop={tabDrop}
        context={context}
        actions={actions}
      />
      <div
        class="hwc-cell-body"
        data-leaving={
          context.leavingPaneId !== null && context.leavingPaneId === leaf.active
            ? "true"
            : undefined
        }
      >
        {previewing ? (
          preview === null ? null : (
            <Preview
              key={`${preview.paneId}:${preview.file.name}@${preview.file.version}`}
              paneId={preview.paneId}
              file={preview.file}
              onClose={actions.closePreview}
            />
          )
        ) : item !== null && where !== null ? (
          <PaneBody
            pane={item}
            where={where}
            compact={compact}
            current={isCurrent}
            context={context}
            actions={actions}
          />
        ) : null}
      </div>
      {target === null ? null : (
        <div class="hwc-drop" data-zone={target.zone} aria-hidden="true">
          <span>{dropLabel(target.zone)}</span>
        </div>
      )}
    </section>
  );
}

// 分割は再帰。子の親方向をそのまま渡し、端の向きを決める。広い画面は木の根を、
// 狭い画面は 1 枚の葉を渡す。呼ぶ側が同じ部品のままなので、画面幅をまたいでも
// 同じ位置のセルは作り直されない。
export function CellTree(props: CellTreeProps): ComponentChildren {
  const { node, parentDir, context, actions } = props;
  return node.kind === "leaf" ? (
    // セルの key は葉の識別子。木が組み直されても、同じ葉のままなら中身を作り直さない。
    <Cell key={node.id} leaf={node} parentDir={parentDir} context={context} actions={actions} />
  ) : (
    <div class="hwc-split" data-dir={node.dir}>
      {node.children.map((child) => (
        <CellTree node={child} parentDir={node.dir} context={context} actions={actions} />
      ))}
    </div>
  );
}

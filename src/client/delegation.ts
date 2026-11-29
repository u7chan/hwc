import type { AppState, PaneState, TabState, WorkspaceState } from "../server/herdr/state";
import { findPaneRow } from "./select";
import {
  focusedLeaf,
  insertDelegatedPane,
  leafOfPane,
  readingOrder,
  type SplitView,
} from "./split-view";

// 委譲そのものは Herdr のイベントに無い。代わりに、直前のスナップショットに無かった
// エージェントのペインを「委譲で現れたペイン」として扱う。
// シェルは数えない。委譲のプロンプトはエージェントが起動してから届く。

export function allPaneIds(state: AppState): Set<string> {
  const ids = new Set<string>();
  for (const workspace of state.workspaces) {
    for (const tab of workspace.tabs) {
      for (const pane of tab.panes) ids.add(pane.id);
    }
  }
  return ids;
}

export function allAgentPaneIds(state: AppState): Set<string> {
  const ids = new Set<string>();
  for (const workspace of state.workspaces) {
    for (const tab of workspace.tabs) {
      for (const pane of tab.panes) {
        if (pane.agent !== null) ids.add(pane.id);
      }
    }
  }
  return ids;
}

export function tabOfPane(state: AppState, paneId: string): TabState | null {
  for (const workspace of state.workspaces) {
    for (const tab of workspace.tabs) {
      if (tab.panes.some((pane) => pane.id === paneId)) return tab;
    }
  }
  return null;
}

export function newAgentPanes(state: AppState, seen: ReadonlySet<string>): PaneState[] {
  const panes: PaneState[] = [];
  for (const workspace of state.workspaces) {
    for (const tab of workspace.tabs) {
      for (const pane of tab.panes) {
        if (pane.agent !== null && !seen.has(pane.id)) panes.push(pane);
      }
    }
  }
  return panes;
}

// 自動で並べなかった新しいペイン。グループ外で起動したことを知らせるのに使う。
export type DelegationOutside = { workspace: WorkspaceState; pane: PaneState };

export type DelegationResult = {
  split: SplitView;
  entering: string | null;
  outside: readonly DelegationOutside[];
};

// 新しいペインを、同じグループ（Herdr のワークスペース）を表示しているセルへ差し込む。
// Herdr タブが同じだけでは足りない。別グループのタブが同じセルに残っていると、いま
// 見ているペインの隣に無関係なペインが出てしまう。差し込み先が無いものは画面を動かさず、
// outside として返して呼び出し側に知らせを任せる。
//
// 差し込み先は、そのタブを含むセルのうちフォーカス中のもの（無ければ最初のセル）に
// する。entering は分割で入った最後のペイン。動きの対象を 1 枚に絞る。
export function applyDelegation(
  state: AppState,
  split: SplitView,
  panes: readonly PaneState[],
): DelegationResult | null {
  let next = split;
  let entering: string | null = null;
  const outside: DelegationOutside[] = [];
  for (const pane of panes) {
    const row = findPaneRow(state, pane.id);
    if (row === null) continue;
    // すでにタブとして開いているなら、画面はもう見えている。動かさず知らせもしない。
    if (leafOfPane(next.layout, pane.id) !== null) continue;
    const tabPanes = new Set(row.tab.panes.map((item) => item.id));
    const hosts = readingOrder(next.layout).filter((leaf) =>
      leaf.tabs.some((paneId) => tabPanes.has(paneId)),
    );
    const sameGroup = hosts.filter((leaf) => {
      const active = findPaneRow(state, leaf.active);
      return active !== null && active.workspace.id === row.workspace.id;
    });
    const first = sameGroup[0];
    if (first === undefined) {
      outside.push({ workspace: row.workspace, pane });
      continue;
    }
    const preferred = focusedLeaf(next);
    const target = preferred !== null && sameGroup.includes(preferred) ? preferred : first;
    const leaves = readingOrder(next.layout).length;
    const updated = insertDelegatedPane(next, pane.id, target.active);
    if (updated === next) continue;
    if (readingOrder(updated.layout).length > leaves && leafOfPane(updated.layout, pane.id)) {
      entering = pane.id;
    }
    next = updated;
  }
  return next === split && outside.length === 0 ? null : { split: next, entering, outside };
}

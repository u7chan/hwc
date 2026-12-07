import type {
  AgentStatus,
  AppState,
  PaneState,
  TabState,
  WorkspaceState,
} from "../server/herdr/state";
import { parentPaneOf } from "../shared/parent-pane";
import type { Place } from "../shared/place";
import { placeOf } from "../shared/place";
import { paneDisplayName } from "./labels";

export type PaneRow = {
  workspace: WorkspaceState;
  tab: TabState;
  pane: PaneState;
};

export function findPaneRow(state: AppState, paneId: string | null): PaneRow | null {
  if (paneId === null) return null;
  for (const workspace of state.workspaces) {
    for (const tab of workspace.tabs) {
      for (const pane of tab.panes) {
        if (pane.id === paneId) return { workspace, tab, pane };
      }
    }
  }
  return null;
}

export function findPane(state: AppState, paneId: string | null): PaneState | null {
  return findPaneRow(state, paneId)?.pane ?? null;
}

export function countPanes(state: AppState): number {
  return state.workspaces.reduce(
    (total, workspace) =>
      total + workspace.tabs.reduce((tabTotal, tab) => tabTotal + tab.panes.length, 0),
    0,
  );
}

export type WorkspaceGroup = {
  key: string;
  // git 管理外のワークスペースは単独で 1 グループ。repoName があれば同じリポジトリの束。
  repoName: string | null;
  // 同じ場所を指す Herdr ネイティブのスペースを束ねているときだけ入る。
  place: Place | null;
  host: AppState["workspaces"][number] | null;
  linked: AppState["workspaces"];
};

// 同じリポジトリのワークスペースは 1 つに束ねる。本体（linked でないもの）を親に置く。
// Herdr が管理しないスペースは、同じパス・同じラベルの重複だけ場所で束ねる。それ以外は
// git から補った worktree 情報も含めてリポジトリ束に任せる。
export function groupWorkspaces(workspaces: readonly WorkspaceState[]): WorkspaceGroup[] {
  const groups: WorkspaceGroup[] = [];
  const byRepo = new Map<string, WorkspaceGroup>();
  const byPlace = new Map<string, WorkspaceGroup>();
  const placeCounts = new Map<string, number>();

  for (const workspace of workspaces) {
    const place = placeOf(workspace);
    if (place !== null) placeCounts.set(place.key, (placeCounts.get(place.key) ?? 0) + 1);
  }

  for (const workspace of workspaces) {
    const place = placeOf(workspace);
    if (place !== null && (placeCounts.get(place.key) ?? 0) >= 2) {
      const existing = byPlace.get(place.key);
      if (existing === undefined) {
        const group: WorkspaceGroup = {
          key: place.key,
          repoName: null,
          place,
          host: workspace,
          linked: [],
        };
        byPlace.set(place.key, group);
        groups.push(group);
      } else {
        existing.linked = [...existing.linked, workspace];
      }
      continue;
    }

    const worktree = workspace.worktree;
    if (!worktree) {
      groups.push({
        key: workspace.id,
        repoName: null,
        place: null,
        host: workspace,
        linked: [],
      });
      continue;
    }

    const existing = byRepo.get(worktree.repoName);
    if (!existing) {
      const group: WorkspaceGroup = {
        key: `repo:${worktree.repoName}`,
        repoName: worktree.repoName,
        place: null,
        host: worktree.isLinkedWorktree ? null : workspace,
        linked: worktree.isLinkedWorktree ? [workspace] : [],
      };
      byRepo.set(worktree.repoName, group);
      groups.push(group);
      continue;
    }

    if (worktree.isLinkedWorktree || existing.host) {
      existing.linked = [...existing.linked, workspace];
    } else {
      existing.host = workspace;
    }
  }

  return groups;
}

// 束のメンバーを Herdr の並びで返す。場所の束では先頭が代表になる。
export function groupMembers(group: WorkspaceGroup): WorkspaceState[] {
  return group.host === null ? group.linked : [group.host, ...group.linked];
}

// そのスペースが場所の束に入っているときだけ、束の key を返す。
export function placeGroupKeyFor(
  workspaces: readonly WorkspaceState[],
  workspaceId: string,
): string | null {
  for (const group of groupWorkspaces(workspaces)) {
    if (group.place === null) continue;
    if (groupMembers(group).some((workspace) => workspace.id === workspaceId)) return group.key;
  }
  return null;
}

// 最後の 1 つは閉じず、0 スペースにしない。Herdr が管理する linked worktree は
// 「ワークツリーを削除」に任せる。閉じるだけではフォルダが残り、hwc から開き直せない。
export function canCloseSpace(state: AppState, workspaceId: string): boolean {
  if (state.workspaces.length < 2) return false;
  const workspace = state.workspaces.find((item) => item.id === workspaceId);
  if (workspace === undefined) return false;
  return !(workspace.worktree?.managed === true && workspace.worktree.isLinkedWorktree);
}

export function countWorkspacePanes(workspaceId: string, state: AppState): number {
  const workspace = state.workspaces.find((item) => item.id === workspaceId);
  if (!workspace) return 0;
  return workspace.tabs.reduce((total, tab) => total + tab.panes.length, 0);
}

// シェルだけの束は、状態の集約だけではエージェントの居る束と見分けられない。Herdr は
// シェルだけのスペースにも idle を返すことがあるため、見出しはペインとは別に数える。
export function countWorkspaceAgents(workspace: WorkspaceState): number {
  return workspace.tabs.reduce((total, tab) => total + countTabAgents(tab), 0);
}

export function countTabAgents(tab: TabState): number {
  return tab.panes.filter((pane) => pane.agent !== null).length;
}

// 親マークを出すペイン。エージェントが 1 枚だけのスペースは親が自明なので出さない。
export function markedParentPaneIds(state: AppState): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const workspace of state.workspaces) {
    if (countWorkspaceAgents(workspace) < 2) continue;
    const parent = parentPaneOf(workspace);
    if (parent !== null) ids.add(parent.id);
  }
  return ids;
}

// ペイン ID から、一覧やタブと同じ名前を引く。閉じたペインは状態に無いので null。
export function paneNameById(state: AppState, paneId: string): string | null {
  const pane = findPane(state, paneId);
  return pane === null ? null : paneDisplayName(pane);
}

// 畳んだ場所の束では、代表 1 つの状態だけを出すと、もう片方の要対応や実行中が
// 見えなくなる。行動が必要な順に最も強い状態を 1 つ選ぶ。
const URGENT_STATUSES: readonly AgentStatus[] = ["blocked", "working", "done", "idle", "unknown"];

export function mostUrgentStatus(statuses: readonly AgentStatus[]): AgentStatus {
  for (const status of URGENT_STATUSES) {
    if (statuses.includes(status)) return status;
  }
  return "unknown";
}

// フォーカス中の workspace だけを開いた状態で始める。
// 開いた状態はワークスペースとタブの id を同じ集合で持つ。id は階層をまたいで重ならない。
export function initialExpanded(state: AppState): Set<string> {
  const open = new Set(
    state.workspaces.filter((workspace) => workspace.focused).map((workspace) => workspace.id),
  );
  for (const workspace of state.workspaces) {
    // 同じリポジトリのワークツリーを束ねている行も開いておく。
    if (workspace.worktree) open.add(`repo:${workspace.worktree.repoName}`);
    for (const tab of workspace.tabs) {
      if (tab.focused) open.add(tab.id);
    }
  }
  // 場所の束は既定で畳む。重複を 1 行にまとめることが目的なので、フォーカスが
  // 中にあるときだけ開く。自分で開閉した記憶は applyOpenGroups が上書きする。
  for (const group of groupWorkspaces(state.workspaces)) {
    if (group.place === null) continue;
    if (groupMembers(group).some((workspace) => workspace.focused)) open.add(group.key);
  }
  return open;
}

// 一覧に出ている開閉できる単位（ワークスペース・タブ・リポジトリ束・場所の束）。
export function groupIds(state: AppState): Set<string> {
  const ids = new Set<string>();
  for (const workspace of state.workspaces) {
    ids.add(workspace.id);
    if (workspace.worktree) ids.add(`repo:${workspace.worktree.repoName}`);
    for (const tab of workspace.tabs) ids.add(tab.id);
  }
  for (const group of groupWorkspaces(state.workspaces)) {
    if (group.place !== null) ids.add(group.key);
  }
  return ids;
}

// Herdr は端末だけのペインにエージェントを割り当てない。入力の形を選ぶのに使う。
export function isShellPane(pane: PaneState): boolean {
  return pane.agent === null;
}

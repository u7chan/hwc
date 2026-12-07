import type { AppState, PaneState, TabState, WorkspaceState } from "../server/herdr/state";
import type { GitSync } from "../shared/git";
import { shortenSpaceName } from "./labels";
import { findPaneRow } from "./select";

export type TabListEntry =
  | { kind: "panes"; panes: readonly PaneState[] }
  | { kind: "tab"; tab: TabState };

// タブが 1 つだけ、または 1 ペインだけのタブはタブ行を省き、ペインを直接並べる。
// 複数ペインを束ねているタブだけ見出しを出し、連続する単一ペインは 1 つの塊にまとめる。
export function tabListEntries(workspace: WorkspaceState): TabListEntry[] {
  if (workspace.tabs.length <= 1) {
    const only = workspace.tabs[0];
    return only === undefined || only.panes.length === 0
      ? []
      : [{ kind: "panes", panes: only.panes }];
  }
  const entries: TabListEntry[] = [];
  for (const tab of workspace.tabs) {
    if (tab.panes.length === 0) continue;
    if (tab.panes.length > 1) {
      entries.push({ kind: "tab", tab });
      continue;
    }
    const prev = entries.at(-1);
    if (prev?.kind === "panes") {
      entries[entries.length - 1] = { kind: "panes", panes: [...prev.panes, ...tab.panes] };
    } else {
      entries.push({ kind: "panes", panes: tab.panes });
    }
  }
  return entries;
}

export type PaneContext = {
  workspaceId: string;
  workspaceLabel: string;
  // 狭い見出しに出すスペース名。前置きを落とした表示用で、フルは workspaceLabel に残す。
  workspaceName: string;
  // リンクされたワークツリーの作成元スペース。開いているときだけ入り、無ければ
  // リポジトリ名で代える。作成元でないスペースでは null。
  parentSpaceLabel: string | null;
  parentSpaceName: string | null;
  // ファイルプレビューのパスのコピーに使う。見出しには出さないので、表示用の名前とは別に持つ。
  workspacePath: string | null;
  tabLabel: string;
  // ブランチはスペースの属性。同じスペースのペインは同じ値になる。
  branch: string | null;
  sync: GitSync | null;
  // チャット見出しに出すリポジトリ名。git 管理外のスペースでは null。
  repoName: string | null;
};

// Herdr のサイドバーと同じく、リンクされたワークツリーは作成元のスペースの下に並ぶ。
// 作成元は同じリポジトリの linked でないスペース。開いていなければ null。
function parentSpaceOf(
  workspaces: readonly WorkspaceState[],
  workspace: WorkspaceState,
): WorkspaceState | null {
  const worktree = workspace.worktree;
  if (worktree === null || !worktree.isLinkedWorktree) return null;
  return (
    workspaces.find(
      (candidate) =>
        candidate.id !== workspace.id &&
        candidate.worktree !== null &&
        !candidate.worktree.isLinkedWorktree &&
        candidate.worktree.repoName === worktree.repoName,
    ) ?? null
  );
}

// 画面上部に出す、いま見ている対象の要約。選択が無いときは null。
export function findPaneContext(state: AppState, paneId: string | null): PaneContext | null {
  const row = findPaneRow(state, paneId);
  if (row === null) return null;
  const worktree = row.workspace.worktree;
  const parent = parentSpaceOf(state.workspaces, row.workspace);
  // 作成元が閉じているとラベルは読めない。リンクされたワークツリーの自動ラベルは
  // リポジトリ名から作られるので、その名前で代える。
  const fallback = worktree?.isLinkedWorktree === true ? worktree.repoName : null;
  return {
    workspaceId: row.workspace.id,
    workspaceLabel: row.workspace.label,
    workspaceName: shortenSpaceName(row.workspace),
    parentSpaceLabel: parent?.label ?? fallback,
    parentSpaceName: parent === null ? fallback : shortenSpaceName(parent),
    // ファイルツリーの根と同じ場所。実際のファイルの絶対パスを組み立てるのに使う。
    workspacePath: row.workspace.path ?? null,
    tabLabel: row.tab.label,
    branch: row.workspace.branch ?? null,
    sync: row.workspace.sync ?? null,
    repoName: row.workspace.worktree?.repoName ?? null,
  };
}

import type { GitSync } from "../shared/git";
import type { GitActionFailure, GitActionName } from "./requests/workspaces";
import { BranchIcon, FetchIcon, PullIcon } from "./icons";

type WorkspaceGitActionsProps = {
  sync: GitSync | null;
  // HEAD がブランチから外れている。このとき sync は null なので、sync の外で出す。
  detached: boolean;
  canSwitch: boolean;
  busy: GitActionName | null;
  failed: { action: GitActionName; error: GitActionFailure } | null;
  onRun: (action: GitActionName) => void;
};

function failureNote(action: GitActionName, error: GitActionFailure): string {
  switch (error) {
    case "no_remote":
      return "リモートがありません。";
    case "no_upstream":
      return "上流ブランチがありません。";
    case "not_git_worktree":
      return "git のチェックアウトではありません。";
    case "git_unavailable":
      return "git を実行できません。";
    case "linked_worktree":
      return "このワークツリーはデフォルトブランチへ切り替えられません。";
    case "not_detached":
      return "HEAD はすでにブランチ上にあります。";
    case "no_branch_contains_head":
      return "HEAD のコミットがどのブランチにもありません。切り替えると取り残されます。";
    case "failed":
      switch (action) {
        case "fetch":
          return "フェッチできませんでした。接続と認証を確認してください。";
        case "pull":
          return "プルできませんでした。fast-forward できない、作業ツリーに変更がある、または接続に問題があります。";
        case "switch":
          return "切り替えできませんでした。変更が衝突している、デフォルトブランチが別のワークツリーで使われている、または git に問題があります。";
      }
  }
}

export function WorkspaceGitActions(props: WorkspaceGitActionsProps) {
  const sync = props.sync;
  const hasRemote = sync !== null && sync.hasRemote;
  // 状態が先に変わっても、押した操作の失敗は理由を見せる。
  if (!props.detached && !hasRemote && props.failed === null) return null;
  const disabled = props.busy !== null;
  return (
    <>
      <hr class="hwc-menu-separator" />
      {props.detached ? <p class="hwc-menu-note">HEAD がブランチから外れています</p> : null}
      {props.canSwitch ? (
        <button
          type="button"
          role="menuitem"
          class="hwc-menu-item"
          disabled={disabled}
          onClick={() => props.onRun("switch")}
        >
          <BranchIcon size={14} />
          {props.busy === "switch" ? "切り替えています…" : "デフォルトブランチに切り替え"}
        </button>
      ) : null}
      {hasRemote ? (
        <>
          <button
            type="button"
            role="menuitem"
            class="hwc-menu-item"
            disabled={disabled}
            onClick={() => props.onRun("fetch")}
          >
            <FetchIcon size={14} />
            {props.busy === "fetch" ? "フェッチしています…" : "フェッチ"}
          </button>
          {sync.upstream === null ? (
            <p class="hwc-menu-note">上流ブランチがありません</p>
          ) : (
            <button
              type="button"
              role="menuitem"
              class="hwc-menu-item"
              disabled={disabled}
              onClick={() => props.onRun("pull")}
            >
              <PullIcon size={14} />
              {props.busy === "pull" ? "プルしています…" : "プル"}
            </button>
          )}
        </>
      ) : null}
      {props.failed === null ? null : (
        <p class="hwc-menu-note" role="alert">
          {failureNote(props.failed.action, props.failed.error)}
        </p>
      )}
    </>
  );
}

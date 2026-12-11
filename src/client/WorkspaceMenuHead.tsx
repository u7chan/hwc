import { useCopy } from "./copy";
import { CopyGlyph } from "./icons";
import { shortenPath } from "./labels";

type WorkspaceMenuHeadProps = {
  label: string;
  branch: string | null;
  path: string | null;
};

// コピーされるのはパスだけなので、コピーボタンはパスの行に付ける。見出し全体の縦中央に置くと、
// ブランチの行の横に来て、ブランチがコピーされるように読める。押してもメニューは閉じない。
// 見出しは一覧と同じ短縮名（呼び出し側が渡す）。ブランチとパスは全文を読める面がここだけなので、
// 帯の `worktree/` を落とす省略は幅の都合として、ここでは全文を出す。
export function WorkspaceMenuHead(props: WorkspaceMenuHeadProps) {
  const { copiedId, copy } = useCopy();
  const path = props.path;
  const copied = copiedId === "path";

  return (
    <div class="hwc-menu-head hwc-menu-space-head">
      <span class="hwc-menu-space-name">{props.label}</span>
      {props.branch === null ? null : <span class="hwc-menu-space-branch">{props.branch}</span>}
      {path === null ? null : (
        <div class="hwc-menu-space-copy">
          <span class="hwc-menu-space-path" title={path}>
            {shortenPath(path)}
          </span>
          <button
            type="button"
            role="menuitem"
            class="hwc-menu-copy"
            aria-label={copied ? "コピーしました" : "スペースのパスをコピー"}
            onClick={() => copy("path", path)}
          >
            <CopyGlyph copied={copied} />
          </button>
        </div>
      )}
    </div>
  );
}

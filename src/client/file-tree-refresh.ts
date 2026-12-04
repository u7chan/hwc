import type { FileTreeListing } from "../shared/file-tree";

// 根の一覧から、開いている親を通って見えている展開ディレクトリ。
// 折りたたんだ親の下や、一覧から消えたディレクトリは含めない。
export function visibleExpanded(
  dirs: ReadonlyMap<string, FileTreeListing>,
  expanded: ReadonlySet<string>,
): Set<string> {
  const visible = new Set<string>();

  const walk = (path: string) => {
    const listing = dirs.get(path);
    if (listing === undefined) return;
    for (const entry of listing.entries) {
      if (entry.kind !== "dir" || !entry.expandable || !expanded.has(entry.path)) continue;
      visible.add(entry.path);
      walk(entry.path);
    }
  };

  walk("");
  return visible;
}

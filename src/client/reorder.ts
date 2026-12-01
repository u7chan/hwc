import { reorderKeys } from "./order";

// 一覧の並べ替えは、送った並びが一覧に反映されてから、動かす前との位置の差分を演出する。
// 「すべて」は Herdr、「アクティブ」は BFF に並びを預けるが、待ち方と見せ方は同じ。
// きっかけを並びの変化そのものにすると、応答より先に別のブロックが閉じただけで保留を
// 使い切ってしまい、本来の移動では何も起きない。

export type PendingReorder = {
  // 動かしたブロック。一覧の最上位の目印（data-order-key）と揃える。
  movedKey: string;
  // 移動先の次に来るブロック。末尾へ動かしたときは null。
  beforeKey: string | null;
  // 位置を控えた時点の並びと、そのときの各ブロックの縦位置。
  keys: readonly string[];
  offsets: ReadonlyMap<string, number>;
};

export type ReorderProgress =
  // 意図した位置に届いた。演出して保留を捨てる。
  | "reflected"
  // 別の理由で並びが変わった。位置を控え直して待つ。
  | "shifted"
  // まだ何も変わっていない。
  | "waiting";

// 落とす前の縦位置。offsetTop なのでスクロール位置に影響されない。
export function collectOrderOffsets(root: ParentNode): ReadonlyMap<string, number> {
  const offsets = new Map<string, number>();
  for (const node of root.querySelectorAll<HTMLElement>("[data-order-key]")) {
    const key = node.dataset.orderKey;
    if (key !== undefined) offsets.set(key, node.offsetTop);
  }
  return offsets;
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, index) => key === b[index]);
}

// 保留中の移動が一覧に届いたか。並びが変わっただけでは決めない。
// 間のブロックが閉じると、動いていなくても落とし先の隣になる。何番目に来たかと、
// 落とし先がまだ残っているかで見る。順位は控えたときの並びで数え、増えたブロックは除く。
export function reorderProgress(pending: PendingReorder, keys: readonly string[]): ReorderProgress {
  const known = new Set(pending.keys);
  const observed = keys.filter((key) => known.has(key));
  const at = observed.indexOf(pending.movedKey);
  // 対象がまだ描かれていないか、閉じられた。動かしようがないので待つ。
  if (at < 0) return "waiting";

  const intended = reorderKeys(pending.keys, pending.movedKey, pending.beforeKey);
  const settled =
    at === intended.indexOf(pending.movedKey) && (observed[at + 1] ?? null) === pending.beforeKey;
  if (settled) return "reflected";
  return sameKeys(keys, pending.keys) ? "waiting" : "shifted";
}

const DURATION_MS = 220;
const EASING = "cubic-bezier(0.2, 0, 0, 1)";

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// 届いた移動を、控えた位置から今の位置へ滑らせる。動いたブロックは浮かせて、
// 他のブロックの上を越えさせる。
function animate(root: ParentNode, pending: PendingReorder): void {
  if (prefersReducedMotion()) return;

  for (const node of root.querySelectorAll<HTMLElement>("[data-order-key]")) {
    const key = node.dataset.orderKey;
    const before = key === undefined ? undefined : pending.offsets.get(key);
    if (before === undefined) continue;
    const delta = before - node.offsetTop;
    if (Math.abs(delta) < 1 || typeof node.animate !== "function") continue;

    const lifted = key === pending.movedKey;
    node.style.position = "relative";
    node.style.zIndex = lifted ? "2" : "1";
    if (lifted) node.dataset.reorderLifted = "true";
    const cleanup = () => {
      node.style.position = "";
      node.style.zIndex = "";
      delete node.dataset.reorderLifted;
    };
    const animation = node.animate(
      [{ transform: `translateY(${delta}px)` }, { transform: "none" }],
      { duration: DURATION_MS, easing: EASING },
    );
    animation.onfinish = cleanup;
    animation.oncancel = cleanup;
  }
}

// 並びが変わったときに呼ぶ。移動が届いていれば一度だけ演出し、別の変化で並びが
// 変わっただけなら位置を控え直して待つ。返り値は次に持つ保留（終わったら null）。
export function followReorder(
  pending: PendingReorder,
  keys: readonly string[],
  root: ParentNode,
  onReflected?: (pending: PendingReorder) => void,
): PendingReorder | null {
  const progress = reorderProgress(pending, keys);
  if (progress === "waiting") return pending;
  if (progress === "shifted") {
    return { ...pending, keys: [...keys], offsets: collectOrderOffsets(root) };
  }

  onReflected?.(pending);
  animate(root, pending);
  return null;
}

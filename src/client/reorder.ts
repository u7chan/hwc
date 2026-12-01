// 一覧の並べ替えは、送った並びが一覧に反映されてから、動かす前との位置の差分を演出する。
// 「すべて」は Herdr、「アクティブ」は BFF に並びを預けるが、待ち方と見せ方は同じ。
// 反映の判定は、ブロックの目印ではなくワークスペースの並びで行う。同じ場所のブロックは
// メンバーの増減で代表も目印も位置も変わるが、中のワークスペースの並びは変わらない。

export type ReorderSnapshot = {
  // 直前に観測したワークスペースの並び。これが変わったときだけ、縦位置を控え直す。
  seen: readonly string[];
  offsets: ReadonlyMap<string, number>;
};

// 移動先の目印。この id の直前（before）か直後（after）に、動かすブロックの端が来たら反映。
// 末尾へ動かしたときは、依頼した時点で末尾だった id の直後（after）に来るのを見る。
export type ReorderAnchor = { id: string; side: "before" | "after" };

// ドラッグと矢印キーの保留。動かすブロックと、移動先の目印。
export type PendingReorder = ReorderSnapshot & {
  // 動かしたブロック。浮かせるのに使う（並びの判定には使わない）。
  movedKey: string;
  // 動かすブロックのワークスペース id。
  movedIds: readonly string[];
  anchor: ReorderAnchor;
};

export type ReorderProgress =
  // 意図した位置に届いた。演出して保留を捨てる。
  | "reflected"
  // 別の理由で並びが変わった。縦位置を控え直して待つ。
  | "shifted"
  // まだ何も変わっていない。
  | "waiting"
  // 動かすブロックか移動先が閉じられ、届く見込みがない。演出せず保留を捨てる。
  | "dropped";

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

// 移動以外の理由で並びが変わったか。変わっていなければ待ち、変わっていれば縦位置を控え直す。
function outsideChange(snapshot: ReorderSnapshot, ids: readonly string[]): ReorderProgress {
  return sameKeys(ids, snapshot.seen) ? "waiting" : "shifted";
}

// 移動先の目印。直前へ動かすなら落とし先の先頭 id、末尾へ動かすなら依頼した時点の末尾の id。
// 末尾の id が無い（一覧が空）ときは目印を作らない。
export function moveAnchor(
  beforeId: string | null,
  tailId: string | undefined,
): ReorderAnchor | null {
  if (beforeId !== null) return { id: beforeId, side: "before" };
  return tailId === undefined ? null : { id: tailId, side: "after" };
}

// 動かすブロックの、目印に向かう側の端。並びから消えていれば -1。
function movedEdge(move: PendingReorder, ids: readonly string[]): number {
  let edge = -1;
  for (const id of move.movedIds) {
    const at = ids.indexOf(id);
    if (at < 0) continue;
    if (edge < 0) edge = at;
    else edge = move.anchor.side === "before" ? Math.max(edge, at) : Math.min(edge, at);
  }
  return edge;
}

// ドラッグと矢印キー。動かしたブロックが、移動先の目印に隣り合っているかだけを見る。
// 同じ場所のブロックが代表を変えて位置を動かしても、中の id の並びは変わらないので、
// 無関係なブロックの位置に左右されない。
export function beforeReorderProgress(
  move: PendingReorder,
  ids: readonly string[],
): ReorderProgress {
  const anchor = ids.indexOf(move.anchor.id);
  // 移動先のブロックが閉じられた。移動は成立しないので、演出せず保留を捨てる。
  if (anchor < 0) return "dropped";
  const edge = movedEdge(move, ids);
  // 動かすブロックが閉じられた。同じく届く見込みがない。
  if (edge < 0) return "dropped";

  const next = move.anchor.side === "before" ? anchor - 1 : anchor + 1;
  if (edge === next) return "reflected";
  return outsideChange(move, ids);
}

// メニューの「先頭へ移動」。対象のワークスペースを含むブロックが先頭へ来たか。
// ブロックはメンバーの増減で目印（data-order-key）が変わる（同じ場所の束が 1 つになると
// 単独のスペースの目印に戻る）ので、位置は目印ではなくワークスペースで引く。
export function firstReorderProgress(
  snapshot: ReorderSnapshot,
  ids: readonly string[],
  at: number | null,
): ReorderProgress {
  // 対象のワークスペースが閉じられた。動かす先が無いので待つ。
  if (at === null) return "waiting";
  if (at === 0) return "reflected";
  return outsideChange(snapshot, ids);
}

const DURATION_MS = 220;
const EASING = "cubic-bezier(0.2, 0, 0, 1)";

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// 届いた移動を、控えた位置から今の位置へ滑らせる。動いたブロックは浮かせて、
// 他のブロックの上を越えさせる。
function animate(
  root: ParentNode,
  offsets: ReadonlyMap<string, number>,
  liftedKey: string | null,
): void {
  if (prefersReducedMotion()) return;

  for (const node of root.querySelectorAll<HTMLElement>("[data-order-key]")) {
    const key = node.dataset.orderKey;
    const before = key === undefined ? undefined : offsets.get(key);
    if (before === undefined) continue;
    const delta = before - node.offsetTop;
    if (Math.abs(delta) < 1 || typeof node.animate !== "function") continue;

    const lifted = key === liftedKey;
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

// 並びが変わったときに呼ぶ。移動が届いていれば一度だけ演出し、別の理由で並びが
// 変わっただけなら縦位置を控え直して待つ。返り値は次に持つ保留（終わったら null）。
export function followReorder<P extends ReorderSnapshot>(options: {
  wait: P;
  // いまの一覧のワークスペースの並び。控え直した後は、これを次に比べる。
  ids: readonly string[];
  // 縦位置を読む範囲。一覧は同時に 1 つしか描かないので、ページ全体でもよい。
  root: ParentNode;
  // 判定は呼び出し側の純関数が返したもの。
  progress: ReorderProgress;
  // 浮かせるブロックの目印。メンバーの増減で目印が変わるので、呼び出し側が今の目印を渡す。
  liftedKey: string | null;
  // 移動が届いた直後に一度だけ呼ぶ。演出の前に済ませたい処理（結果までスクロールするなど）。
  onReflected?: () => void;
}): P | null {
  const { wait, ids, root, progress, liftedKey } = options;
  if (progress === "waiting") return wait;
  if (progress === "dropped") return null;
  if (progress === "shifted") {
    return { ...wait, seen: [...ids], offsets: collectOrderOffsets(root) };
  }

  options.onReflected?.();
  animate(root, wait.offsets, liftedKey);
  return null;
}

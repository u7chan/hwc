// 一覧の並べ替えは、送った並びが一覧に反映されてから、動かす前との位置の差分を演出する。
// 「すべて」は Herdr、「アクティブ」は BFF に並びを預けるが、待ち方と見せ方は同じ。
// 反映の判定は、ブロックの目印ではなくワークスペースの並びで行う。同じ場所のブロックは
// メンバーの増減で代表も目印も位置も変わるが、中のワークスペースの並びは変わらない。

export type ReorderSnapshot = {
  // 直前に観測したワークスペースの並び。これが変わったときだけ、縦位置を控え直す。
  seen: readonly string[];
  offsets: ReadonlyMap<string, number>;
};

// 一覧の最上位のブロック。並びはワークスペースの id だけで見る。
type ListedUnit = { ids: readonly string[] };

// ドラッグと矢印キーの保留。動かすブロックと、移動先。
export type PendingReorder = ReorderSnapshot & {
  // 動かしたブロック。浮かせるのに使う。
  movedKey: string;
  // 動かすブロックのワークスペース id。
  movedIds: readonly string[];
  // 依頼した時点の、一覧にあった全ワークスペースの id。閉鎖だけで隣り合ったのか、
  // 依頼した時点からブロックが動いたのかを見分けるのに使う。
  base: readonly string[];
  // 落とし先のブロックの先頭 id（依頼で送った beforeWorkspaceId）。
  // 末尾へ動かしたときは null。
  beforeId: string | null;
};

// 末尾への移動をどこまで「末尾」と見るか。並びを預ける先で扱いが違う。
// - current: いまの一覧の最後（Herdr は依頼した後に増えたブロックも末尾へ置く）
// - base: 依頼した時点のブロックより後ろに何も無い（BFF は未登録の帯を保存順の後ろに置くので、
//   待っている間に増えた帯は数えない）
export type TailRule = "current" | "base";

export type ReorderProgress =
  // 意図した位置に届いた。演出して保留を捨てる。
  | "reflected"
  // 別の理由で並びが変わった。縦位置を控え直して待つ。
  | "shifted"
  // まだ何も変わっていない。
  | "waiting"
  // 動かすブロックか落とし先が閉じられ、届く見込みがない。演出せず保留を捨てる。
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

function flattened(units: readonly ListedUnit[]): string[] {
  return units.flatMap((unit) => unit.ids);
}

// その id を持つブロックの位置。見つからなければ -1。
function unitHolding(units: readonly ListedUnit[], ids: readonly string[]): number {
  return units.findIndex((unit) => unit.ids.some((id) => ids.includes(id)));
}

// 移動以外の理由で並びが変わったか。変わっていなければ待ち、変わっていれば縦位置を控え直す。
function outsideChange(snapshot: ReorderSnapshot, units: readonly ListedUnit[]): ReorderProgress {
  return sameKeys(flattened(units), snapshot.seen) ? "waiting" : "shifted";
}

// そのブロックの直前にある id。先頭なら null。同じブロックの中の並びは動かさないので、
// ブロックの先頭の id の 1 つ前を見ればよい。
function previousId(ids: readonly string[], movedIds: readonly string[]): string | null {
  const at = ids.findIndex((id) => movedIds.includes(id));
  return at <= 0 ? null : ids[at - 1];
}

// 末尾への移動が届いたか。依頼した時点のブロックより後ろに、動かすブロック以外が
// 残っていないことを見る。待っている間に増えたブロックは、後ろにいても構わない。
function standsAtEnd(move: PendingReorder, units: readonly ListedUnit[], at: number): boolean {
  const base = new Set(move.base);
  for (let index = at + 1; index < units.length; index += 1) {
    if (units[index].ids.some((id) => base.has(id))) return false;
  }
  return true;
}

// ドラッグと矢印キー。動かしたブロックが、依頼した位置から動いて移動先へ着いたか。
// 隣り合いだけでは決めない。間のブロックが閉じると、動いていなくても隣り合うため。
export function beforeReorderProgress(
  move: PendingReorder,
  units: readonly ListedUnit[],
  tail: TailRule,
): ReorderProgress {
  const at = unitHolding(units, move.movedIds);
  // 動かすブロックが閉じられた。届く見込みがない。
  if (at < 0) return "dropped";

  // 落とし先が指定されていて、そのブロックが閉じられた。移動は成立しない。
  const target = move.beforeId === null ? null : unitHolding(units, [move.beforeId]);
  if (target === -1) return "dropped";

  // ブロックの直前が依頼した時点と同じなら、まだ動いていない。閉鎖で隣り合っただけなので
  // 演出しない。index ではなく直前の id で見るのは、後ろのブロックが入れ替わっても index が
  // 変わらないことがあり、末尾への移動を取りこぼすため。
  const before = previousId(flattened(units), move.movedIds);
  if (before === previousId(move.base, move.movedIds)) return outsideChange(move, units);

  if (target === null) {
    const atEnd = tail === "current" ? at === units.length - 1 : standsAtEnd(move, units, at);
    return atEnd ? "reflected" : outsideChange(move, units);
  }
  // 落とし先の直前まで来たか。ブロックの中の並びは動かさないので、ブロックの位置で見る。
  return at === target - 1 ? "reflected" : outsideChange(move, units);
}

// メニューの「先頭へ移動」。対象のワークスペースを含むブロックが先頭へ来たか。
// ブロックはメンバーの増減で目印（data-order-key）が変わる（同じ場所の束が 1 つになると
// 単独のスペースの目印に戻る）ので、位置は目印ではなくワークスペースで引く。
// 先頭でなければ送っていないので、位置が変わったことは先頭にいることで確かめられる。
export function firstReorderProgress(
  snapshot: ReorderSnapshot,
  units: readonly ListedUnit[],
  at: number | null,
): ReorderProgress {
  // 対象のワークスペースが閉じられた。動かす先が無いので待つ。
  if (at === null) return "waiting";
  if (at === 0) return "reflected";
  return outsideChange(snapshot, units);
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
  // いまの一覧のブロック。控え直した後は、この並びを次に比べる。
  units: readonly ListedUnit[];
  // 縦位置を読む範囲。一覧は同時に 1 つしか描かないので、ページ全体でもよい。
  root: ParentNode;
  // 判定は呼び出し側の純関数が返したもの。
  progress: ReorderProgress;
  // 浮かせるブロックの目印。メンバーの増減で目印が変わるので、呼び出し側が今の目印を渡す。
  liftedKey: string | null;
  // 移動が届いた直後に一度だけ呼ぶ。演出の前に済ませたい処理（結果までスクロールするなど）。
  onReflected?: () => void;
}): P | null {
  const { wait, units, root, progress, liftedKey } = options;
  if (progress === "waiting") return wait;
  if (progress === "dropped") return null;
  if (progress === "shifted") {
    return { ...wait, seen: flattened(units), offsets: collectOrderOffsets(root) };
  }

  options.onReflected?.();
  animate(root, wait.offsets, liftedKey);
  return null;
}

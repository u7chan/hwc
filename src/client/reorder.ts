import { reorderKeys } from "./order";

// 一覧の並べ替えは、送った並びが一覧に反映されてから、動かす前との位置の差分を演出する。
// 「すべて」は Herdr、「アクティブ」は BFF に並びを預けるが、待ち方と見せ方は同じ。
// きっかけを並びの変化そのものにすると、応答より先に別のブロックが閉じただけで保留を
// 使い切ってしまい、本来の移動では何も起きない。
// 依頼した時点の並びは判定の基準なので控え直さない。控え直すのは縦位置だけ。

export type ReorderSnapshot = {
  // 依頼した時点の並び。依頼した後に増えたブロックは判定に数えない。
  keys: readonly string[];
  // 直前に観測した並び。これが変わったときだけ、縦位置を控え直す。
  seen: readonly string[];
  offsets: ReadonlyMap<string, number>;
};

// ドラッグと矢印キーの保留。動かしたブロックと、その次に来るブロック。
export type PendingReorder = ReorderSnapshot & {
  // 動かしたブロック。一覧の最上位の目印（data-order-key）と揃える。
  movedKey: string;
  // 移動先の次に来るブロック。末尾へ動かしたときは null。
  beforeKey: string | null;
};

export type ReorderProgress =
  // 意図した位置に届いた。演出して保留を捨てる。
  | "reflected"
  // 別の理由で並びが変わった。縦位置を控え直して待つ。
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

// 移動以外の理由で並びが変わったか。変わっていなければ待ち、変わっていれば縦位置を控え直す。
function outsideChange(snapshot: ReorderSnapshot, keys: readonly string[]): ReorderProgress {
  return sameKeys(keys, snapshot.seen) ? "waiting" : "shifted";
}

// ドラッグと矢印キー。動かしたブロックが、落とし先の直前まで来たか。
// 並びが変わっただけでは決めない。間のブロックが閉じると、動いていなくても落とし先の隣に
// なるため、動かす前の位置と落とし先の間（移動で前後が入れ替わる範囲）のブロックだけを
// 取り出し、依頼したときの順と期待する順を並べて比べる。範囲の外のブロックは、同じ場所の
// 束がメンバーの増減で代表を変えて位置を動かしても、判定に響かせない。
export function beforeReorderProgress(
  move: PendingReorder,
  keys: readonly string[],
): ReorderProgress {
  const present = new Set(keys);
  const known = new Set(move.keys);
  const observed = keys.filter((key) => known.has(key));
  // 対象がまだ描かれていないか、閉じられた。動かしようがないので待つ。
  if (!observed.includes(move.movedKey)) return "waiting";

  const from = move.keys.indexOf(move.movedKey);
  const intended = reorderKeys(move.keys, move.movedKey, move.beforeKey);
  const to = intended.indexOf(move.movedKey);
  const range = new Set(
    move.keys.slice(Math.min(from, to), Math.max(from, to) + 1).filter((key) => present.has(key)),
  );
  const before = move.keys.filter((key) => range.has(key));
  const now = observed.filter((key) => range.has(key));
  const wanted = intended.filter((key) => range.has(key));

  // 範囲のブロックの順が依頼したときのままなら、閉鎖や追加だけ。演出しない。
  if (sameKeys(before, now)) return outsideChange(move, keys);
  // 落とし先ごと閉じられた場合も、期待する並びに揃わないので演出しない。
  return sameKeys(now, wanted) ? "reflected" : outsideChange(move, keys);
}

// メニューの「先頭へ移動」。対象のワークスペースを含むブロックが先頭へ来たか。
// ブロックはメンバーの増減で目印（data-order-key）が変わる（同じ場所の束が 1 つになると
// 単独のスペースの目印に戻る）ので、位置は目印ではなくワークスペースで引く。
export function firstReorderProgress(
  snapshot: ReorderSnapshot,
  keys: readonly string[],
  at: number | null,
): ReorderProgress {
  // 対象のワークスペースが閉じられた。動かす先が無いので待つ。
  if (at === null) return "waiting";
  if (at === 0) return "reflected";
  return outsideChange(snapshot, keys);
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
  // いまの一覧のブロックの並び。控え直した後は、これを次に比べる。
  keys: readonly string[];
  // 縦位置を読む範囲。一覧は同時に 1 つしか描かないので、ページ全体でもよい。
  root: ParentNode;
  // 判定は呼び出し側の純関数が返したもの。
  progress: ReorderProgress;
  // 浮かせるブロックの目印。メンバーの増減で目印が変わるので、呼び出し側が今の目印を渡す。
  liftedKey: string | null;
  // 移動が届いた直後に一度だけ呼ぶ。演出の前に済ませたい処理（結果までスクロールするなど）。
  onReflected?: () => void;
}): P | null {
  const { wait, keys, root, progress, liftedKey } = options;
  if (progress === "waiting") return wait;
  if (progress === "shifted") {
    return { ...wait, seen: [...keys], offsets: collectOrderOffsets(root) };
  }

  options.onReflected?.();
  animate(root, wait.offsets, liftedKey);
  return null;
}

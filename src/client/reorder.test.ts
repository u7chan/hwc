import { expect, test } from "bun:test";
import {
  beforeReorderProgress,
  firstReorderProgress,
  type PendingReorder,
  type ReorderSnapshot,
} from "./reorder";

type Unit = { ids: readonly string[] };

function unitsOf(...groups: string[][]): Unit[] {
  return groups.map((ids) => ({ ids }));
}

function pending(
  units: readonly Unit[],
  movedIds: readonly string[],
  beforeId: string | null,
): PendingReorder {
  const base = units.flatMap((unit) => unit.ids);
  return { movedKey: movedIds[0], movedIds, base, beforeId, seen: base, offsets: new Map() };
}

function waiting(units: readonly Unit[]): ReorderSnapshot {
  return { seen: units.flatMap((unit) => unit.ids), offsets: new Map() };
}

test("beforeReorderProgress waits while the list still shows the order before the move", () => {
  const units = unitsOf(["a"], ["b"], ["c"]);
  const move = pending(units, ["b"], "a");

  expect(beforeReorderProgress(move, units, "current")).toBe("waiting");
});

test("beforeReorderProgress catches the move once the block is before its target", () => {
  const move = pending(unitsOf(["a"], ["b"], ["c"]), ["b"], "a");

  expect(beforeReorderProgress(move, unitsOf(["b"], ["a"], ["c"]), "current")).toBe("reflected");
  // 動いてはいるが、落とし先の直前ではない。
  expect(beforeReorderProgress(move, unitsOf(["c"], ["b"], ["a"]), "current")).toBe("reflected");
});

test("beforeReorderProgress catches a move to the end once the block is last", () => {
  const move = pending(unitsOf(["a"], ["b"], ["c"]), ["b"], null);

  expect(beforeReorderProgress(move, unitsOf(["a"], ["b"], ["c"]), "current")).toBe("waiting");
  expect(beforeReorderProgress(move, unitsOf(["a"], ["c"], ["b"]), "current")).toBe("reflected");
});

test("beforeReorderProgress does not take a block closing for the move", () => {
  // A の ↓ は C の直前への移動。B を閉じただけで A と C が隣り合うが、A は動いていない。
  const move = pending(unitsOf(["a"], ["b"], ["c"]), ["a"], "c");

  expect(beforeReorderProgress(move, unitsOf(["a"], ["c"]), "current")).toBe("shifted");
});

test("beforeReorderProgress keeps a move to the end when the old end closes", () => {
  // A を末尾へ。先に旧末尾の C が閉じても、末尾への移動は B と A の並びで成立する。
  const move = pending(unitsOf(["a"], ["b"], ["c"]), ["a"], null);

  expect(beforeReorderProgress(move, unitsOf(["a"], ["b"]), "current")).toBe("shifted");
  expect(beforeReorderProgress(move, unitsOf(["b"], ["a"]), "current")).toBe("reflected");
});

test("beforeReorderProgress waits for a block that arrived at the end of the tree", () => {
  // 「すべて」の末尾移動。Herdr は依頼した後に増えたブロックも末尾へ置くので、
  // 後ろにいる間は届いていない。動かすブロックの index が同じでも、直前の id で動きを見る。
  const move = pending(unitsOf(["x"], ["a"], ["b"]), ["a"], null);

  expect(beforeReorderProgress(move, unitsOf(["a"], ["b"], ["d"]), "current")).toBe("shifted");
  expect(beforeReorderProgress(move, unitsOf(["a"], ["d"]), "current")).toBe("shifted");
  // 依頼時に無かった d を数えないと、ここで演出して保留を捨ててしまう。
  expect(beforeReorderProgress(move, unitsOf(["a"], ["d"]), "base")).toBe("reflected");
  expect(beforeReorderProgress(move, unitsOf(["d"], ["a"]), "current")).toBe("reflected");
});

test("beforeReorderProgress ignores bands that arrived while the active order is saved", () => {
  // 「アクティブ」の末尾移動。BFF は未登録の帯を保存順の後ろに置くので、待っている間に
  // 増えた帯は末尾判定に数えない。
  const move = pending(unitsOf(["a"], ["b"], ["c"]), ["b"], null);

  expect(beforeReorderProgress(move, unitsOf(["a"], ["b"], ["c"], ["d"]), "base")).toBe("shifted");
  expect(beforeReorderProgress(move, unitsOf(["a"], ["c"], ["b"], ["d"]), "base")).toBe(
    "reflected",
  );
  // 「すべて」なら、後ろに増えた帯がいる間は届いていない。
  expect(beforeReorderProgress(move, unitsOf(["a"], ["c"], ["b"], ["d"]), "current")).toBe(
    "shifted",
  );
});

test("beforeReorderProgress catches a move that arrives with another block closing", () => {
  // 関係ないブロックの閉鎖と移動が同じスナップショットで届いても、動いたことが分かる。
  const move = pending(unitsOf(["x"], ["a"], ["b"], ["c"]), ["b"], "a");

  expect(beforeReorderProgress(move, unitsOf(["b"], ["a"], ["c"]), "current")).toBe("reflected");
});

test("beforeReorderProgress does not wait for blocks outside the move to keep their place", () => {
  // 同じ場所のブロック x は代表のスペースが閉じると位置が変わる。動かすブロックが
  // 落とし先の直前へ動いていれば、x と y の順は問わない。
  const move = pending(unitsOf(["a"], ["x1", "x2", "x3"], ["y"], ["b"]), ["b"], "a");

  expect(beforeReorderProgress(move, unitsOf(["b"], ["a"], ["y"], ["x2", "x3"]), "current")).toBe(
    "reflected",
  );
});

test("beforeReorderProgress does not take the target block moving for the move", () => {
  // 落とし先の束の代表 x1 が閉じられると、ブロックは x2 に変わって位置だけが動く。
  // 送った目印 x1 は消えているので、移動は成立していない。
  const move = pending(unitsOf(["x1", "x2", "x3"], ["b"], ["c"]), ["b"], "x1");

  expect(beforeReorderProgress(move, unitsOf(["b"], ["c"], ["x2", "x3"]), "current")).toBe(
    "dropped",
  );
});

test("beforeReorderProgress drops nothing while the moved block is not in the list", () => {
  // 動かすブロックが閉じられた。届く見込みがないので、演出もせず保留を捨てる。
  const move = pending(unitsOf(["a"], ["b"], ["c"]), ["b"], "a");

  expect(beforeReorderProgress(move, unitsOf(["a"], ["c"]), "current")).toBe("dropped");
});

test("beforeReorderProgress judges a block of several ids by its place", () => {
  // 同じ場所の束（x1 + x2）が 1 つのブロックとして動く。
  const move = pending(unitsOf(["y"], ["a"], ["x1", "x2"]), ["x1", "x2"], "a");

  expect(beforeReorderProgress(move, unitsOf(["y"], ["a"], ["x1", "x2"]), "current")).toBe(
    "waiting",
  );
  expect(beforeReorderProgress(move, unitsOf(["y"], ["x1", "x2"], ["a"]), "current")).toBe(
    "reflected",
  );
});

test("firstReorderProgress catches the block of the workspace at the top", () => {
  // 束はメンバーの増減で目印が変わる。位置はワークスペースで引いた index で見る。
  const move = waiting(unitsOf(["a1", "a2"], ["c"]));

  // 同じ場所の 2 スペースの片方が閉じ、束が単独のスペースに戻っただけ。まだ先頭ではない。
  expect(firstReorderProgress(move, unitsOf(["a1"], ["c"]), 1)).toBe("shifted");
  // 対象のワークスペースを含む束が先頭にいる。
  expect(firstReorderProgress(move, unitsOf(["c"], ["a1"]), 0)).toBe("reflected");
});

test("firstReorderProgress keeps waiting for a workspace that is gone", () => {
  expect(firstReorderProgress(waiting(unitsOf(["a"], ["c"])), unitsOf(["a"]), null)).toBe(
    "waiting",
  );
});

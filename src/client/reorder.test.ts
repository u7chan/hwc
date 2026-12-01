import { expect, test } from "bun:test";
import {
  beforeReorderProgress,
  firstReorderProgress,
  moveAnchor,
  type PendingReorder,
  type ReorderSnapshot,
} from "./reorder";

function pending(
  ids: readonly string[],
  movedIds: readonly string[],
  anchor: PendingReorder["anchor"],
): PendingReorder {
  return { movedKey: movedIds[0], movedIds, anchor, seen: ids, offsets: new Map() };
}

function waiting(ids: readonly string[]): ReorderSnapshot {
  return { seen: ids, offsets: new Map() };
}

const before = (id: string): PendingReorder["anchor"] => ({ id, side: "before" });
const after = (id: string): PendingReorder["anchor"] => ({ id, side: "after" });

test("moveAnchor points at the drop target, or at the last id for the end", () => {
  expect(moveAnchor("a1", "c3")).toEqual({ id: "a1", side: "before" });
  // 末尾へ動かすときは、依頼した時点で末尾だった id の直後を見る。
  expect(moveAnchor(null, "c3")).toEqual({ id: "c3", side: "after" });
  expect(moveAnchor(null, undefined)).toBeNull();
});

test("beforeReorderProgress waits while the list still shows the order before the move", () => {
  const move = pending(["a", "b", "c"], ["b"], before("a"));

  expect(beforeReorderProgress(move, ["a", "b", "c"])).toBe("waiting");
});

test("beforeReorderProgress catches the move once the block stands before its target", () => {
  expect(beforeReorderProgress(pending(["a", "b", "c"], ["b"], before("a")), ["b", "a", "c"])).toBe(
    "reflected",
  );
  expect(beforeReorderProgress(pending(["a", "b", "c"], ["c"], before("b")), ["a", "c", "b"])).toBe(
    "reflected",
  );
});

test("beforeReorderProgress catches a move to the end once the block is last", () => {
  const move = pending(["a", "b", "c"], ["b"], after("c"));

  expect(beforeReorderProgress(move, ["a", "b", "c"])).toBe("waiting");
  expect(beforeReorderProgress(move, ["a", "c", "b"])).toBe("reflected");
});

test("beforeReorderProgress catches a move that arrives with another block closing", () => {
  // 関係ないブロックの閉鎖と移動が同じスナップショットで届いても、動いたことが分かる。
  const move = pending(["x", "a", "b", "c"], ["b"], before("a"));

  expect(beforeReorderProgress(move, ["b", "a", "c"])).toBe("reflected");
});

test("beforeReorderProgress does not wait for blocks outside the move to keep their place", () => {
  // 同じ場所のブロック x は、代表のスペースが閉じると位置が変わる。中の id の並びは
  // 変わらないので、動かすブロックと目印の隣り合いだけを見れば足りる。
  // 依頼した時点の並びは、ブロックごとにまとめたワークスペース順。
  const move = pending(["a", "x1", "x2", "x3", "y", "b"], ["b"], before("a"));

  // 動かす前。目印 a の直前は x1 であって b ではない。
  expect(beforeReorderProgress(move, ["a", "x1", "x2", "x3", "y", "b"])).toBe("waiting");
  // x1 が閉じ、b が a の直前へ動いた。x と y の順は依頼したときと違うが、隣り合いは満たす。
  expect(beforeReorderProgress(move, ["b", "a", "y", "x2", "x3"])).toBe("reflected");
});

test("beforeReorderProgress does not take the target block moving for the move", () => {
  // 落とし先の束の代表 x1 が閉じられると、ブロックは x2 に変わって位置だけが動く。
  // 送った目印 x1 は消えているので、移動は成立していない。
  const move = pending(["x1", "b", "c", "x2", "x3"], ["b"], before("x1"));

  expect(beforeReorderProgress(move, ["b", "c", "x2", "x3"])).toBe("dropped");
});

test("beforeReorderProgress drops nothing while the moved block is not in the list", () => {
  // 動かすブロックが閉じられた。届く見込みがないので、演出もせず保留を捨てる。
  expect(beforeReorderProgress(pending(["a", "b", "c"], ["b"], before("a")), ["a", "c"])).toBe(
    "dropped",
  );
});

test("beforeReorderProgress judges a block of several ids by the edge facing the target", () => {
  // 同じ場所の束（x1 + x2）が 1 つのブロックとして動く。端の id が目印に隣り合えばよい。
  const move = pending(["y", "x1", "x2", "a"], ["x1", "x2"], before("a"));

  expect(beforeReorderProgress(move, ["y", "x1", "x2", "a"])).toBe("reflected");
  // 端のメンバーが閉じても、残った端で見る。
  expect(beforeReorderProgress(move, ["y", "x2", "a"])).toBe("reflected");
});

test("beforeReorderProgress leaves blocks that appeared while waiting out of the judgement", () => {
  const move = pending(["a", "b", "c"], ["b"], after("c"));

  // 待っている間に末尾へ増えた d は、末尾への移動の判定を変えない。
  expect(beforeReorderProgress(move, ["a", "b", "c", "d"])).toBe("shifted");
  expect(beforeReorderProgress(move, ["a", "c", "b", "d"])).toBe("reflected");
});

test("firstReorderProgress catches the block of the workspace at the top", () => {
  // 束はメンバーの増減で目印が変わる。位置はワークスペースで引いた index で見る。
  const move = waiting(["a1", "a2", "c"]);

  // 同じ場所の 2 スペースの片方が閉じ、束が単独のスペースに戻っただけ。まだ先頭ではない。
  expect(firstReorderProgress(move, ["a1", "c"], 1)).toBe("shifted");
  // 対象のワークスペースを含む束が先頭にいる。
  expect(firstReorderProgress(move, ["c", "a1"], 0)).toBe("reflected");
});

test("firstReorderProgress keeps waiting for a workspace that is gone", () => {
  expect(firstReorderProgress(waiting(["a", "c"]), ["a"], null)).toBe("waiting");
});

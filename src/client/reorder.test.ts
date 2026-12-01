import { expect, test } from "bun:test";
import {
  beforeReorderProgress,
  firstReorderProgress,
  type PendingReorder,
  type ReorderSnapshot,
} from "./reorder";

function pending(
  keys: readonly string[],
  movedKey: string,
  beforeKey: string | null,
): PendingReorder {
  return { movedKey, beforeKey, keys, seen: keys, offsets: new Map() };
}

function waiting(keys: readonly string[]): ReorderSnapshot {
  return { keys, seen: keys, offsets: new Map() };
}

test("beforeReorderProgress waits while the list still shows the order before the move", () => {
  const move = pending(["a", "b", "c"], "a", "c");

  expect(beforeReorderProgress(move, ["a", "b", "c"])).toBe("waiting");
});

test("beforeReorderProgress catches the move once the block is where it was sent", () => {
  expect(beforeReorderProgress(pending(["a", "b", "c"], "a", "c"), ["b", "a", "c"])).toBe(
    "reflected",
  );
  expect(beforeReorderProgress(pending(["a", "b", "c"], "c", "b"), ["a", "c", "b"])).toBe(
    "reflected",
  );
});

test("beforeReorderProgress catches a move to the end once the block is last", () => {
  const move = pending(["a", "b", "c"], "b", null);

  expect(beforeReorderProgress(move, ["a", "b", "c"])).toBe("waiting");
  expect(beforeReorderProgress(move, ["a", "c", "b"])).toBe("reflected");
});

test("beforeReorderProgress catches a move that arrives with another block closing", () => {
  // 関係ないブロックの閉鎖と移動が同じスナップショットで届いても、動いたことが分かる。
  // 残っているブロックだけの順が、依頼したときの順から変わっているため。
  const move = pending(["x", "a", "b", "c"], "b", "a");

  expect(beforeReorderProgress(move, ["b", "a", "c"])).toBe("reflected");
});

test("beforeReorderProgress does not spend the move on another block disappearing", () => {
  const move = pending(["a", "b", "c", "d"], "c", "a");

  // 関係ないブロックが閉じただけなら、残っているブロックの順は依頼したときのまま。
  expect(beforeReorderProgress(move, ["a", "c", "d"])).toBe("shifted");
  // その後に本来の移動が届けば、まだ一度も演出していないので反映として扱う。
  expect(beforeReorderProgress(move, ["c", "a", "d"])).toBe("reflected");
});

test("beforeReorderProgress keeps waiting while the moved block is not in the list", () => {
  // 動かす対象が閉じられたら、動かす先が無い。演出もせず、縦位置を控え直すこともない。
  expect(beforeReorderProgress(pending(["a", "b", "c"], "b", "a"), ["a", "c"])).toBe("waiting");
});

test("beforeReorderProgress does not take a lost drop target for a finished move", () => {
  // 落とし先が閉じると、期待する並びを作れない。残っている順が揃っても演出しない。
  expect(beforeReorderProgress(pending(["a", "b", "c"], "c", "b"), ["a", "c"])).toBe("shifted");
});

test("beforeReorderProgress leaves blocks that appeared while waiting out of the judgement", () => {
  const move = pending(["a", "b", "c"], "b", null);

  // 待っている間に現れた d は、控え直しても判定に数えない。
  expect(beforeReorderProgress(move, ["a", "b", "c", "d"])).toBe("shifted");
  // 移動が届けば、d が末尾にいても b は意図した位置にいる。
  expect(beforeReorderProgress(move, ["a", "c", "b", "d"])).toBe("reflected");
});

test("beforeReorderProgress does not wait for blocks outside the move to keep their place", () => {
  // 同じ場所の束 x は、代表のスペースが閉じると位置が変わる。動かす範囲の外なら響かせない。
  const move = pending(["x", "a", "b", "c"], "b", "a");

  // x だけが後ろへ動いた時点。a と b は入れ替わっていない。
  expect(beforeReorderProgress(move, ["a", "b", "x", "c"])).toBe("shifted");
  // b が a の直前へ来た。x の位置は期待する並びと違うが、範囲の外なので反映として扱う。
  expect(beforeReorderProgress(move, ["b", "a", "x", "c"])).toBe("reflected");
});

test("firstReorderProgress catches the block of the workspace at the top", () => {
  // 束はメンバーの増減で目印が変わる。位置はワークスペースで引いた index で見る。
  const move = waiting(["place:a", "c"]);

  // 同じ場所の 2 スペースの片方が閉じ、束が単独のスペースに戻っただけ。まだ先頭ではない。
  expect(firstReorderProgress(move, ["a1", "c"], 1)).toBe("shifted");
  // 目印は place:a から c に変わっても、対象のワークスペースを含む束は先頭にいる。
  expect(firstReorderProgress(move, ["c", "a1"], 0)).toBe("reflected");
});

test("firstReorderProgress keeps waiting for a workspace that is gone", () => {
  expect(firstReorderProgress(waiting(["a", "c"]), ["a"], null)).toBe("waiting");
});

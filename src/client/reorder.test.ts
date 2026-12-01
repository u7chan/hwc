import { expect, test } from "bun:test";
import { reorderProgress, type PendingReorder } from "./reorder";

function pending(
  keys: readonly string[],
  movedKey: string,
  beforeKey: string | null,
): PendingReorder {
  return { movedKey, beforeKey, keys, offsets: new Map() };
}

test("reorderProgress waits while the list still shows the order before the move", () => {
  const move = pending(["a", "b", "c"], "a", "c");

  expect(reorderProgress(move, ["a", "b", "c"])).toBe("waiting");
});

test("reorderProgress catches the move once the block is where it was sent", () => {
  expect(reorderProgress(pending(["a", "b", "c"], "a", "c"), ["b", "a", "c"])).toBe("reflected");
  expect(reorderProgress(pending(["a", "b", "c"], "c", "b"), ["a", "c", "b"])).toBe("reflected");
});

test("reorderProgress catches a move to the end once the block is last", () => {
  const move = pending(["a", "b", "c"], "b", null);

  expect(reorderProgress(move, ["a", "b", "c"])).toBe("waiting");
  expect(reorderProgress(move, ["a", "c", "b"])).toBe("reflected");
});

test("reorderProgress does not spend the move on another block disappearing", () => {
  const move = pending(["a", "b", "c", "d"], "c", "a");

  // 関係ないブロックが閉じただけなら、動いていなくても順位が揃うことがある。演出しない。
  expect(reorderProgress(move, ["a", "c", "d"])).toBe("shifted");
  // その後に本来の移動が届けば、まだ一度も演出していないので反映として扱う。
  expect(reorderProgress(move, ["c", "a", "d"])).toBe("reflected");
});

test("reorderProgress keeps waiting while the moved block is not in the list", () => {
  // 動かす対象が閉じられたら、動かす先が無い。演出もせず、位置を控え直すこともない。
  expect(reorderProgress(pending(["a", "b", "c"], "b", "a"), ["a", "c"])).toBe("waiting");
});

test("reorderProgress does not take a lost drop target for a finished move", () => {
  const move = pending(["a", "b", "c"], "c", "b");

  // 落とし先が閉じると、意図した位置を隣では決められない。順位が揃っても演出しない。
  expect(reorderProgress(move, ["a", "c"])).toBe("shifted");
});

test("reorderProgress ignores blocks that appeared while waiting", () => {
  const move = pending(["a", "b", "c"], "a", "c");

  // 控えた後に増えたブロックは順位に数えない。
  expect(reorderProgress(move, ["new", "b", "a", "c"])).toBe("reflected");
  expect(reorderProgress(move, ["a", "b", "new", "c"])).toBe("shifted");
});

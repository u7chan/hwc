import { expect, test } from "bun:test";
import {
  EMPTY_SPLIT_VIEW,
  MAX_LEAVES,
  PREVIEW_TAB,
  activatePreviewTab,
  activePanes,
  canDrop,
  clearCurrent,
  dropOnPane,
  focusedLeaf,
  insertDelegatedPane,
  layoutKey,
  leafOfPane,
  moveTab,
  multiSpace,
  normalizeSplitView,
  openPane,
  openPreviewTab,
  openTabs,
  projectPreviewTab,
  parseSplitView,
  readingOrder,
  removePreviewTab,
  removeTab,
  serializeSplitView,
  startSplitView,
  startsPaneDrag,
  successorTab,
  syncSplitView,
  treeTabs,
  type SplitLeaf,
  type SplitNode,
  type SplitView,
} from "./split-view";

let testLeafSeq = 0;
const leaf = (tabs: readonly string[], active: string = tabs[0] ?? ""): SplitLeaf => ({
  kind: "leaf",
  id: `test-${++testLeafSeq}`,
  tabs,
  active,
});
const row = (...children: SplitNode[]): SplitNode => ({ kind: "split", dir: "row", children });
const col = (...children: SplitNode[]): SplitNode => ({ kind: "split", dir: "col", children });
const view = (current: string | null, layout: SplitNode | null): SplitView => ({ current, layout });

// 葉の id は操作のたびに増えるので、遷移の比較では id を落とす。id そのものは
// 別のテストで、同じ葉に留まることを確かめる。
const plainNode = (node: SplitNode | null): SplitNode | null => {
  if (node === null) return null;
  if (node.kind === "leaf") return { kind: "leaf", id: "", tabs: node.tabs, active: node.active };
  return {
    kind: "split",
    dir: node.dir,
    children: node.children.flatMap((child) => {
      const plain = plainNode(child);
      return plain === null ? [] : [plain];
    }),
  };
};
const plainView = (value: SplitView): SplitView => ({
  current: value.current,
  layout: plainNode(value.layout),
});
const expectView = (actual: SplitView, expected: SplitView): void => {
  expect(plainView(actual)).toEqual(plainView(expected));
};

function existsAmong(ids: readonly string[]): (paneId: string) => boolean {
  return (paneId) => ids.includes(paneId);
}

test("the first visit opens what herdr focuses as one pane", () => {
  expectView(startSplitView("w1:p1"), view("w1:p1", leaf(["w1:p1"])));
  expect(startSplitView(null)).toEqual(EMPTY_SPLIT_VIEW);
});

test("the reading order sorts leaves by row, then column", () => {
  const byColumns = row(col(leaf(["a"]), leaf(["b"])), col(leaf(["c"]), leaf(["d"])));
  const byRows = col(row(leaf(["a"]), leaf(["b"])), row(leaf(["c"]), leaf(["d"])));
  // 構造順は木の作り方で変わるが、表示はどちらも行優先。
  expect(treeTabs(byColumns)).toEqual(["a", "b", "c", "d"]);
  expect(readingOrder(byColumns).map((item) => item.active)).toEqual(["a", "c", "b", "d"]);
  expect(readingOrder(byRows).map((item) => item.active)).toEqual(["a", "b", "c", "d"]);
  expect(openTabs(view("a", byColumns))).toEqual(["a", "c", "b", "d"]);
  expect(activePanes(view("a", byColumns))).toEqual(["a", "c", "b", "d"]);
});

test("opening a pane that is not open appends a tab to the focused leaf", () => {
  const first = openPane(EMPTY_SPLIT_VIEW, "w1:p1");
  const second = openPane(first, "w2:p1");
  expectView(second, view("w2:p1", leaf(["w1:p1", "w2:p1"], "w2:p1")));
  expect(openTabs(second)).toEqual(["w1:p1", "w2:p1"]);
});

test("opening with no current leaf uses the first leaf", () => {
  const shown = view(null, row(leaf(["a"], "a"), leaf(["b"], "b")));
  expectView(openPane(shown, "c"), view("c", row(leaf(["a", "c"], "c"), leaf(["b"], "b"))));
});

test("opening a pane already in another leaf focuses that leaf", () => {
  const shown = view("a", row(leaf(["a"], "a"), leaf(["b"], "b")));
  expectView(openPane(shown, "b"), view("b", row(leaf(["a"]), leaf(["b"], "b"))));
});

test("selecting the active tab again does not change the view", () => {
  const shown = view("a", row(leaf(["a"], "a"), leaf(["b"], "b")));
  expect(openPane(shown, "a")).toBe(shown);
});

test("removing a non-active tab keeps the active tab and the selection", () => {
  const shown = view("a", leaf(["a", "b"], "a"));
  expectView(removeTab(shown, "b"), view("a", leaf(["a"], "a")));
});

test("removing the active tab selects the next tab in the same leaf", () => {
  const shown = view("b", leaf(["a", "b", "c"], "b"));
  expectView(removeTab(shown, "b"), view("c", leaf(["a", "c"], "c")));
});

test("removing the last active tab selects the previous tab", () => {
  const shown = view("c", leaf(["a", "b", "c"], "c"));
  expectView(removeTab(shown, "c"), view("b", leaf(["a", "b"], "b")));
});

test("removing a tab from a non-focused leaf moves that leaf's active", () => {
  const shown = view("a", row(leaf(["a"], "a"), leaf(["b", "c"], "b")));
  expectView(removeTab(shown, "b"), view("a", row(leaf(["a"]), leaf(["c"], "c"))));
});

test("a supplied successor is used while the leaf remains", () => {
  const shown = view("b", leaf(["a", "b", "c"], "b"));
  expectView(removeTab(shown, "b", "a"), view("a", leaf(["a", "c"], "a")));
  // 消えた後継は採らず、同じ葉の次のタブへ落とす。
  expectView(removeTab(shown, "b", "z"), view("c", leaf(["a", "c"], "c")));
});

test("removing the current tab of a collapsed leaf selects the next leaf", () => {
  const shown = view("b", row(leaf(["a"], "a"), leaf(["b"], "b"), leaf(["c"], "c")));
  expectView(removeTab(shown, "b"), view("c", row(leaf(["a"]), leaf(["c"]))));
});

test("removing the current tab of the last leaf clears the selection", () => {
  const shown = view("c", row(leaf(["a"], "a"), leaf(["c"], "c")));
  // 後ろに葉が無くなったら current は null。手前の葉へは戻らない。
  expectView(removeTab(shown, "c"), view(null, leaf(["a"])));
});

test("removing the only tab returns to the list", () => {
  expect(removeTab(view("a", leaf(["a"])), "a")).toEqual(EMPTY_SPLIT_VIEW);
});

test("removing a nested leaf collapses only its split", () => {
  const shown = view("a", row(leaf(["a"], "a"), col(leaf(["b"], "b"), leaf(["c"], "c"))));
  expectView(removeTab(shown, "b"), view("a", row(leaf(["a"]), leaf(["c"]))));
});

test("removing a leaf rebuilds instead of nesting the same axis", () => {
  // a の親 col が row[c,d] に畳まれると row の下に row が並ぶ。2 つずつに組み直す。
  const shown = view("a", row(col(leaf(["a"]), row(leaf(["c"]), leaf(["d"]))), leaf(["b"])));
  expect(plainNode(removeTab(shown, "a").layout)).toEqual(
    plainNode(row(col(leaf(["c"]), leaf(["d"])), leaf(["b"]))),
  );
});

test("the successor is the tab after the removed one, then before it", () => {
  const shown = view("b", leaf(["a", "b", "c"], "b"));
  expect(successorTab(shown, "b")).toBe("c");
  expect(successorTab(shown, "c")).toBe("b");
  expect(successorTab(shown, "a")).toBe("b");
  expect(successorTab(view("a", leaf(["a"])), "a")).toBeNull();
  expect(successorTab(shown, "z")).toBeNull();
});

test("going back to the list keeps the cells and the tabs", () => {
  const shown = view("a", leaf(["a"], "a"));
  expectView(clearCurrent(shown), view(null, leaf(["a"], "a")));
});

test("moving a tab inside its own leaf only reorders it", () => {
  const shown = view("a", leaf(["a", "b", "c"], "a"));
  expectView(moveTab(shown, "a", "c", "after"), view("a", leaf(["b", "c", "a"], "a")));
  expectView(moveTab(shown, "c", "a", "before"), view("a", leaf(["c", "a", "b"], "a")));
  // 並びが変わらないときは同じ値を返し、保存と再描画を起こさない。
  expect(moveTab(shown, "a", "b", "before")).toBe(shown);
  expect(moveTab(shown, "a", "a", "after")).toBe(shown);
});

test("a gap drop selects the moved tab even in the same leaf", () => {
  const shown = view("a", leaf(["a", "b"], "a"));
  // タブの上では並べ替えだけで、選択は動かさない。
  expectView(moveTab(shown, "b", "a", "before"), view("a", leaf(["b", "a"], "a")));
  // 隙間への差し込みは、同じ葉でも移したペインを選ぶ。
  expectView(moveTab(shown, "b", "a", "before", true), view("b", leaf(["b", "a"], "b")));
  expectView(moveTab(shown, "a", "a", "after", true), view("a", leaf(["a", "b"], "a")));
});

test("moving a tab to another leaf inserts it at the side and focuses it", () => {
  const shown = view("b", row(leaf(["a", "b"], "b"), leaf(["c"], "c")));
  expectView(
    moveTab(shown, "b", "c", "after"),
    view("b", row(leaf(["a"], "a"), leaf(["c", "b"], "b"))),
  );
  expectView(
    moveTab(shown, "b", "c", "before"),
    view("b", row(leaf(["a"], "a"), leaf(["b", "c"], "b"))),
  );
});

test("moving the last tab of a leaf collapses that leaf", () => {
  const shown = view("b", row(leaf(["a"], "a"), leaf(["b"], "b")));
  expectView(moveTab(shown, "a", "b", "after"), view("a", leaf(["b", "a"], "a")));
});

test("moving a tab from the list inserts it without a source leaf", () => {
  const shown = view("a", leaf(["a"], "a"));
  expectView(moveTab(shown, "c", "a", "before"), view("c", leaf(["c", "a"], "c")));
});

test("the cell center moves a tab to the end and selects it", () => {
  const shown = view("a", leaf(["a", "b"], "a"));
  expectView(dropOnPane(shown, "a", "b", "center"), view("a", leaf(["b", "a"], "a")));
  const other = view("a", row(leaf(["a"], "a"), leaf(["b"], "b")));
  expectView(dropOnPane(other, "a", "b", "center"), view("a", leaf(["b", "a"], "a")));
});

test("an edge drop splits the target leaf and selects the moved pane", () => {
  const shown = view("a", leaf(["a"], "a"));
  expectView(
    dropOnPane(shown, "c", "a", "right"),
    view("c", row(leaf(["a"], "a"), leaf(["c"], "c"))),
  );
  expectView(
    dropOnPane(shown, "c", "a", "bottom"),
    view("c", col(leaf(["a"], "a"), leaf(["c"], "c"))),
  );
});

test("moving a pane to an edge removes it before splitting", () => {
  const shown = view("a", row(leaf(["a"], "a"), leaf(["b"], "b")));
  expectView(
    dropOnPane(shown, "a", "b", "bottom"),
    view("a", col(leaf(["b"], "b"), leaf(["a"], "a"))),
  );
});

test("a pane can split its own leaf when another tab stays behind", () => {
  const shown = view("b", leaf(["a", "b"], "b"));
  expectView(
    dropOnPane(shown, "b", "b", "right"),
    view("b", row(leaf(["a"], "a"), leaf(["b"], "b"))),
  );
  expectView(
    dropOnPane(shown, "b", "b", "top"),
    view("b", col(leaf(["b"], "b"), leaf(["a"], "a"))),
  );
});

test("a sole tab cannot split its own leaf", () => {
  const shown = view("a", leaf(["a"], "a"));
  expect(canDrop(shown, "a", "a", "right")).toBe(false);
  expect(dropOnPane(shown, "a", "a", "right")).toBe(shown);
  expect(canDrop(shown, "a", "a", "center")).toBe(true);
});

test("a split along the parent axis is rejected", () => {
  const shown = view("a", row(col(leaf(["a"], "a"), leaf(["b"], "b")), leaf(["c"], "c")));
  expect(canDrop(shown, "a", "b", "right")).toBe(false);
  expect(canDrop(shown, "a", "b", "top")).toBe(true);
  expect(dropOnPane(shown, "a", "b", "right")).toBe(shown);
});

test("an edge drop requires the target to be a leaf", () => {
  const shown = view("a", row(leaf(["a"], "a"), leaf(["b"], "b")));
  expect(canDrop(shown, "x", "nope", "right")).toBe(false);
  expect(dropOnPane(shown, "x", "nope", "right")).toBe(shown);
});

test("the layout stops at four leaves while a leaf can hold any number of tabs", () => {
  const full = view(
    "a",
    row(col(leaf(["a"], "a"), leaf(["b"], "b")), col(leaf(["c"], "c"), leaf(["d"], "d"))),
  );
  expect(readingOrder(full.layout)).toHaveLength(MAX_LEAVES);
  expect(canDrop(full, "e", "a", "left")).toBe(false);
  expect(dropOnPane(full, "e", "a", "left")).toBe(full);
  // 木の中の移動は枚数が変わらないのでできる。
  expect(canDrop(full, "a", "b", "top")).toBe(true);

  const many = view("x", leaf(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"], "x"));
  expect(openTabs(many)).toHaveLength(10);
  expect(leafOfPane(many.layout, "j")?.tabs).toEqual([
    "a",
    "b",
    "c",
    "d",
    "e",
    "f",
    "g",
    "h",
    "i",
    "j",
  ]);
});

test("a tab missing from the snapshot is dropped and its leaf collapses", () => {
  const shown = view("a", row(leaf(["a"]), col(leaf(["b"]), leaf(["c"]))));
  const next = syncSplitView(shown, existsAmong(["a", "c"]));
  expectView(next, view("a", row(leaf(["a"]), leaf(["c"]))));
});

test("a gone active tab moves the leaf to the next remaining tab", () => {
  const shown = view("b", leaf(["a", "b", "c"], "b"));
  // current は消えた ID として保持し、葉の active だけが次のタブへ移る。
  expectView(syncSplitView(shown, existsAmong(["a", "c"])), view("b", leaf(["a", "c"], "c")));
});

test("a gone current keeps its id and comes back into the first leaf", () => {
  const shown = view("a", row(leaf(["a"], "a"), leaf(["b"], "b")));
  const gone = syncSplitView(shown, existsAmong(["b"]));
  expect(gone.current).toBe("a");
  expect(plainNode(gone.layout)).toEqual(plainNode(leaf(["b"], "b")));
  const back = syncSplitView(gone, existsAmong(["a", "b"]));
  expect(back.current).toBe("a");
  expect(plainNode(back.layout)).toEqual(plainNode(leaf(["b", "a"], "a")));
});

test("restoring keeps current and puts it back with the active tab", () => {
  const restored = normalizeSplitView(
    view("b", row(leaf(["a"], "a"), leaf(["b", "c"], "c"))),
    () => true,
  );
  expectView(restored, view("b", row(leaf(["a"], "a"), leaf(["b", "c"], "b"))));
});

test("restoring drops duplicates across the whole tree", () => {
  const duplicate = view("a", row(leaf(["a", "b"], "a"), leaf(["b", "c"], "b")));
  expect(plainNode(normalizeSplitView(duplicate, () => true).layout)).toEqual(
    plainNode(row(leaf(["a", "b"], "a"), leaf(["c"], "c"))),
  );
});

test("restoring fills a missing active from the same leaf", () => {
  const missing = view(null, leaf(["a", "b", "c"], "z"));
  expect(plainNode(normalizeSplitView(missing, () => true).layout)).toEqual(
    plainNode(leaf(["a", "b", "c"], "a")),
  );
});

test("restoring keeps at most four leaves and re-adds the current tab", () => {
  const five = view("e", row(leaf(["a"]), leaf(["b"]), leaf(["c"]), leaf(["d"]), leaf(["e"])));
  const next = normalizeSplitView(five, () => true);
  expect(readingOrder(next.layout).map((item) => item.tabs)).toEqual([
    ["a", "e"],
    ["c"],
    ["b"],
    ["d"],
  ]);
  expect(next.current).toBe("e");
  expect(leafOfPane(next.layout, "e")?.active).toBe("e");
});

test("restoring with no current keeps all leaves unfocused", () => {
  const next = normalizeSplitView(view(null, row(leaf(["a"]), leaf(["b"]))), () => true);
  expectView(next, view(null, row(leaf(["a"]), leaf(["b"]))));
});

test("restoring creates a leaf for a current pane missing from the tree", () => {
  const next = normalizeSplitView(view("a", null), () => true);
  expectView(next, view("a", leaf(["a"])));
});

test("restoring a gone current keeps the id and drops the pane from the tree", () => {
  const next = normalizeSplitView(view("z", leaf(["z", "a"], "z")), existsAmong(["a"]));
  expectView(next, view("z", leaf(["a"], "a")));
});

test("saving and restoring keeps the cells and the focus", () => {
  const shown = view("b", row(leaf(["a"], "a"), col(leaf(["b", "c"], "b"), leaf(["d"], "d"))));
  expect(parseSplitView(serializeSplitView(shown))).toEqual(shown);
});

test("a saved split with three children is rebuilt", () => {
  const restored = parseSplitView(
    '{"current":"a","layout":{"kind":"split","dir":"row","children":[{"kind":"leaf","tabs":["a"],"active":"a"},{"kind":"leaf","tabs":["b"],"active":"b"},{"kind":"leaf","tabs":["c"],"active":"c"}]}}',
  );
  expect(plainNode(restored.layout)).toEqual(
    plainNode(row(col(leaf(["a"]), leaf(["b"])), leaf(["c"]))),
  );
});

test("a broken saved value starts empty", () => {
  expect(parseSplitView(null)).toEqual(EMPTY_SPLIT_VIEW);
  expect(parseSplitView("{")).toEqual(EMPTY_SPLIT_VIEW);
  expect(parseSplitView("[]")).toEqual(EMPTY_SPLIT_VIEW);
  expect(parseSplitView('{"current":3,"layout":{}}')).toEqual(EMPTY_SPLIT_VIEW);
});

test("the old leaf form is not read; only current survives", () => {
  const restored = parseSplitView(
    '{"openTabs":["a","b"],"recent":["b","a"],"current":"b","layout":{"kind":"leaf","pane":"b"}}',
  );
  expectView(restored, view("b", null));
  expectView(
    normalizeSplitView(restored, () => true),
    view("b", leaf(["b"])),
  );
});

test("the old split form is not read; only current survives", () => {
  const restored = parseSplitView(
    '{"openTabs":["a","b"],"current":"a","layout":{"kind":"split","dir":"row","children":[{"kind":"leaf","pane":"a"},{"kind":"leaf","pane":"b"}]}}',
  );
  expectView(restored, view("a", null));
  expectView(
    normalizeSplitView(restored, () => true),
    view("a", leaf(["a"])),
  );
});

test("restoring drops an invalid child but keeps the other leaf", () => {
  const restored = parseSplitView(
    '{"current":"a","layout":{"kind":"split","dir":"row","children":[{"kind":"leaf","tabs":["a"],"active":"a"},"bad"]}}',
  );
  expect(plainNode(restored.layout)).toEqual(plainNode(leaf(["a"])));
});

test("a new save ignores the old openTabs and recent keys", () => {
  const parsed = parseSplitView(
    '{"openTabs":["a"],"recent":["a"],"current":"a","layout":{"kind":"leaf","tabs":["a"],"active":"a"}}',
  );
  expectView(parsed, view("a", leaf(["a"])));
  const saved = JSON.parse(serializeSplitView(parsed)) as {
    current: string;
    layout: SplitNode;
    openTabs?: unknown;
    recent?: unknown;
  };
  expect(Object.keys(saved).sort()).toEqual(["current", "layout"]);
  expect(saved.current).toBe("a");
  expect(plainNode(saved.layout)).toEqual(plainNode(leaf(["a"])));
  expect(typeof (saved.layout as SplitLeaf).id).toBe("string");
  expect(saved.openTabs).toBeUndefined();
  expect(saved.recent).toBeUndefined();
});

test("a delegated pane grows right, then below, then becomes a tab", () => {
  const first = view("a", leaf(["a"], "a"));
  const two = insertDelegatedPane(first, "b", "a");
  expect(plainNode(two.layout)).toEqual(plainNode(row(leaf(["a"], "a"), leaf(["b"], "b"))));
  expect(two.current).toBe("a");

  const three = insertDelegatedPane(two, "c", "a");
  expect(plainNode(three.layout)).toEqual(
    plainNode(row(col(leaf(["a"], "a"), leaf(["c"], "c")), leaf(["b"], "b"))),
  );
  expect(three.current).toBe("a");

  const four = insertDelegatedPane(three, "d", "a");
  // フォーカス中の a を割る。親が col なので右へ分け、row(a, d) が左列に入る。
  expect(plainNode(four.layout)).toEqual(
    plainNode(
      row(col(row(leaf(["a"], "a"), leaf(["d"], "d")), leaf(["c"], "c")), leaf(["b"], "b")),
    ),
  );
  expect(four.current).toBe("a");

  const five = insertDelegatedPane(four, "e", "a");
  expect(leafOfPane(five.layout, "e")?.tabs).toEqual(["a", "e"]);
  expect(five.current).toBe("a");
});

test("a delegated pane already in a leaf does not move", () => {
  const shown = view("a", row(leaf(["a"], "a"), leaf(["b"], "b")));
  expect(insertDelegatedPane(shown, "b", "a")).toBe(shown);
});

test("a delegated pane targets the leaf that contains its Herdr tab", () => {
  const shown = view("a", row(leaf(["a", "c"], "a"), leaf(["b"], "b")));
  // c は active ではないが同じ葉にある。その葉（先頭）を割る。
  const next = insertDelegatedPane(shown, "d", "c");
  expect(readingOrder(next.layout).map((item) => item.tabs)).toEqual([["a", "c"], ["b"], ["d"]]);
});

test("multiSpace is true only when the tabs span spaces", () => {
  expect(multiSpace(["w1", "w2"])).toBe(true);
  expect(multiSpace(["w1", "w1"])).toBe(false);
});

test("the layout key changes with tab order but not with active", () => {
  const base = leaf(["a", "b"], "a");
  const a = view("a", base);
  const b = view("b", { ...base, active: "b" });
  const moved = view("a", { ...base, tabs: ["b", "a"] });
  expect(layoutKey(a.layout)).toBe(layoutKey(b.layout));
  expect(layoutKey(a.layout)).not.toBe(layoutKey(moved.layout));
  expect(layoutKey(null)).toBe("null");
});

test("a leaf keeps its id while tabs and active change", () => {
  const shown = view("b", leaf(["a", "b", "c"], "b"));
  const id = leafOfPane(shown.layout, "b")?.id;
  expect(id).toBeTruthy();
  // active を外しても、同じ葉に残るタブの id は変わらない。
  expect(leafOfPane(removeTab(shown, "b").layout, "c")?.id).toBe(id);
  // タブの追加・並べ替え・中央への移動でも id は変わらない。
  expect(leafOfPane(openPane(shown, "d").layout, "a")?.id).toBe(id);
  expect(leafOfPane(moveTab(shown, "b", "a", "before").layout, "a")?.id).toBe(id);
  expect(leafOfPane(dropOnPane(shown, "b", "a", "center").layout, "a")?.id).toBe(id);
});

test("removing the first tab keeps the leaf id", () => {
  const shown = view("b", leaf(["a", "b"], "b"));
  const id = leafOfPane(shown.layout, "a")?.id;
  // 先頭のタブはセルの目印ではなくなるが、葉そのものは残る。
  expect(leafOfPane(removeTab(shown, "a").layout, "b")?.id).toBe(id);
});

test("collapsing a leaf keeps the other leaf's id", () => {
  const shown = view("a", row(leaf(["a"]), leaf(["b"])));
  const id = leafOfPane(shown.layout, "b")?.id;
  const next = removeTab(shown, "a");
  expect(readingOrder(next.layout)).toHaveLength(1);
  expect(leafOfPane(next.layout, "b")?.id).toBe(id);
});

test("splitting gives the new leaf a new id and keeps the host id", () => {
  const shown = view("a", leaf(["a", "b"]));
  const hostId = leafOfPane(shown.layout, "a")?.id;
  const next = dropOnPane(shown, "b", "a", "right");
  expect(readingOrder(next.layout)).toHaveLength(2);
  expect(leafOfPane(next.layout, "a")?.id).toBe(hostId);
  expect(leafOfPane(next.layout, "b")?.id).not.toBe(hostId);
});

test("restoring gives idless and duplicate leaf ids unique values", () => {
  const idless = parseSplitView(
    '{"current":"a","layout":{"kind":"leaf","tabs":["a"],"active":"a"}}',
  );
  const id = leafOfPane(idless.layout, "a")?.id;
  expect(typeof id).toBe("string");
  expect(id).not.toBe("");

  const duplicate = view(
    "a",
    row(
      { kind: "leaf", id: "same", tabs: ["a"], active: "a" },
      { kind: "leaf", id: "same", tabs: ["b"], active: "b" },
    ),
  );
  const ids = readingOrder(normalizeSplitView(duplicate, () => true).layout).map((item) => item.id);
  expect(new Set(ids).size).toBe(2);
  expect(ids.every((value) => value !== "")).toBe(true);
});

test("parsing keeps saved ids and serialization roundtrips them", () => {
  const parsed = parseSplitView(
    '{"current":"a","layout":{"kind":"leaf","id":"saved-1","tabs":["a"],"active":"a"}}',
  );
  expect(leafOfPane(parsed.layout, "a")?.id).toBe("saved-1");
  const shown = view("a", row(leaf(["a"]), leaf(["b"])));
  expect(parseSplitView(serializeSplitView(shown))).toEqual(shown);
});

test("the focused leaf follows current, then falls back to the first leaf", () => {
  const layout = row(leaf(["a"], "a"), leaf(["b"], "b"));
  expect(focusedLeaf(view("b", layout))?.active).toBe("b");
  expect(focusedLeaf(view("z", layout))?.active).toBe("a");
  expect(focusedLeaf(view(null, layout))?.active).toBe("a");
  expect(focusedLeaf(EMPTY_SPLIT_VIEW)).toBeNull();
});

test("a list drag on touch starts only toward the cell", () => {
  // 移動量が足りない間はクリックとして扱う。
  expect(startsPaneDrag("mouse", false, 5, 0)).toBe(false);
  // マウスは向きを問わず、少し動けば始める。
  expect(startsPaneDrag("mouse", true, -10, 0)).toBe(true);
  // 触れる画面の一覧は、縦の動きをスクロールに譲る。
  expect(startsPaneDrag("touch", true, 2, 10)).toBe(false);
  expect(startsPaneDrag("touch", true, 10, 10)).toBe(false);
  // セルの方（右）へ向かう横の動きだけが開始になる。
  expect(startsPaneDrag("touch", true, -10, 2)).toBe(false);
  expect(startsPaneDrag("touch", true, 10, 2)).toBe(true);
  // 一覧以外（タブ・セルの見出し）は縦の移動でも始められる。
  expect(startsPaneDrag("touch", false, 0, 10)).toBe(true);
});

test("the preview opens at the end of its pane's leaf and stays a tab there", () => {
  const shown = openPreviewTab(view("a", leaf(["a"], "a")), "a");
  expect(plainNode(shown.layout)).toEqual(plainNode(leaf(["a", PREVIEW_TAB], PREVIEW_TAB)));
  expect(shown.current).toBe("a");
  // もう一度開いても、置いた葉を動かさずに選び直す。
  expect(plainNode(openPreviewTab(shown, "a").layout)).toEqual(plainNode(shown.layout));
});

test("the preview stays where it was split when opened from another pane", () => {
  const layout = row(leaf(["a"], "a"), leaf(["b", PREVIEW_TAB], PREVIEW_TAB));
  const next = openPreviewTab(view("a", layout), "a");
  expect(plainNode(next.layout)).toEqual(plainNode(layout));
  expect(next.current).toBe("a");
  expect(leafOfPane(next.layout, "a")?.active).toBe("a");
  expect(leafOfPane(next.layout, PREVIEW_TAB)?.active).toBe(PREVIEW_TAB);
});

test("a narrow screen moves the preview into the pane's leaf", () => {
  const layout = row(leaf(["a"], "a"), leaf(["b", PREVIEW_TAB], PREVIEW_TAB));
  const next = openPreviewTab(view("a", layout), "a", true);
  expect(plainNode(next.layout)).toEqual(
    plainNode(row(leaf(["a", PREVIEW_TAB], PREVIEW_TAB), leaf(["b"]))),
  );
  expect(next.current).toBe("a");
});

test("selecting the preview moves current into its leaf only when a pane is there", () => {
  const split = row(leaf(["a", PREVIEW_TAB], "a"), leaf(["b"], "b"));
  const next = activatePreviewTab(view("b", split));
  expect(leafOfPane(next.layout, PREVIEW_TAB)?.active).toBe(PREVIEW_TAB);
  expect(next.current).toBe("a");
  // プレビューだけの葉にはペインが無いので、current は他の葉のまま。
  const alone = activatePreviewTab(
    view("b", row(leaf([PREVIEW_TAB], PREVIEW_TAB), leaf(["b"], "b"))),
  );
  expect(alone.current).toBe("b");
  expect(leafOfPane(alone.layout, PREVIEW_TAB)?.active).toBe(PREVIEW_TAB);
});

test("closing the preview keeps the pane's leaf and its active tab", () => {
  const shown = view("a", leaf(["a", PREVIEW_TAB], PREVIEW_TAB));
  const next = removePreviewTab(shown);
  expect(plainNode(next.layout)).toEqual(plainNode(leaf(["a"], "a")));
  expect(next.current).toBe("a");
});

test("closing a preview-only leaf collapses it and leaves current elsewhere", () => {
  const shown = view("a", row(leaf(["a"], "a"), leaf([PREVIEW_TAB], PREVIEW_TAB)));
  const next = removePreviewTab(shown);
  expect(plainNode(next.layout)).toEqual(plainNode(leaf(["a"], "a")));
  expect(next.current).toBe("a");
});

test("the preview tab can be dragged to a new leaf", () => {
  const shown = openPreviewTab(view("a", leaf(["a"], "a")), "a");
  const next = dropOnPane(shown, PREVIEW_TAB, "a", "right");
  expect(plainNode(next.layout)).toEqual(
    plainNode(row(leaf(["a"], "a"), leaf([PREVIEW_TAB], PREVIEW_TAB))),
  );
  // 分割の直後はプレビューが current になるので、App が元のペインへ戻す。
  expect(next.current).toBe(PREVIEW_TAB);
});

test("the preview tab can receive a pane at an edge or in the center", () => {
  const shown = view("a", row(leaf(["a"], "a"), leaf(["b", PREVIEW_TAB], "b")));
  const split = dropOnPane(shown, "a", PREVIEW_TAB, "right");
  expect(plainNode(split.layout)).toEqual(
    plainNode(row(leaf(["b", PREVIEW_TAB], "b"), leaf(["a"], "a"))),
  );
  const center = dropOnPane(shown, "a", PREVIEW_TAB, "center");
  expect(plainNode(center.layout)).toEqual(plainNode(leaf(["b", PREVIEW_TAB, "a"], "a")));
});

test("activePanes skips the preview tab", () => {
  const shown = view("a", row(leaf(["a", PREVIEW_TAB], PREVIEW_TAB), leaf(["b"], "b")));
  expect(activePanes(shown)).toEqual(["b"]);
  expect(openTabs(shown)).toEqual(["a", PREVIEW_TAB, "b"]);
});

test("a restored preview tab is kept only while the caller knows it", () => {
  const saved = parseSplitView(
    `{"current":"a","layout":{"kind":"leaf","tabs":["a","${PREVIEW_TAB}"],"active":"${PREVIEW_TAB}"}}`,
  );
  expect(leafOfPane(saved.layout, PREVIEW_TAB)).not.toBeNull();
  expect(plainNode(normalizeSplitView(saved, () => true).layout)).toEqual(
    plainNode(leaf(["a", PREVIEW_TAB], PREVIEW_TAB)),
  );
  expect(plainNode(normalizeSplitView(saved, (id) => id !== PREVIEW_TAB).layout)).toEqual(
    plainNode(leaf(["a"], "a")),
  );
});

test("current keeps a preview selected in its leaf", () => {
  const shown = view("a", leaf(["a", PREVIEW_TAB], PREVIEW_TAB));
  expect(plainNode(normalizeSplitView(shown, () => true).layout)).toEqual(
    plainNode(leaf(["a", PREVIEW_TAB], PREVIEW_TAB)),
  );
});

test("the close confirmation successor skips the preview", () => {
  expect(successorTab(view("a", leaf(["a", PREVIEW_TAB], "a")), "a")).toBeNull();
  expect(successorTab(view("a", leaf(["a", "b", PREVIEW_TAB], "a")), "a")).toBe("b");
});

test("removing the current pane does not make the preview current", () => {
  const next = removeTab(view("a", leaf(["a", PREVIEW_TAB], "a")), "a");
  expect(plainNode(next.layout)).toEqual(plainNode(leaf([PREVIEW_TAB], PREVIEW_TAB)));
  expect(next.current).toBeNull();
});

test("a detached preview is projected into the target pane's leaf", () => {
  const host = leaf(["a", "b"], "b");
  const projected = projectPreviewTab(host, "a", true);
  expect(projected.id).toBe(host.id);
  expect(plainNode(projected)).toEqual(plainNode(leaf(["a", "b", PREVIEW_TAB], PREVIEW_TAB)));
  expect(projectPreviewTab(host, "a", false).active).toBe("b");
  // 対象ペインが別の葉にあるときと、その葉に既にプレビューがあるときは投影しない。
  expect(projectPreviewTab(host, "c", true)).toBe(host);
  expect(projectPreviewTab(leaf(["a", PREVIEW_TAB], "a"), "a", true).active).toBe("a");
});

test("removing the current pane with a preview selected picks the same-leaf pane", () => {
  const shown = view("a", leaf(["a", "b", PREVIEW_TAB], PREVIEW_TAB));
  const next = removeTab(shown, "a");
  expect(plainNode(next.layout)).toEqual(plainNode(leaf(["b", PREVIEW_TAB], "b")));
  expect(next.current).toBe("b");
});

test("a close-confirmation successor wins over the next pane when preview is selected", () => {
  const shown = view("a", leaf(["a", "b", "c", PREVIEW_TAB], PREVIEW_TAB));
  const next = removeTab(shown, "a", "c");
  expect(plainNode(next.layout)).toEqual(plainNode(leaf(["b", "c", PREVIEW_TAB], "c")));
  expect(next.current).toBe("c");
});

test("removing the current pane with a preview selected and only the preview left", () => {
  const shown = view("a", leaf(["a", PREVIEW_TAB], PREVIEW_TAB));
  const next = removeTab(shown, "a");
  expect(plainNode(next.layout)).toEqual(plainNode(leaf([PREVIEW_TAB], PREVIEW_TAB)));
  expect(next.current).toBeNull();
});

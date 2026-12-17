import { expect, test } from "bun:test";
import { createPaneScrollStore } from "./pane-scroll-store";

test("each pane keeps its own scroll position", () => {
  const store = createPaneScrollStore();
  expect(store.get("w1:p1")).toBeNull();

  store.set("w1:p1", { pinned: false, top: 320 });
  store.set("w1:p2", { pinned: true, top: 0 });

  expect(store.get("w1:p1")).toEqual({ pinned: false, top: 320 });
  expect(store.get("w1:p2")).toEqual({ pinned: true, top: 0 });

  store.set("w1:p1", { pinned: false, top: 640 });
  expect(store.get("w1:p1")).toEqual({ pinned: false, top: 640 });
});

test("pruning drops only the panes that are gone", () => {
  const store = createPaneScrollStore();
  store.set("w1:p1", { pinned: false, top: 320 });
  store.set("w1:p2", { pinned: false, top: 640 });

  store.prune((paneId) => paneId === "w1:p1");

  expect(store.get("w1:p1")).toEqual({ pinned: false, top: 320 });
  expect(store.get("w1:p2")).toBeNull();
});

// 会話のスクロール位置は PaneDetail の外に置く。ペインを切り替えると PaneDetail は
// 作り直され、戻るたびに底へ飛ぶため。内容や幅で位置の意味が変わるので localStorage には
// 残さず、開いている間だけ覚える。

export type PaneScroll = {
  // 最新に追従しているか。追従中は位置を持たず、戻ったときも最新を見せる。
  pinned: boolean;
  // 追従していない間の scrollTop。戻ったときの内容が短ければ、その場で底に収まる。
  top: number;
};

export type PaneScrollStore = {
  get: (paneId: string) => PaneScroll | null;
  set: (paneId: string, scroll: PaneScroll) => void;
  prune: (isAlive: (paneId: string) => boolean) => void;
};

export function createPaneScrollStore(): PaneScrollStore {
  const panes = new Map<string, PaneScroll>();
  return {
    get: (paneId) => panes.get(paneId) ?? null,
    set: (paneId, scroll) => {
      panes.set(paneId, scroll);
    },
    prune: (isAlive) => {
      for (const paneId of panes.keys()) {
        if (!isAlive(paneId)) panes.delete(paneId);
      }
    },
  };
}

export const paneScrollStore = createPaneScrollStore();

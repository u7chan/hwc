import { useEffect, useRef, useState } from "preact/hooks";
import type { AppState } from "../../../server/herdr/state";
import { fileTreeStore } from "../../file-tree-store";
import { focusAgent } from "../../requests/panes";
import { pendingReadAfter, shouldFocusOnLeave } from "../../scope";
import { findPane } from "../../select";
import { revealPane, revealPaneGroups } from "../../selection";

export type UsePaneSelection = {
  // 選択の変更は必ずここを通す。既読の保留の判定は scope.ts が持つ。
  moveTo: (paneId: string | null, opened?: boolean, expanded?: ReadonlySet<string>) => void;
  select: (paneId: string) => void;
  selectFromList: (paneId: string) => void;
  selectFromTab: (paneId: string) => void;
  openActivePane: (paneId: string) => void;
  back: () => void;
  // 応答で受け取った新ペイン。スナップショットに現れてから開く。
  pendingSelect: string | null;
  setPendingSelect: (paneId: string | null) => void;
};

type PaneSelectionOptions = {
  state: AppState | null;
  expanded: ReadonlySet<string>;
  showPane: (paneId: string, expanded?: ReadonlySet<string>) => void;
  clearCurrent: (expanded?: ReadonlySet<string>) => void;
  rememberOpen: (groupIds: readonly string[], open: boolean) => void;
  // 帯から移った目印は、次の選択で消す。
  clearReveal: () => void;
  closeSettings: () => void;
  // ドラッグが成立した後の click で選択を動かさない。
  consumeDraggedClick: () => boolean;
};

// 一覧・ツリー・タブ・帯からの選択を 1 つにまとめる。既読は Herdr の seen を進めて消し、
// 失敗しても通知しない。次にその行を開いて離れたときにもう一度送られるので、ここで
// 知らせても利用者にできることが無い。
export function usePaneSelection(options: PaneSelectionOptions): UsePaneSelection {
  const {
    state,
    expanded,
    showPane,
    clearCurrent,
    rememberOpen,
    clearReveal,
    closeSettings,
    consumeDraggedClick,
  } = options;
  // 既読の保留。アクティブ一覧で開いたペインだけが入り、選択が離れた時点で判定する。
  // 保留は state にしない（再描画しない）。
  const pendingRead = useRef<string | null>(null);
  const [pendingSelect, setPendingSelect] = useState<string | null>(null);

  const focusPane = (paneId: string) => {
    focusAgent(paneId).catch(() => {
      // best-effort。選択は既に成立している。
    });
  };

  const moveTo = (
    paneId: string | null,
    opened = false,
    explicitExpanded?: ReadonlySet<string>,
  ) => {
    // 帯から移った目印は、次の選択で消す。帯の移動自身は、この後に新しい目印を置く。
    if (explicitExpanded === undefined) clearReveal();
    const pending = pendingRead.current;
    if (pending !== null) {
      const status = state === null ? null : (findPane(state, pending)?.agentStatus ?? null);
      if (shouldFocusOnLeave(pending, paneId, status)) focusPane(pending);
    }
    pendingRead.current = pendingReadAfter(pending, paneId, opened);
    setPendingSelect(null);
    if (paneId === null) {
      clearCurrent(explicitExpanded);
      closeSettings();
      return;
    }
    // 明示的な移動。畳んでいた記憶より優先して場所を開き、次に開いたときも開いておく。
    let nextExpanded = explicitExpanded;
    if (nextExpanded === undefined && state !== null) {
      const revealed = revealPane(state, paneId, expanded);
      if (revealed.size !== expanded.size) {
        nextExpanded = revealed;
        rememberOpen(revealPaneGroups(state, paneId), true);
      }
    }
    showPane(paneId, nextExpanded);
    closeSettings();
  };

  // 保留を作るのはアクティブ一覧の行だけ。ツリー・詳細のタブバー・復元では作らない。
  const openActivePane = (paneId: string) => {
    if (consumeDraggedClick()) return;
    fileTreeStore.clearPreview(paneId);
    moveTo(paneId, true);
  };

  const select = (paneId: string) => moveTo(paneId);

  // 一覧のツリーの行。タップは開くだけで、ドラッグの後は開かない。
  const selectFromList = (paneId: string) => {
    if (consumeDraggedClick()) return;
    // 開いているペインでも、ファイルのプレビューを閉じて会話へ戻す。
    fileTreeStore.clearPreview(paneId);
    select(paneId);
  };

  const selectFromTab = (paneId: string) => {
    if (consumeDraggedClick()) return;
    select(paneId);
  };

  const back = () => moveTo(null);

  // 新ペインがスナップショットに現れたら開く。応答の前に SSE が届いていれば、ここで 1 度だけ動く。
  useEffect(() => {
    if (pendingSelect === null || state === null) return;
    if (findPane(state, pendingSelect) === null) return;
    moveTo(pendingSelect);
  }, [state, pendingSelect, expanded]);

  return {
    moveTo,
    select,
    selectFromList,
    selectFromTab,
    openActivePane,
    back,
    pendingSelect,
    setPendingSelect,
  };
}

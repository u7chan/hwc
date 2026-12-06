import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ChatFile } from "../../../server/chat/contract";
import type { AppState } from "../../../server/herdr/state";
import { findPane } from "../../select";
import { writeSplitView } from "../../selection";
import {
  EMPTY_SPLIT_VIEW,
  PREVIEW_TAB,
  activatePreviewTab,
  clearCurrent as clearSplitCurrent,
  dropOnPane,
  isPreviewTab,
  layoutKey,
  leafOfPane,
  moveTab,
  openPane,
  openPreviewTab,
  readingOrder,
  removePreviewTab,
  removeTab as removeSplitTab,
  syncSplitView,
  type SplitView,
} from "../../split-view";
import { defaultView } from "../default-view";
import type { DropTarget, PreviewTarget, View } from "../types";
import { useFlipLayout } from "../use-flip-layout";
import { usePreview } from "../use-preview";

const NO_GROUPS: ReadonlySet<string> = new Set();

export type UseSplitLayout = {
  split: SplitView;
  expanded: ReadonlySet<string>;
  // SSE の購読とドラッグの購読は 1 度しか張らないので、最新の木を ref から読む。
  splitRef: RefObject<SplitView>;
  showPane: (paneId: string, expanded?: ReadonlySet<string>) => void;
  clearCurrent: (expanded?: ReadonlySet<string>) => void;
  showSplit: (split: SplitView) => void;
  setExpanded: (expanded: ReadonlySet<string>) => void;
  removeTab: (paneId: string, successor?: string | null) => void;
  dropPane: (paneId: string, target: DropTarget) => void;
  preview: PreviewTarget | null;
  previewDetached: boolean;
  narrowPreviewShown: boolean;
  openPreview: (paneId: string, file: ChatFile) => void;
  showPreview: () => void;
  closePreview: () => void;
};

type SplitLayoutOptions = {
  state: AppState | null;
  wide: boolean;
  openGroups: RefObject<ReadonlyMap<string, boolean> | null>;
};

// タブ・木・選択・プレビューのタブを 1 つのキーに保存し、木の形とタブの並びが変わった
// ときだけ、変わったセルとタブを前の位置から滑らせる。開閉は 1 度しか張らない購読から読む。
export function useSplitLayout(options: SplitLayoutOptions): UseSplitLayout {
  const { state, wide, openGroups } = options;
  // 利用者が選んだ・開いた結果だけを持つ。まだ触っていない間はスナップショットから導く。
  const [view, setView] = useState<View | null>(null);
  // 開き方の初期値は最初のスナップショットで決め、以後の focus 移動には追従しない
  // （読んでいる途中で勝手に別のペインへ切り替えない）。開閉も 1 度しか張らない購読から読む。
  const initialView = useRef<View | null>(null);
  const splitRef = useRef<SplitView>(EMPTY_SPLIT_VIEW);
  const expandedRef = useRef<ReadonlySet<string>>(NO_GROUPS);
  // プレビューの中身だけを hook が持つ。葉のどこに出すかは分割ビューの PREVIEW_TAB。
  const { preview, open: openPreviewFile, close: closePreviewFile } = usePreview({ state });
  const [narrowPreviewShown, setNarrowPreviewShown] = useState(false);

  // 選んだペインがスナップショットから消えても id は残す（戻ってきたとき同じペインを
  // 開ける）。タブとセルはスナップショットに合わせて落とす。
  const rememberedView =
    view ??
    (state === null ? null : (initialView.current ??= defaultView(state, openGroups.current)));
  const exists = (paneId: string) =>
    isPreviewTab(paneId) || (state !== null && findPane(state, paneId) !== null);
  const split: SplitView =
    state === null || rememberedView === null
      ? (rememberedView?.split ?? EMPTY_SPLIT_VIEW)
      : syncSplitView(rememberedView.split, exists);
  const expanded = rememberedView === null ? NO_GROUPS : rememberedView.expanded;
  expandedRef.current = expanded;
  splitRef.current = split;

  // 同じ内容を書き直さない。保存は選択（current / active）も含める。
  const persistKey = JSON.stringify(split);
  useEffect(() => {
    if (state === null) return;
    writeSplitView(split);
  }, [persistKey]);
  const captureFlip = useFlipLayout(layoutKey(split.layout));

  const previewLeaf = leafOfPane(split.layout, PREVIEW_TAB);
  const previewInTree = previewLeaf !== null;
  const previewShown = previewLeaf?.active === PREVIEW_TAB;
  const previewPaneOpen = preview !== null && leafOfPane(split.layout, preview.paneId) !== null;
  const projectedBase =
    leafOfPane(split.layout, split.current ?? "") ?? readingOrder(split.layout)[0] ?? null;
  const previewDetached =
    previewLeaf !== null && projectedBase !== null && previewLeaf.id !== projectedBase.id;

  // 狭い画面へ縮んだときは、広い画面で選んでいたプレビューの表示を引き継ぐ。
  useLayoutEffect(() => {
    if (wide) return;
    setNarrowPreviewShown(previewShown);
  }, [wide, previewShown]);

  // プレビューだけが残ったときは、中身とタブの両方を片付ける。対象のペインが
  // 閉じた（スナップショットから消えた）ときと、タブから外したときの両方を通る。
  useEffect(() => {
    if (preview === null) {
      if (!previewInTree) return;
      setView({ split: removePreviewTab(splitRef.current), expanded: expandedRef.current });
      return;
    }
    if (previewPaneOpen) return;
    closePreviewFile();
    setView({ split: removePreviewTab(splitRef.current), expanded: expandedRef.current });
  }, [preview, previewInTree, previewPaneOpen]);

  const showPane = (paneId: string, nextExpanded?: ReadonlySet<string>) => {
    // 狭い画面で別のペインを選んだら、投影していたプレビューではなくそのペインを出す。
    if (!wide) setNarrowPreviewShown(false);
    setView({ split: openPane(split, paneId), expanded: nextExpanded ?? expanded });
  };

  const clearCurrent = (nextExpanded?: ReadonlySet<string>) => {
    if (!wide) setNarrowPreviewShown(false);
    setView({ split: clearSplitCurrent(split), expanded: nextExpanded ?? expanded });
  };

  const showSplit = (next: SplitView) => setView({ split: next, expanded: expandedRef.current });

  const setExpanded = (next: ReadonlySet<string>) => setView({ split, expanded: next });

  const removeTab = (paneId: string, successor?: string | null) => {
    // 縮み終わってからタブ順が変わる。残ったタブをその位置から滑らせる。
    captureFlip();
    setView({
      split: removeSplitTab(splitRef.current, paneId, successor),
      expanded: expandedRef.current,
    });
  };

  const dropPane = (paneId: string, target: DropTarget) => {
    // タブ列への差し込みは移動、セルは端なら分割、中央なら末尾への移動。
    const next =
      target.kind === "tab"
        ? moveTab(split, paneId, target.pane, target.side, target.gap)
        : dropOnPane(split, paneId, target.pane, target.zone);
    if (next === split) return;
    // current はペインの ID。プレビューを動かしたときは、選んでいたペインを保つ。
    const current = isPreviewTab(paneId) ? split.current : next.current;
    captureFlip();
    setView({ split: { ...next, current }, expanded });
  };

  // 広い画面は利用者が置いた葉を保ち、狭い画面は対象ペインの葉へ寄せる。
  const openPreview = (paneId: string, file: ChatFile) => {
    openPreviewFile(paneId, file);
    setNarrowPreviewShown(true);
    setView({ split: openPreviewTab(split, paneId, !wide), expanded });
  };

  const showPreview = () => {
    if (preview === null) return;
    setNarrowPreviewShown(true);
    // 狭い画面で別の葉のプレビューを投影しているときは、投影側の表示だけを切り替える。
    // 広い画面の current を動かすと、対象ペインのセルから別のセルへ移ってしまう。
    if (!wide && previewDetached) return;
    setView({ split: activatePreviewTab(split), expanded });
  };

  const closePreview = () => {
    closePreviewFile();
    setNarrowPreviewShown(false);
    setView({ split: removePreviewTab(split), expanded });
  };

  return {
    split,
    expanded,
    splitRef,
    showPane,
    clearCurrent,
    showSplit,
    setExpanded,
    removeTab,
    dropPane,
    preview,
    previewDetached,
    narrowPreviewShown,
    openPreview,
    showPreview,
    closePreview,
  };
}

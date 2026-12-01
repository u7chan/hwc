import type { PaneClient, PaneOutput } from "./herdr/panes";

export type DetectionScreen = () => Promise<PaneOutput>;

// 1 回の判定ぶんの検出画面。最初に呼ばれたときに 1 度だけ読み、同じ判定の承認・信頼確認・
// 質問へ使い回す。判定のたびに作り直す。要求をまたいだり、送信の直前の再判定へ持ち越したり
// すると、読んだ後に開いたダイアログを見逃す。
export function detectionScreen(panes: Pick<PaneClient, "read">, paneId: string): DetectionScreen {
  let screen: Promise<PaneOutput> | undefined;
  return () => (screen ??= panes.read({ paneId, source: "detection" }));
}

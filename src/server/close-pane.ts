import { type PaneCloseAction, paneCloseAction } from "../shared/pane-close";
import { createAgentExit } from "./exit-agent";
import type { PaneClient } from "./herdr/panes";
import type { StateStore } from "./herdr/state";

export function createPaneCloser(
  store: StateStore,
  panes: Pick<PaneClient, "close" | "exit" | "sendKeys">,
) {
  let pending: Promise<unknown> = Promise.resolve();
  const confirmExit = createAgentExit({ store, panes });

  return async (paneId: string, action: PaneCloseAction) => {
    // 同時に届いた close が同じ枚数を見て、最後の 1 枚まで削除しないようにする。
    const result = pending.then(async () => {
      const state = await store.refresh();
      const allowed = paneCloseAction(state, paneId);
      if (allowed === null) return "missing";
      if (allowed !== action) return "changed";
      await panes[action]({ paneId });
      return "done";
    });
    pending = result.catch(() => {});
    const outcome = await result;
    // 終了の確認は秒単位で待つ。枚数の検査は送信前に済んでいるので、ほかの close を塞がない。
    if (outcome === "done" && action === "exit") await confirmExit(paneId);
    return outcome;
  };
}

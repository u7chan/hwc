import { type PaneCloseAction, paneCloseAction } from "../shared/pane-close";
import { createAgentExit } from "./exit-agent";
import type { PaneClient } from "./herdr/panes";
import { findPane, type StateStore } from "./herdr/state";

export function createPaneCloser(
  store: StateStore,
  panes: Pick<PaneClient, "close" | "exit" | "sendKeys">,
  // 終了要求が受理された時点で、頼んだ相手の種別とともに呼ぶ。確認が失敗しても、あとから終わる場合に備える。
  onExitRequested: (paneId: string, agent: string) => void,
) {
  let pending: Promise<unknown> = Promise.resolve();
  const confirmExit = createAgentExit({ store, panes });

  return async (paneId: string, action: PaneCloseAction) => {
    // 同時に届いた close が同じ枚数を見て、最後の 1 枚まで削除しないようにする。
    const result = pending.then(async () => {
      const state = await store.refresh();
      const allowed = paneCloseAction(state, paneId);
      if (allowed === null) return { outcome: "missing" as const };
      if (allowed !== action) return { outcome: "changed" as const };
      const agent = findPane(state, paneId)?.agent ?? null;
      await panes[action]({ paneId });
      // exit が許されるのはエージェントのいるペインだけなので、agent は null にならない。
      if (action === "exit" && agent !== null) onExitRequested(paneId, agent);
      return { outcome: "done" as const, agent };
    });
    pending = result.catch(() => {});
    const settled = await result;
    // 終了の確認は秒単位で待つ。枚数の検査は送信前に済んでいるので、ほかの close を塞がない。
    if (settled.outcome === "done" && action === "exit" && settled.agent !== null) {
      await confirmExit(paneId, settled.agent);
    }
    return settled.outcome;
  };
}

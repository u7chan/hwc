import type { PaneClient } from "./herdr/panes";
import { type AppState, findPane, type StateStore } from "./herdr/state";

// 終了を確かめられなかった要求も、あとから終わることがある。シェルに戻るまで待ち、
// 終了したエージェントの最後の画面を消す。この上限を過ぎたら、画面は消さない。
export const EXIT_CLEAR_TIMEOUT_MS = 30_000;

type PendingExit = {
  agent: string;
  stop: () => void;
  timer: ReturnType<typeof setTimeout> | null;
  clearable: boolean;
};

// エージェントを終了したペインは、いずれ状態から agent が消える。その時点で旧画面を消し、
// プロンプトだけのシェルとして見せる。
export function createExitCleanup(
  store: Pick<StateStore, "get" | "onChange">,
  panes: Pick<PaneClient, "clear">,
  // hwc が終了したエージェントについて預かっているものを捨てる。
  onExited: (paneId: string) => void,
  timeoutMs = EXIT_CLEAR_TIMEOUT_MS,
): (paneId: string, agent: string) => void {
  const pending = new Map<string, PendingExit>();

  const exited = (paneId: string, clearScreen: boolean) => {
    onExited(paneId);
    // 終了そのものは済んでいる。消せなくても再試行は求めない。
    if (clearScreen) panes.clear({ paneId }).catch(() => {});
  };

  const finish = (paneId: string) => {
    const entry = pending.get(paneId);
    if (entry === undefined) return;
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.stop();
    pending.delete(paneId);
  };

  // 上限を過ぎても購読は外さない。預かりは、エージェントが終わるまで残す方針
  // （docs/adr/agent-launch.md）で、期限では捨てられない。
  const arm = (entry: PendingExit) => {
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.clearable = true;
    entry.timer = setTimeout(() => {
      entry.clearable = false;
    }, timeoutMs);
  };

  const observe = (paneId: string, state: AppState) => {
    const entry = pending.get(paneId);
    if (entry === undefined) return;
    const pane = findPane(state, paneId);
    // ペインごと消えた・別のエージェントに変わった。終了したエージェントの画面ではなく、
    // 預かりも新しい起動のものかもしれないので捨てない。
    if (pane === null || (pane.agent !== null && pane.agent !== entry.agent)) {
      finish(paneId);
      return;
    }
    if (pane.agent !== null) return;
    const { clearable } = entry;
    finish(paneId);
    exited(paneId, clearable);
  };

  // agent は終了を頼んだ相手の種別。
  return (paneId, agent) => {
    const existing = pending.get(paneId);
    if (existing !== undefined) {
      if (existing.agent === agent) {
        // 前の要求が上限を過ぎていても、やり直した要求の画面は消す。
        arm(existing);
        return;
      }
      finish(paneId);
    }
    const pane = findPane(store.get(), paneId);
    if (pane === null) return;
    // 応答を待つ間に別のエージェントへ入れ替わっていた。頼んだ相手の画面ではない。
    if (pane.agent !== null && pane.agent !== agent) return;
    if (pane.agent === null) {
      // 応答を待つ間に終わっていた。旧画面だけを残さない。
      exited(paneId, true);
      return;
    }

    let stop: (() => void) | null = null;
    const entry: PendingExit = { agent, stop: () => stop?.(), timer: null, clearable: true };
    pending.set(paneId, entry);
    arm(entry);
    stop = store.onChange((state) => observe(paneId, state));
    // 購読が同期的に解決した場合、解除の口は finish の時点でまだ無い。
    if (!pending.has(paneId)) stop();
  };
}

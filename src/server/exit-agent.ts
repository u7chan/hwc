import type { PaneClient } from "./herdr/panes";
import { HerdrError } from "./herdr/socket";
import { findPane, type PaneState, type StateStore } from "./herdr/state";

// agy の /usage のようにキーを奪う画面は、送った /quit を捨てる。Herdr はその画面を idle の
// ままにし agent.prompt も成功を返すので、送れたことと終了したことは別になる。
// agy の実機では、/quit の約 0.7 秒後に状態から agent が消える。
export const EXIT_WAIT_MS = 4_000;
const POLL_INTERVAL_MS = 200;

type Clients = {
  store: Pick<StateStore, "refresh">;
  panes: Pick<PaneClient, "exit" | "sendKeys">;
};

type Options = {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  waitMs?: number;
};

// 入力待ちの画面にだけ Esc を送る。working には /quit が待ち行列に入っただけの場合があり、
// Esc は作業を止める。unknown は Herdr が画面を判別できていない。
function acceptsInput(pane: PaneState): boolean {
  return pane.agentStatus === "idle" || pane.agentStatus === "done";
}

export function createAgentExit(clients: Clients, options: Options = {}) {
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const waitMs = options.waitMs ?? EXIT_WAIT_MS;

  // 別のエージェントに入れ替わったペインは、終了を頼んだ相手が消えたものとして扱う。
  const remaining = async (paneId: string, agent: string): Promise<PaneState | null> => {
    const pane = findPane(await clients.store.refresh(), paneId);
    return pane !== null && pane.agent === agent ? pane : null;
  };

  const waitForExit = async (paneId: string, agent: string): Promise<PaneState | null> => {
    const deadline = now() + waitMs;
    for (;;) {
      const pane = await remaining(paneId, agent);
      if (pane === null || now() >= deadline) return pane;
      await sleep(POLL_INTERVAL_MS);
    }
  };

  const unconfirmed = () =>
    new HerdrError("agent_exit_unconfirmed", "the agent is still running after /quit");

  // /quit を送り終えたペインについて、agent（その時点のエージェントの種別）が消えるまで待つ。
  // 待っても残る入力待ちの画面は、Esc で閉じて /quit を 1 回だけ送り直す。最初から Esc を
  // 送らないのは、通る画面では不要で、エージェントごとの Esc の意味を確かめていないため。
  return async (paneId: string, agent: string): Promise<void> => {
    const stuck = await waitForExit(paneId, agent);
    if (stuck === null) return;
    if (!acceptsInput(stuck)) throw unconfirmed();

    await clients.panes.sendKeys({ paneId, keys: ["esc"] });
    // Esc の応答を待つ間に終わった・入れ替わったなら、送り直さない。
    if ((await remaining(paneId, agent)) === null) return;
    try {
      await clients.panes.exit({ paneId });
    } catch (error) {
      // 待つ間に終わっていれば、送り直しが拒否されるのは当然。
      if ((await remaining(paneId, agent)) === null) return;
      throw error;
    }
    if ((await waitForExit(paneId, agent)) !== null) throw unconfirmed();
  };
}

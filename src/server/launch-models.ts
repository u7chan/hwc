import type { AgentKind, AgentModel } from "../shared/agents";
import type { ChatSnapshot } from "./chat/contract";

type LaunchModel = { model: string; effort: string | null; autoReview: boolean };
type LaunchSelection = LaunchModel & { agent: AgentKind };

// pi は最初のメッセージまでセッション JSONL を書かず、/new の後も同じ状態に戻る。
// 起動時に指定した値は、起動したエージェントが動いている間だけ表示の補いとして預かる。
// 会話にモデルが載っても捨てないのは、/new が起動時の指定を引き継ぐため（docs/adr/agent-launch.md）。
// 正はセッションのまま（docs/adr/agent-launch.md）。
export function createLaunchModels() {
  const selections = new Map<string, LaunchSelection>();

  const remember = (
    paneId: string,
    agent: AgentKind,
    model: AgentModel,
    effort: string | null,
    autoReview = false,
  ): void => {
    selections.set(paneId, { agent, model: model.id, effort, autoReview });
  };

  // 同じペインで前のエージェントを終了し、hwc の外で別のエージェントを起動すると、ペイン id は
  // 変わらないまま預かりだけが残る（TUI の /quit は forget を通らない）。今のエージェントと
  // 違う預かりは、そのペインのものとして使わない。
  const selectionOf = (paneId: string, agent: string | null): LaunchSelection | null => {
    const selection = selections.get(paneId);
    return selection !== undefined && selection.agent === agent ? selection : null;
  };

  return {
    remember,
    forget(paneId: string): void {
      selections.delete(paneId);
    },
    // 起動の指定が無ければ、同じペインに残っている前回の選択を捨てる（`/new` が既定へ戻るため）。
    select(
      paneId: string,
      agent: AgentKind | null,
      model: AgentModel | null | undefined,
      effort: string | null,
      autoReview = false,
    ): void {
      if (agent === null || model === null || model === undefined) selections.delete(paneId);
      else remember(paneId, agent, model, effort, autoReview);
    },
    read(paneId: string, agent: string | null): LaunchModel | null {
      const selection = selectionOf(paneId, agent);
      return selection === null
        ? null
        : { model: selection.model, effort: selection.effort, autoReview: selection.autoReview };
    },
    apply(paneId: string, agent: string | null, snapshot: ChatSnapshot): ChatSnapshot {
      const selection = selectionOf(paneId, agent);
      if (selection === null) return snapshot;
      if (snapshot.model !== null) return snapshot;
      return {
        ...snapshot,
        // 補完の有無で本文が変わるので etag も変える。補完前の etag を持ったクライアントに
        // 304 を返さず、古い表示（モデル無し）を取り残させないため。
        etag: `${snapshot.etag}+launch`,
        model: selection.model,
        effort: snapshot.effort ?? selection.effort,
      };
    },
  };
}

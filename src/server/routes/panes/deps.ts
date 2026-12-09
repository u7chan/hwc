import { createPaneCloser } from "../../close-pane";
import { createExitCleanup } from "../../exit-cleanup";
import { createHandoff } from "../../handoff";
import type { AppContext } from "../context";

export type PanesDeps = ReturnType<typeof createPanesDeps>;

// 引継ぎ文と終了したエージェントの預かりは複数の系統から触る。系統ごとに作ると同じペインの
// 預かりが分裂するので、1 つだけ作って渡す。
export function createPanesDeps(ctx: AppContext) {
  const {
    store,
    panes,
    git,
    chat,
    claude,
    codex,
    opencode,
    agy,
    newSessions,
    launchModels,
    replyRoutes,
    piDefaults,
  } = ctx;

  const handoff = createHandoff({
    store,
    panes,
    git,
    chats: { pi: chat, claude, codex, opencode, agy },
    newSessions,
  });

  // 会話が見つからない記憶は、送信で transcript ができる可能性を受けて捨てる
  // （docs/adr/claude-integration.md）。
  const forgetClaudeMissing = (paneId: string) => {
    const source = store.chatSource(paneId);
    if (source?.agent === "claude") claude?.forgetMissing?.(source.sessionId);
  };

  const exitCleanup = createExitCleanup(store, panes, (paneId) => {
    launchModels.forget(paneId);
    replyRoutes.forget(paneId);
    piDefaults.forget(paneId);
    handoff.forget(paneId);
  });
  const closePane = createPaneCloser(store, panes, exitCleanup);

  return { handoff, forgetClaudeMissing, closePane };
}

import { isNewSessionCommand, isOpencodeCommand } from "../shared/agent-commands";
import { newSessionSnapshot } from "../shared/new-session";
import type { ChatSnapshot } from "./chat/contract";
import { type AppState, type ChatSource, findPane } from "./herdr/state";

const FOLLOWUP_TIMEOUT_MS = 60_000;

type DeferredSource = { agent: "agy" | "codex" | "opencode"; sessionId: string };
type Reset = { source: DeferredSource; fallbackAt: number | null };

// 会話 ID を最初のターンまで報告しない CLI。`/new` の後は、ID が変わるまで全端末へ
// 空の会話を返す（docs/adr/agent-input.md）。
function defersSession(source: ChatSource | null): source is DeferredSource {
  return (
    source !== null &&
    (source.agent === "agy" || source.agent === "codex" || source.agent === "opencode")
  );
}

export function sameChatSource(a: ChatSource | null, b: ChatSource | null): boolean {
  if (a === null || b === null || a.agent !== b.agent) return false;
  return a.agent === "pi"
    ? b.agent === "pi" && a.path === b.path
    : b.agent !== "pi" && a.sessionId === b.sessionId;
}

export function createNewSessions(
  now: () => number = Date.now,
  observe?: (listener: (state: AppState) => void) => () => void,
) {
  // 新しい ID は最初の発言まで報告されず、送信の成功だけでは CLI の実行を確かめられない。
  const resets = new Map<string, Reset>();
  let stopObserving: (() => void) | null = null;

  const stopIfEmpty = () => {
    if (resets.size !== 0 || stopObserving === null) return;
    const stop = stopObserving;
    stopObserving = null;
    stop();
  };
  const retain = (state: AppState): void => {
    for (const [paneId, reset] of resets) {
      if (findPane(state, paneId)?.agent !== reset.source.agent) resets.delete(paneId);
    }
    stopIfEmpty();
  };

  // 待ちを解かずに見るだけ。古いセッションを読んだ呼び出しが、今のセッションの待ちを消さない。
  const waiting = (paneId: string, source: ChatSource): boolean => {
    const reset = resets.get(paneId);
    return (
      reset !== undefined &&
      sameChatSource(reset.source, source) &&
      (reset.fallbackAt === null || now() < reset.fallbackAt)
    );
  };

  return {
    retain,
    sent(paneId: string, source: ChatSource | null, text: string, attachmentCount: number): void {
      if (!defersSession(source)) return;
      if (
        attachmentCount === 0 &&
        isNewSessionCommand(text) &&
        (source.agent !== "opencode" || isOpencodeCommand(text, attachmentCount))
      ) {
        resets.set(paneId, {
          source: { agent: source.agent, sessionId: source.sessionId },
          fallbackAt: null,
        });
        if (observe !== undefined && stopObserving === null) {
          const stop = observe(retain);
          if (resets.size === 0) stop();
          else stopObserving = stop;
        }
        return;
      }
      const reset = resets.get(paneId);
      if (
        reset !== undefined &&
        sameChatSource(reset.source, source) &&
        reset.fallbackAt === null
      ) {
        reset.fallbackAt = now() + FOLLOWUP_TIMEOUT_MS;
      }
    },
    waiting,
    apply(paneId: string, source: ChatSource, snapshot: ChatSnapshot): ChatSnapshot {
      if (!resets.has(paneId)) return snapshot;
      if (!waiting(paneId, source)) {
        resets.delete(paneId);
        stopIfEmpty();
        return snapshot;
      }
      return { ...newSessionSnapshot(snapshot), etag: `${snapshot.etag}+new` };
    },
  };
}

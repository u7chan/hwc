import type { ChatSnapshot } from "../server/chat/contract";

export function newSessionSnapshot(snapshot: ChatSnapshot | null): ChatSnapshot {
  return {
    etag: snapshot?.etag ?? "",
    messages: [],
    model: snapshot?.model ?? null,
    effort: snapshot?.effort ?? null,
    truncated: false,
    context: null,
    compaction: null,
    ...(snapshot?.canRewind === true ? { canRewind: true } : {}),
  };
}

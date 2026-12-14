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
    // ペインの起動設定は会話をまたいで同じなので、接続先の会話のまま扱う。
    ...(snapshot?.endpointSession === true ? { endpointSession: true } : {}),
  };
}

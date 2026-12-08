import { asRecord } from "../shared/json";
import type { PaneState, StateStore, WorkspaceState } from "./herdr/state";

export type McpCaller = string | { agyConversationId: string } | null;

export function parseMcpCaller(paneHeader: string | null, meta: unknown): McpCaller {
  if (paneHeader !== null) return paneHeader;
  const id = asRecord(meta)?.["antigravity.google/conversation_id"];
  return typeof id === "string" && id.trim() !== "" ? { agyConversationId: id } : null;
}

type LocatedPane = { pane: PaneState; workspace: WorkspaceState };

export function locate(workspaces: readonly WorkspaceState[], paneId: string): LocatedPane | null {
  for (const workspace of workspaces) {
    for (const tab of workspace.tabs) {
      const pane = tab.panes.find((item) => item.id === paneId);
      if (pane !== undefined) return { pane, workspace };
    }
  }
  return null;
}

export function resolveMcpCaller(
  workspaces: readonly WorkspaceState[],
  caller: McpCaller,
  chatSource: StateStore["chatSource"],
): LocatedPane | null {
  if (caller === null) return null;
  if (typeof caller === "string") return locate(workspaces, caller);

  let match: LocatedPane | null = null;
  for (const workspace of workspaces) {
    for (const tab of workspace.tabs) {
      for (const pane of tab.panes) {
        if (pane.agent !== "agy") continue;
        // agy の path / pid 形は chatSource に入らない。会話 ID を公開状態へコピーしない。
        const source = chatSource(pane.id);
        if (source?.agent !== "agy" || source.sessionId !== caller.agyConversationId) continue;
        if (match !== null) return null;
        match = { pane, workspace };
      }
    }
  }
  return match;
}

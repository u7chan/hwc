import { supportsMcpCaller } from "../shared/agents";
import { TOOL_REPLY_GUIDE, type ReplyGuide } from "../shared/delegate-message";
import type { PaneState } from "./herdr/state";

// 起動時に返却ツールだけの hwc の MCP を足した Codex のペインを、プロセス内で預かる。起動済みの
// ペインには後から足せず、Herdr の状態にも残らないため（docs/adr/mcp-server.md）。同じペインで
// 別のエージェントを起動し直したときに古い預かりを使わないよう、エージェントの種類も預かる。
// 信頼確認やログインで止まった起動も預かりを残す。引数は効いていて、確認のあとに MCP へ繋がる。
export function createReplyRoutes() {
  const injected = new Map<string, string>();
  return {
    remember(paneId: string, agent: string): void {
      injected.set(paneId, agent);
    },
    forget(paneId: string): void {
      injected.delete(paneId);
    },
    has: (paneId: string, agent: string): boolean => injected.get(paneId) === agent,
  };
}

export type ReplyRoutes = ReturnType<typeof createReplyRoutes>;

export type ReplyGuideDeps = {
  routes: Pick<ReplyRoutes, "has">;
  // OpenCode が返却するコマンド。用意できないときは null。
  shellCommand: (paneId: string) => Promise<string | null>;
};

// 相手の返却経路に合わせた案内。経路が無いときは null で、返却を約束しない。Claude・Pi・
// agy は MCP のツール（起動時に差し込んだかは見ない。docs/adr/mcp-server.md）。Codex は hwc が
// 起動し、起動時に足した場合だけ MCP のツール。hwc の外で TUI から起動し直した Codex は、
// 同じペインに前の預かりが残っていても、エージェント名で見分けて外す。OpenCode は shell。
export async function replyGuideFor(
  pane: Pick<PaneState, "id" | "agent" | "launchedByHwc">,
  { routes, shellCommand }: ReplyGuideDeps,
): Promise<ReplyGuide | null> {
  const { agent } = pane;
  if (agent === null) return null;
  if (supportsMcpCaller(agent)) return TOOL_REPLY_GUIDE;
  if (agent === "codex") {
    return pane.launchedByHwc === true && routes.has(pane.id, agent) ? TOOL_REPLY_GUIDE : null;
  }
  if (agent === "opencode") {
    const command = await shellCommand(pane.id).catch(() => null);
    return command === null ? null : { kind: "shell", command };
  }
  return null;
}

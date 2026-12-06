import { exceedsTextLimit, type PaneClient } from "./herdr/panes";
import { HerdrError } from "./herdr/socket";
import type { PaneState, StateStore, WorkspaceState } from "./herdr/state";

export type DelegateDeps = {
  store: Pick<StateStore, "refresh">;
  panes: Pick<PaneClient, "promptNow">;
};

// rejected は Herdr が断った（送っていない）。unknown_outcome は、届いたか分からない。
export type DelegateCode =
  | "invalid_arguments"
  | "caller_unknown"
  | "self_target"
  | "pane_not_found"
  | "no_agent"
  | "edge_denied"
  | "target_blocked"
  | "too_long"
  | "state_unavailable"
  | "rejected"
  | "unknown_outcome";

export type DelegateOutcome =
  | { sent: true; target: string; agent: string; status: string }
  | { sent: false; code: DelegateCode; message: string };

const fail = (code: DelegateCode, message: string): DelegateOutcome => ({
  sent: false,
  code,
  message,
});

// 先頭の 1 行を固定にする。prompt が `/` や `!` で始まっても、相手の CLI にコマンドとして
// 解釈させない（docs/adr/agent-input.md）。`[hwc:delegate from=<ペイン ID>]` で始まり、
// 空行のあとが本文。
export function delegateText(from: string, prompt: string): string {
  return `[hwc:delegate from=${from}] 別のペインのエージェントからの依頼です。この行より下が本文です。\n\n${prompt}`;
}

// 辺は、送り元のスペースと送り先のスペースの関係だけで決める（docs/adr/mcp-server.md）。
function allowedEdge(from: WorkspaceState, to: WorkspaceState): boolean {
  if (from.id === to.id) return true;
  const a = from.worktree;
  const b = to.worktree;
  if (a === null || b === null || a.repoRoot === null) return false;
  return a.repoRoot === b.repoRoot && a.isLinkedWorktree !== b.isLinkedWorktree;
}

function locate(
  workspaces: readonly WorkspaceState[],
  paneId: string,
): { pane: PaneState; workspace: WorkspaceState } | null {
  for (const workspace of workspaces) {
    for (const tab of workspace.tabs) {
      const pane = tab.panes.find((item) => item.id === paneId);
      if (pane !== undefined) return { pane, workspace };
    }
  }
  return null;
}

function parseArguments(args: unknown): { target: string; prompt: string } | null {
  if (typeof args !== "object" || args === null) return null;
  const { target, prompt } = args as { target?: unknown; prompt?: unknown };
  if (typeof target !== "string" || target.trim() === "") return null;
  if (typeof prompt !== "string" || prompt.trim() === "") return null;
  return { target: target.trim(), prompt };
}

export function createDelegate({ store, panes }: DelegateDeps) {
  return async (caller: string | null, args: unknown): Promise<DelegateOutcome> => {
    const input = parseArguments(args);
    if (input === null) {
      return fail("invalid_arguments", "target（ペイン ID）と prompt は空でない文字列が必要です。");
    }
    // 辺とペインの有無は、送る直前の Herdr の状態で決める。
    let state;
    try {
      state = await store.refresh();
    } catch {
      return fail("state_unavailable", "Herdr の状態を取得できなかったので、送っていません。");
    }

    const from = caller === null ? null : locate(state.workspaces, caller);
    if (caller === null || from === null) {
      return fail("caller_unknown", "呼び出し元のペインを特定できなかったので、送っていません。");
    }
    if (input.target === caller) {
      return fail("self_target", "自分自身のペインには委譲できません。");
    }
    const to = locate(state.workspaces, input.target);
    if (to === null) {
      return fail("pane_not_found", `ペイン ${input.target} は見つかりません。`);
    }
    const agent = to.pane.agent;
    if (agent === null) {
      return fail("no_agent", `ペイン ${input.target} にエージェントはいません。`);
    }
    if (!allowedEdge(from.workspace, to.workspace)) {
      return fail(
        "edge_denied",
        "委譲できるのは、同じワークスペースと、同じリポジトリの本体チェックアウトと worktree の間だけです。",
      );
    }
    if (to.pane.agentStatus === "blocked") {
      return fail("target_blocked", "相手は承認や質問への回答を待っているので、送っていません。");
    }

    const text = delegateText(caller, input.prompt);
    if (exceedsTextLimit(text)) {
      return fail(
        "too_long",
        "prompt が長すぎます。短くして、詳細は相手が読めるファイルに置いてください。",
      );
    }

    try {
      await panes.promptNow({ paneId: input.target, text });
      return { sent: true, target: input.target, agent, status: to.pane.agentStatus };
    } catch (error) {
      // Herdr の応答で断られたと分かったものだけを「送っていない」にする。期限切れと切断は
      // 届いたか分からないので、確かめずに再送させない。
      if (error instanceof HerdrError) {
        return error.code === "agent_blocked"
          ? fail("target_blocked", "相手は承認や質問への回答を待っているので、送っていません。")
          : fail("rejected", `Herdr が受け付けませんでした（${error.code}）。送っていません。`);
      }
      return fail(
        "unknown_outcome",
        "届いたか分かりません。相手のペインの状態を確かめるまで、同じ内容を再送しないでください。",
      );
    }
  };
}

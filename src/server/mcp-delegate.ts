import { exceedsTextLimit, type PaneClient } from "./herdr/panes";
import { HerdrError } from "./herdr/socket";
import type { PaneState, StateStore, WorkspaceState } from "./herdr/state";
import type { PaneDialogs } from "./pane-dialog";

export type DelegateDeps = {
  store: Pick<StateStore, "refresh">;
  panes: Pick<PaneClient, "promptNow">;
  dialogs: Pick<PaneDialogs, "shown">;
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

// 先頭の 1 行を固定にする。本文が `/` や `!` で始まっても、相手の CLI にコマンドとして
// 解釈させない（docs/adr/agent-input.md）。空行のあとが本文。マーカー `[hwc:delegate` は
// `[hwc:delegate_reply` の先頭と同じなので、探すときは名前のあとの空白まで含める。
export function delegateText(from: string, prompt: string, reply: boolean): string {
  const ask = reply
    ? `終わったら、hwc MCP の delegate_reply ツールで、target に ${from} を指定して結果を返してください。`
    : "";
  return `[hwc:delegate from=${from}] 別のペインのエージェントからの依頼です。${ask}この行より下が本文です。\n\n${prompt}`;
}

export type ReplyStatus = "completed" | "blocked";

export function delegateReplyText(from: string, status: ReplyStatus, body: string): string {
  return `[hwc:delegate_reply from=${from} status=${status}] 別のペインのエージェントからの返却です。この行より下が本文です。\n\n${body}`;
}

// 辺は、送り元のスペースと送り先のスペースの関係だけで決める（docs/adr/mcp-server.md）。
function allowedEdge(from: WorkspaceState, to: WorkspaceState): boolean {
  if (from.id === to.id) return true;
  const a = from.worktree;
  const b = to.worktree;
  if (a === null || b === null || a.repoRoot === null) return false;
  return a.repoRoot === b.repoRoot && a.isLinkedWorktree !== b.isLinkedWorktree;
}

export function locate(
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

const record = (args: unknown): Record<string, unknown> | null =>
  typeof args === "object" && args !== null ? (args as Record<string, unknown>) : null;

const paneId = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

const nonBlank = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

function parseDelegate(args: unknown) {
  const input = record(args);
  if (input === null) return null;
  const target = paneId(input.target);
  const prompt = nonBlank(input.prompt);
  if (target === null || prompt === null) return null;
  // 省略以外で真偽値でないものは、黙って既定に倒さない。
  if (input.reply !== undefined && typeof input.reply !== "boolean") return null;
  return { target, prompt, reply: input.reply ?? true };
}

function parseDelegateReply(
  args: unknown,
): { target: string; status: ReplyStatus; body: string } | null {
  const input = record(args);
  if (input === null) return null;
  const target = paneId(input.target);
  const body = nonBlank(input.body);
  const status = input.status;
  if (target === null || body === null) return null;
  if (status !== "completed" && status !== "blocked") return null;
  return { target, status, body };
}

// 委譲と返却は、辺の検証と送信が同じ。違うのは引数と本文だけ。
type Kind = { verb: string; body: string };

async function deliver(
  { store, panes, dialogs }: DelegateDeps,
  kind: Kind,
  caller: string | null,
  target: string,
  textFor: (from: string) => string,
): Promise<DelegateOutcome> {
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
  if (target === caller) {
    return fail("self_target", `自分自身のペインには${kind.verb}できません。`);
  }
  const to = locate(state.workspaces, target);
  if (to === null) {
    return fail("pane_not_found", `ペイン ${target} は見つかりません。`);
  }
  const agent = to.pane.agent;
  if (agent === null) {
    return fail("no_agent", `ペイン ${target} にエージェントはいません。`);
  }
  if (!allowedEdge(from.workspace, to.workspace)) {
    return fail(
      "edge_denied",
      `${kind.verb}できるのは、同じワークスペースと、同じリポジトリの本体チェックアウトと worktree の間だけです。`,
    );
  }
  if (to.pane.agentStatus === "blocked") {
    return fail("target_blocked", "相手は承認や質問への回答を待っているので、送っていません。");
  }

  const text = textFor(caller);
  if (exceedsTextLimit(text)) {
    return fail(
      "too_long",
      `${kind.body} が長すぎます。短くして、詳細は相手が読めるファイルに置いてください。`,
    );
  }

  // Herdr は信頼確認を blocked にしない（idle のまま止まる）。送った本文の Enter が確認を確定させる
  // ので、Web の入力と同じ判定で、画面に確認ダイアログが出ている相手にも送らない。
  try {
    if (await dialogs.shown(to.pane)) {
      return fail(
        "target_blocked",
        "相手は確認ダイアログ（信頼確認・承認・質問）を表示しているので、送っていません。",
      );
    }
  } catch {
    return fail(
      "state_unavailable",
      "相手の画面を読めず、確認ダイアログの有無を確かめられなかったので、送っていません。",
    );
  }

  try {
    await panes.promptNow({ paneId: target, text });
    return { sent: true, target, agent, status: to.pane.agentStatus };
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
}

export function createDelegate(deps: DelegateDeps) {
  return async (caller: string | null, args: unknown): Promise<DelegateOutcome> => {
    const input = parseDelegate(args);
    if (input === null) {
      return fail(
        "invalid_arguments",
        "target（ペイン ID）と prompt は空でない文字列、reply は真偽値が必要です。",
      );
    }
    return deliver(deps, { verb: "委譲", body: "prompt" }, caller, input.target, (from) =>
      delegateText(from, input.prompt, input.reply),
    );
  };
}

export function createDelegateReply(deps: DelegateDeps) {
  return async (caller: string | null, args: unknown): Promise<DelegateOutcome> => {
    const input = parseDelegateReply(args);
    if (input === null) {
      return fail(
        "invalid_arguments",
        "target（ペイン ID）と body は空でない文字列、status は completed か blocked が必要です。",
      );
    }
    return deliver(deps, { verb: "返却", body: "body" }, caller, input.target, (from) =>
      delegateReplyText(from, input.status, input.body),
    );
  };
}

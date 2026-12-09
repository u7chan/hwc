import { MCP_CALLER_LABELS, supportsMcpCaller } from "../shared/agents";
import {
  delegateReplyText,
  delegateText,
  type ReplyGuide,
  type ReplyStatus,
} from "../shared/delegate-message";
import { exceedsTextLimit, type PaneClient } from "./herdr/panes";
import { HerdrError } from "./herdr/socket";
import type { StateStore, WorkspaceState } from "./herdr/state";
import { locate, resolveMcpCaller, type McpCaller } from "./mcp-caller";
import type { PaneDialogs } from "./pane-dialog";

export type SendDeps = {
  store: Pick<StateStore, "refresh" | "chatSource">;
  panes: Pick<PaneClient, "promptNow">;
  dialogs: Pick<PaneDialogs, "shown">;
};

export type DelegateDeps = SendDeps & {
  // 相手の返却経路に合わせた案内。経路が無いときは null。
  replyGuide: (agent: string, paneId: string) => Promise<ReplyGuide | null>;
};

// rejected は Herdr が断った（送っていない）。unknown_outcome は、届いたか分からない。
export type DelegateCode =
  | "invalid_arguments"
  | "caller_unknown"
  | "unsupported_agent"
  | "self_target"
  | "pane_not_found"
  | "no_agent"
  | "edge_denied"
  | "target_blocked"
  | "too_long"
  | "state_unavailable"
  | "rejected"
  | "unknown_outcome";

// reply は、返却を頼んだ送信の結果。asked は相手に返却の案内を付けた。unavailable は相手に返却の
// 経路が無く、付けていない（note で伝える）。返却を頼まなかった送信には付けない。
export type DelegateOutcome =
  | {
      sent: true;
      target: string;
      agent: string;
      status: string;
      reply?: "asked" | "unavailable";
      note?: string;
    }
  | { sent: false; code: DelegateCode; message: string };

const NO_REPLY_ROUTE =
  "相手には結果を返す経路が無いので、返却は頼んでいません。結果は相手のペインで確かめてください。";

const fail = (code: DelegateCode, message: string): DelegateOutcome => ({
  sent: false,
  code,
  message,
});

// 辺は、送り元のスペースと送り先のスペースの関係だけで決める（docs/adr/mcp-server.md）。
function allowedEdge(from: WorkspaceState, to: WorkspaceState): boolean {
  if (from.id === to.id) return true;
  const a = from.worktree;
  const b = to.worktree;
  if (a === null || b === null || a.repoRoot === null) return false;
  return a.repoRoot === b.repoRoot && a.isLinkedWorktree !== b.isLinkedWorktree;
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

// 委譲と返却は、辺の検証と送信が同じ。違うのは引数と本文だけ。callerAgents は、呼び出し元の
// エージェントの種類の検査で、委譲だけが付ける（返却は受信できる全 CLI から受ける）。
type Kind = { verb: string; body: string; callerAgents?: (agent: string | null) => boolean };

type Composed = { text: string; reply?: { reply: "asked" | "unavailable"; note?: string } };

async function deliver(
  { store, panes, dialogs }: SendDeps,
  kind: Kind,
  caller: McpCaller,
  target: string,
  compose: (from: string, to: { agent: string; paneId: string }) => Promise<Composed>,
): Promise<{ outcome: DelegateOutcome; pane: string | null }> {
  // 辺とペインの有無は、送る直前の Herdr の状態で決める。
  let state;
  try {
    state = await store.refresh();
  } catch {
    return {
      outcome: fail("state_unavailable", "Herdr の状態を取得できなかったので、送っていません。"),
      pane: null,
    };
  }

  const from = resolveMcpCaller(state.workspaces, caller, store.chatSource);
  if (from === null) {
    return {
      outcome: fail("caller_unknown", "呼び出し元のペインを特定できなかったので、送っていません。"),
      pane: null,
    };
  }
  // 呼び出し元の記録に使う。agy は会話 ID から引いた結果がここで決まる。
  const pane = from.pane.id;
  const stop = (code: DelegateCode, message: string) => ({ outcome: fail(code, message), pane });
  if (kind.callerAgents !== undefined && !kind.callerAgents(from.pane.agent)) {
    return stop(
      "unsupported_agent",
      `このエージェントからは${kind.verb}できません（対応: ${MCP_CALLER_LABELS}）。`,
    );
  }
  if (target === from.pane.id) {
    return stop("self_target", `自分自身のペインには${kind.verb}できません。`);
  }
  const to = locate(state.workspaces, target);
  if (to === null) {
    return stop("pane_not_found", `ペイン ${target} は見つかりません。`);
  }
  const agent = to.pane.agent;
  if (agent === null) {
    return stop("no_agent", `ペイン ${target} にエージェントはいません。`);
  }
  if (!allowedEdge(from.workspace, to.workspace)) {
    return stop(
      "edge_denied",
      `${kind.verb}できるのは、同じワークスペースと、同じリポジトリの本体チェックアウトと worktree の間だけです。`,
    );
  }
  if (to.pane.agentStatus === "blocked") {
    return stop("target_blocked", "相手は承認や質問への回答を待っているので、送っていません。");
  }

  const { text, reply } = await compose(from.pane.id, { agent, paneId: target });
  if (exceedsTextLimit(text)) {
    return stop(
      "too_long",
      `${kind.body} が長すぎます。短くして、詳細は相手が読めるファイルに置いてください。`,
    );
  }

  // Herdr は信頼確認を blocked にしない（idle のまま止まる）。送った本文の Enter が確認を確定させる
  // ので、Web の入力と同じ判定で、画面に確認ダイアログが出ている相手にも送らない。
  try {
    if (await dialogs.shown(to.pane)) {
      return stop(
        "target_blocked",
        "相手は確認ダイアログ（信頼確認・承認・質問）を表示しているので、送っていません。",
      );
    }
  } catch {
    return stop(
      "state_unavailable",
      "相手の画面を読めず、確認ダイアログの有無を確かめられなかったので、送っていません。",
    );
  }

  try {
    await panes.promptNow({ paneId: target, text });
    return {
      outcome: { sent: true, target, agent, status: to.pane.agentStatus, ...reply },
      pane,
    };
  } catch (error) {
    // Herdr の応答で断られたと分かったものだけを「送っていない」にする。期限切れと切断は
    // 届いたか分からないので、確かめずに再送させない。
    if (error instanceof HerdrError) {
      return error.code === "agent_blocked"
        ? stop("target_blocked", "相手は承認や質問への回答を待っているので、送っていません。")
        : stop("rejected", `Herdr が受け付けませんでした（${error.code}）。送っていません。`);
    }
    return stop(
      "unknown_outcome",
      "届いたか分かりません。相手のペインの状態を確かめるまで、同じ内容を再送しないでください。",
    );
  }
}

export function createDelegate(deps: DelegateDeps) {
  return async (caller: McpCaller, args: unknown) => {
    const input = parseDelegate(args);
    if (input === null) {
      return {
        outcome: fail(
          "invalid_arguments",
          "target（ペイン ID）と prompt は空でない文字列、reply は真偽値が必要です。",
        ),
        pane: null,
      };
    }
    return deliver(
      deps,
      { verb: "委譲", body: "prompt", callerAgents: supportsMcpCaller },
      caller,
      input.target,
      async (from, to) => {
        if (!input.reply) return { text: delegateText(from, input.prompt, null) };
        const guide = await deps.replyGuide(to.agent, to.paneId);
        return guide === null
          ? {
              text: delegateText(from, input.prompt, null),
              reply: { reply: "unavailable", note: NO_REPLY_ROUTE },
            }
          : { text: delegateText(from, input.prompt, guide), reply: { reply: "asked" } };
      },
    );
  };
}

export function createDelegateReply(deps: SendDeps) {
  return async (caller: McpCaller, args: unknown) => {
    const input = parseDelegateReply(args);
    if (input === null) {
      return {
        outcome: fail(
          "invalid_arguments",
          "target（ペイン ID）と body は空でない文字列、status は completed か blocked が必要です。",
        ),
        pane: null,
      };
    }
    return deliver(deps, { verb: "返却", body: "body" }, caller, input.target, async (from) => ({
      text: delegateReplyText(from, input.status, input.body),
    }));
  };
}

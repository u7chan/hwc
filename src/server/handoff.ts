import type { ChatSnapshot } from "./chat/contract";
import type { GitClient } from "./git";
import { buildHandoffText } from "./handoff-text";
import type { PaneClient } from "./herdr/panes";
import { HerdrError } from "./herdr/socket";
import { type AgentStatus, type ChatSource, findPane, type StateStore } from "./herdr/state";
import { type createNewSessions, sameChatSource } from "./new-session";
import type { AgentKind } from "../shared/agents";
import type { HandoffResult, HandoffSkip } from "../shared/handoff";

type ChatReader = { snapshot: (id: string) => Promise<ChatSnapshot> };

export type HandoffDeps = {
  store: Pick<StateStore, "refresh" | "chatSource">;
  panes: Pick<PaneClient, "directory" | "prompt">;
  git: Pick<GitClient, "readToplevel" | "readWorkingTree"> | undefined;
  chats: Partial<Record<ChatSource["agent"], ChatReader>>;
  newSessions: Pick<ReturnType<typeof createNewSessions>, "waiting">;
};

// 起動の POST を受けた時点（agent.start の前）の引継ぎ元。送信の直前にもう一度読み、
// どれかが変わっていれば送らない。
type Observation = {
  paneId: string;
  toplevel: string;
  source: ChatSource;
  status: AgentStatus;
};

export type HandoffBaseline =
  | { ok: true; observation: Observation }
  | { ok: false; reason: HandoffSkip };

const skipped = (reason: HandoffSkip): HandoffResult => ({ result: "skipped", reason });

export function createHandoff(deps: HandoffDeps) {
  const { store, panes, git, chats, newSessions } = deps;

  // 断られた引継ぎ文は、利用者が同じ内容を送り直せるよう、送り先のペインごとに預かる。
  // 拒否は Herdr が送る前に断ったと分かる場合だけなので、送り直しても二重には届かない。
  const pending = new Map<string, { text: string; agent: AgentKind }>();

  const readChat = async (source: ChatSource): Promise<ChatSnapshot | null> => {
    const reader = chats[source.agent];
    if (reader === undefined) return null;
    return reader
      .snapshot(source.agent === "pi" ? source.path : source.sessionId)
      .catch(() => null);
  };

  // ペインの cwd から解決したチェックアウト。スペース単位の checkoutPaths はペインごとの cwd と
  // 同じ根とは限らないので使わない。
  const toplevelOf = async (paneId: string): Promise<string | null> => {
    if (git === undefined) return null;
    const directory = await panes.directory({ paneId }).catch(() => null);
    return directory === null ? null : git.readToplevel(directory);
  };

  const observe = async (paneId: string): Promise<HandoffBaseline> => {
    const state = await store.refresh().catch(() => null);
    const pane = findPane(state, paneId);
    if (pane === null) return { ok: false, reason: "unreadable" };
    const source = store.chatSource(paneId);
    if (!pane.chat || source === null) return { ok: false, reason: "no_chat" };
    if (pane.agentStatus === "working") return { ok: false, reason: "source_working" };
    const toplevel = await toplevelOf(paneId);
    if (toplevel === null) return { ok: false, reason: "not_git" };
    return { ok: true, observation: { paneId, toplevel, source, status: pane.agentStatus } };
  };

  const baseline = async (sourcePaneId: string, targetPaneId: string): Promise<HandoffBaseline> =>
    sourcePaneId === targetPaneId ? { ok: false, reason: "same_pane" } : observe(sourcePaneId);

  // 結果が不明でも再送しない。拒否されたら通常入力（pane.send_input）へ倒さない
  // （docs/adr/agent-input.md）。
  const send = async (
    targetPaneId: string,
    base: HandoffBaseline,
    agent: AgentKind,
  ): Promise<HandoffResult> => {
    if (!base.ok) return skipped(base.reason);
    if (git === undefined) return skipped("not_git");
    const { observation } = base;

    const target = await toplevelOf(targetPaneId);
    if (target === null) return skipped("not_git");
    if (target !== observation.toplevel) return skipped("different_checkout");

    const snapshot = await readChat(observation.source);
    if (snapshot === null) return skipped("unreadable");
    // /new の後、新しい ID が報告されるまで旧 ID が残る。会話ビューと同じく空として扱う。
    if (newSessions.waiting(observation.paneId, observation.source)) return skipped("empty_chat");
    const spoken = snapshot.messages.filter(
      (message) =>
        (message.role === "user" || message.role === "agent") && message.text.trim() !== "",
    );
    if (spoken.length === 0) return skipped("empty_chat");

    const tree = await git.readWorkingTree(observation.toplevel);
    if (tree === null) return skipped("unreadable");
    const text = buildHandoffText(tree, snapshot.messages);

    // 同じ値に戻る遷移と、この照合の後の TUI 操作は防げない（docs/adr/agent-input.md）。
    const [now, targetNow] = await Promise.all([
      observe(observation.paneId),
      toplevelOf(targetPaneId),
    ]);
    if (
      !now.ok ||
      targetNow !== observation.toplevel ||
      newSessions.waiting(observation.paneId, observation.source) ||
      now.observation.toplevel !== observation.toplevel ||
      now.observation.status !== observation.status ||
      !sameChatSource(now.observation.source, observation.source)
    ) {
      return skipped("changed");
    }

    try {
      await panes.prompt({ paneId: targetPaneId, text });
      return { result: "sent" };
    } catch (error) {
      // Herdr の応答で拒否と分かったものだけを「送らなかった」にする。期限切れや切断は
      // 届いたかどうか分からない。拒否だけ本文を預かり、後から送り直せるようにする。
      if (error instanceof HerdrError) {
        pending.set(targetPaneId, { text, agent });
        return skipped("rejected");
      }
      return { result: "unknown" };
    }
  };

  // 利用者の操作でだけ呼ぶ。本文は起動のときに組み立てたものをそのまま送り、会話は読み直さない。
  // 断られた後に手で何か送っていれば、引継ぎ文はもう要らない。
  const retry = async (targetPaneId: string): Promise<HandoffResult> => {
    const record = pending.get(targetPaneId);
    if (record === undefined) return skipped("no_pending");

    const state = await store.refresh().catch(() => null);
    const pane = findPane(state, targetPaneId);
    if (pane === null || pane.agent !== record.agent || pane.agentStatus === "working") {
      pending.delete(targetPaneId);
      return skipped("changed");
    }

    const source = store.chatSource(targetPaneId);
    if (source !== null) {
      const snapshot = await readChat(source);
      if (snapshot === null) return skipped("unreadable");
      if (snapshot.messages.length > 0) {
        pending.delete(targetPaneId);
        return skipped("changed");
      }
    }

    try {
      await panes.prompt({ paneId: targetPaneId, text: record.text });
      pending.delete(targetPaneId);
      return { result: "sent" };
    } catch (error) {
      if (error instanceof HerdrError) return skipped("rejected");
      // 届いたか分からない。重ねて届かないよう、預かりは捨てる。
      pending.delete(targetPaneId);
      return { result: "unknown" };
    }
  };

  // エージェントが終わったペインの預かりは、送り直せないので捨てる。
  const forget = (paneId: string) => void pending.delete(paneId);

  return { baseline, send, retry, forget };
}

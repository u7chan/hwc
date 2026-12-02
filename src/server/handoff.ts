import type { ChatSnapshot } from "./chat/contract";
import { ChatMissingError } from "./chat/errors";
import type { GitClient } from "./git";
import { buildHandoffText } from "./handoff-text";
import type { PaneClient } from "./herdr/panes";
import { HerdrError } from "./herdr/socket";
import {
  type AgentStatus,
  type AppState,
  type ChatSource,
  findPane,
  type StateStore,
} from "./herdr/state";
import { type createNewSessions, sameChatSource } from "./new-session";
import type { AgentKind } from "../shared/agents";
import type { HandoffResult, HandoffSkip } from "../shared/handoff";

type ChatReader = { snapshot: (id: string) => Promise<ChatSnapshot> };

export type HandoffDeps = {
  store: Pick<StateStore, "refresh" | "chatSource" | "onChange">;
  panes: Pick<PaneClient, "directory" | "prompt">;
  git: Pick<GitClient, "readToplevel" | "readWorkingTree"> | undefined;
  chats: Partial<Record<ChatSource["agent"], ChatReader>>;
  newSessions: Pick<ReturnType<typeof createNewSessions>, "waiting">;
};

// 起動の POST を受けた時点（agent.start の前）の引継ぎ元。送信の直前にもう一度読み、
// どれかが変わっていれば送らない。送り直すときも同じ観測を使う。
type Observation = {
  paneId: string;
  toplevel: string;
  source: ChatSource;
  status: AgentStatus;
};

// 拒否された起動 1 回分。本文は起動のときに組み立てたものをそのまま送り直す。
type PendingHandoff = {
  text: string;
  agent: AgentKind;
  observation: Observation;
  // 拒否の時点で Herdr が報告していた送り先の会話。種別が同じでも入れ替わりを見分ける。
  source: ChatSource | null;
};

// 送り先の会話。missing はセッションはあるが transcript がまだ無い（起動直後の Claude）。
type ChatRead =
  | { kind: "ok"; snapshot: ChatSnapshot }
  | { kind: "missing" }
  | { kind: "unreadable" };

export type HandoffBaseline =
  | { ok: true; observation: Observation }
  | { ok: false; reason: HandoffSkip };

const skipped = (reason: HandoffSkip): HandoffResult => ({ result: "skipped", reason });

export function createHandoff(deps: HandoffDeps) {
  const { store, panes, git, chats, newSessions } = deps;

  // 断られた引継ぎ文は、利用者が同じ内容を送り直せるよう、送り先のペインごとに預かる。
  // 拒否は Herdr が送る前に断ったと分かる場合だけなので、送り直しても二重には届かない。
  const pending = new Map<string, PendingHandoff>();

  const readChat = async (source: ChatSource): Promise<ChatRead> => {
    const reader = chats[source.agent];
    if (reader === undefined) return { kind: "unreadable" };
    try {
      const snapshot = await reader.snapshot(
        source.agent === "pi" ? source.path : source.sessionId,
      );
      return { kind: "ok", snapshot };
    } catch (error) {
      // 起動直後の Claude は、セッションが報告されても最初の送信まで transcript が無い。
      // 読めない・壊れているとは違うので、空の会話として扱えるように分ける。
      return error instanceof ChatMissingError ? { kind: "missing" } : { kind: "unreadable" };
    }
  };

  // 拒否した起動の相手が終わった、または別のセッションに変わった時点で預かりを捨てる。
  // 同じ種別で起動し直されたペインに、前の起動の本文を送らないため。購読は預かりがある間だけ
  // 張る（状態の購読は他と共有できないので、預かりが無い間に listener を増やさない）。
  let stopWatching: (() => void) | null = null;
  const drop = (paneId: string) => {
    pending.delete(paneId);
    if (pending.size === 0 && stopWatching !== null) {
      stopWatching();
      stopWatching = null;
    }
  };
  const prune = (state: AppState) => {
    for (const [paneId, record] of pending) {
      const pane = findPane(state, paneId);
      if (pane === null || pane.agent !== record.agent) {
        drop(paneId);
        continue;
      }
      if (record.source !== null) {
        const source = store.chatSource(paneId);
        if (source === null || !sameChatSource(source, record.source)) drop(paneId);
      }
    }
  };
  const keep = (paneId: string, record: PendingHandoff) => {
    pending.set(paneId, record);
    stopWatching ??= store.onChange(prune);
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

    // 引継ぎ元の会話が無いのは、ここでは「読めない」と同じ。空の会話は渡さない。
    const chat = await readChat(observation.source);
    if (chat.kind !== "ok") return skipped("unreadable");
    const snapshot = chat.snapshot;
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
        keep(targetPaneId, {
          text,
          agent,
          observation,
          source: store.chatSource(targetPaneId),
        });
        return skipped("rejected");
      }
      return { result: "unknown" };
    }
  };

  // 利用者の操作でだけ呼ぶ。本文は起動のときに組み立てたものをそのまま使い、起動と同じ条件を
  // 送る直前にもう一度読む。断られた後に手で何か送っていれば、引継ぎ文はもう要らない。
  const retry = async (targetPaneId: string): Promise<HandoffResult> => {
    const record = pending.get(targetPaneId);
    if (record === undefined) return skipped("no_pending");

    const state = await store.refresh().catch(() => null);
    const pane = findPane(state, targetPaneId);
    const source = store.chatSource(targetPaneId);
    // 種別だけでは同じペインの入れ替わりを防げない。拒否したときに報告されていた会話と
    // 比べ、変わっていれば送らない。
    if (
      pane === null ||
      pane.agent !== record.agent ||
      pane.agentStatus === "working" ||
      (record.source !== null && (source === null || !sameChatSource(source, record.source)))
    ) {
      drop(targetPaneId);
      return skipped("changed");
    }

    if (source !== null) {
      const chat = await readChat(source);
      if (chat.kind === "unreadable") return skipped("unreadable");
      // transcript がまだ無いのは、何も送っていない起動直後の会話。
      if (chat.kind === "ok" && chat.snapshot.messages.length > 0) {
        drop(targetPaneId);
        return skipped("changed");
      }
    }

    // 起動のときと同じチェックアウト・引継ぎ元の状態かを、送る直前にもう一度読む
    // （docs/adr/agent-input.md）。
    const now = await observe(record.observation.paneId);
    if (!now.ok) {
      drop(targetPaneId);
      return skipped("changed");
    }
    const target = await toplevelOf(targetPaneId);
    if (target === null) {
      drop(targetPaneId);
      return skipped("not_git");
    }
    if (target !== record.observation.toplevel) {
      drop(targetPaneId);
      return skipped("different_checkout");
    }
    if (
      now.observation.toplevel !== record.observation.toplevel ||
      now.observation.status !== record.observation.status ||
      !sameChatSource(now.observation.source, record.observation.source) ||
      newSessions.waiting(now.observation.paneId, now.observation.source)
    ) {
      drop(targetPaneId);
      return skipped("changed");
    }

    // 預かりを取ってから送る。同じペインへの再送要求が重なっても、送るのは 1 回だけ。
    if (!pending.has(targetPaneId)) return skipped("no_pending");
    drop(targetPaneId);
    try {
      await panes.prompt({ paneId: targetPaneId, text: record.text });
      return { result: "sent" };
    } catch (error) {
      if (error instanceof HerdrError) {
        // 送る前に断られた。もう一度送れるよう、預かりを戻す。
        keep(targetPaneId, record);
        return skipped("rejected");
      }
      // 届いたか分からない。重ねて届かないよう、預かりは捨てる。
      return { result: "unknown" };
    }
  };

  // エージェントが終わった、または手動の入力が通ったペインの預かりは、送り直せないので捨てる。
  const forget = (paneId: string) => void drop(paneId);

  return { baseline, send, retry, forget };
}

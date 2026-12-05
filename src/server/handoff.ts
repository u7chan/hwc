import type { ChatSnapshot } from "./chat/contract";
import { ChatMissingError } from "./chat/errors";
import type { GitClient } from "./git";
import { buildHandoffText } from "./handoff-text";
import { isAgentChanged, type PaneClient } from "./herdr/panes";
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

type ChatReader = {
  snapshot: (id: string) => Promise<ChatSnapshot>;
  // 見つからない記憶を捨てる口。持たないエージェントもある。
  forgetMissing?: (id: string) => void;
};

export type HandoffDeps = {
  store: Pick<StateStore, "refresh" | "chatSource" | "onChange">;
  // 経過時間。テストが仮想の時計で応答の予算を確かめる。
  now?: () => number;
  // 状態の再取得に待つ上限。テストが短い期限で打ち切りを確かめる。
  refreshWaitMs?: number;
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
  // 起動した相手の名前。送り直しはこの相手にだけ送る。
  agentName: string;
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

// 引継ぎの応答を client の期限の内側に収める予算。作業を始めてよい期限で、始めた照会は
// 自前の期限までかかり得る。client は起動で 120 秒、送り直しで 60 秒待つ。
export const HANDOFF_RESPONSE_BUDGET_MS = 30_000;

// 送信前の最後の照合（状態の再取得と 2 つの照会）に残しておく時間。これを切ったら、照合を
// 始めずに「送らなかった」を返す。
const HANDOFF_RECHECK_RESERVE_MS = 10_000;

// 会話の在り処が同じか。どちらも無いときだけ同じとみなす。
function sameSource(a: ChatSource | null, b: ChatSource | null): boolean {
  if (a === null || b === null) return a === b;
  return sameChatSource(a, b);
}

export function createHandoff(deps: HandoffDeps) {
  const { store, panes, git, chats, newSessions } = deps;
  const clock = deps.now ?? (() => performance.now());

  // 起動待ちと送信に残せる時間。0 なら送らずに、預かりを残して `slow` を返す。
  const remainingWait = (startedAt: number): number =>
    Math.max(0, HANDOFF_RESPONSE_BUDGET_MS - (clock() - startedAt));

  // 応答の予算を使い切ったか。以降の照会を打ち切り、送らずに「送り直せる」結果を返す。
  const overBudget = (startedAt: number): boolean =>
    clock() - startedAt >= HANDOFF_RESPONSE_BUDGET_MS;

  // 状態の再取得を予算の内側に収める。取得中も Herdr のイベントで追加取得を繰り返すので、
  // 待ち続けずに諦める（送らずに `slow` を返す）。
  const refreshWithin = async (budgetMs: number): Promise<AppState | null> => {
    const wait = Math.min(budgetMs, deps.refreshWaitMs ?? budgetMs);
    if (wait <= 0) return null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        store.refresh().catch(() => null),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), wait);
        }),
      ]);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  };

  // 断られた引継ぎ文は、利用者が同じ内容を送り直せるよう、送り先のペインごとに預かる。
  // 拒否は Herdr が送る前に断ったと分かる場合だけなので、送り直しても二重には届かない。
  const pending = new Map<string, PendingHandoff>();
  // 取り出して送信中の預かり。送信中に起動が入れ替わった・通常入力が通ったとき、遅れて返る
  // 拒否で預かりを戻さないために持つ。
  const sending = new Map<string, PendingHandoff>();

  const readChat = async (
    source: ChatSource,
    options: { refreshMissing?: boolean } = {},
  ): Promise<ChatRead> => {
    const reader = chats[source.agent];
    if (reader === undefined) return { kind: "unreadable" };
    const id = source.agent === "pi" ? source.path : source.sessionId;
    // 見つからない記憶が残っていると、TUI で入力済みでも空と読んでしまう。送り直しの
    // 判定では、記憶を捨ててから読む。
    if (options.refreshMissing === true) reader.forgetMissing?.(id);
    try {
      const snapshot = await reader.snapshot(id);
      return { kind: "ok", snapshot };
    } catch (error) {
      // 起動直後の Claude は、セッションが報告されても最初の送信まで transcript が無い。
      // 読めない・壊れているとは違うので、空の会話として扱えるように分ける。
      return error instanceof ChatMissingError ? { kind: "missing" } : { kind: "unreadable" };
    }
  };

  // 拒否した起動の相手が終わった・別のエージェントに変わった時点で預かりを捨てる。同じ種別で
  // 起動し直されたペインに、前の起動の本文を送らないため。会話 ID だけの変化は表示用の状態が
  // 変わらず onChange が発火しないので、retry が送信直前に読み直す。
  // 購読は預かりがある間だけ張る（状態の購読は他と共有できないので、無い間は listener を増やさない）。
  let stopWatching: (() => void) | null = null;
  const watching = () => pending.size > 0 || sending.size > 0;
  const stopIfIdle = () => {
    if (watching() || stopWatching === null) return;
    stopWatching();
    stopWatching = null;
  };
  const drop = (paneId: string) => {
    pending.delete(paneId);
    sending.delete(paneId);
    stopIfIdle();
  };
  // 送信の完了は、その要求のレコードがまだ送信中なら外す。古い要求が、同じペインの
  // 新しい送信の預かりを消さないようにする。
  const finishSending = (paneId: string, record: PendingHandoff) => {
    if (sending.get(paneId) === record) sending.delete(paneId);
    stopIfIdle();
  };
  const sameAgent = (state: AppState, paneId: string, record: PendingHandoff) => {
    const pane = findPane(state, paneId);
    return pane !== null && pane.agent === record.agent;
  };
  const prune = (state: AppState) => {
    for (const [paneId, record] of pending) {
      if (!sameAgent(state, paneId, record)) drop(paneId);
    }
    for (const [paneId, record] of sending) {
      if (!sameAgent(state, paneId, record)) drop(paneId);
    }
    stopIfIdle();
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

  const observeOf = async (state: AppState | null, paneId: string): Promise<HandoffBaseline> => {
    const pane = findPane(state, paneId);
    if (pane === null) return { ok: false, reason: "unreadable" };
    const source = store.chatSource(paneId);
    if (!pane.chat || source === null) return { ok: false, reason: "no_chat" };
    if (pane.agentStatus === "working") return { ok: false, reason: "source_working" };
    const toplevel = await toplevelOf(paneId);
    if (toplevel === null) return { ok: false, reason: "not_git" };
    return { ok: true, observation: { paneId, toplevel, source, status: pane.agentStatus } };
  };

  const observe = async (paneId: string): Promise<HandoffBaseline> =>
    observeOf(await store.refresh().catch(() => null), paneId);

  const baseline = async (sourcePaneId: string, targetPaneId: string): Promise<HandoffBaseline> =>
    sourcePaneId === targetPaneId ? { ok: false, reason: "same_pane" } : observe(sourcePaneId);

  // 結果が不明でも再送しない。拒否されたら通常入力（pane.send_input）へ倒さない
  // （docs/adr/agent-input.md）。
  const send = async (
    targetPaneId: string,
    base: HandoffBaseline,
    agent: AgentKind,
    agentName: string,
  ): Promise<HandoffResult> => {
    if (!base.ok) return skipped(base.reason);
    if (git === undefined) return skipped("not_git");
    const startedAt = clock();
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

    // 応答の予算を使い切った。本文は預かり、送り直せるようにする。
    const pendingRecord = (): PendingHandoff => ({
      text,
      agent,
      agentName,
      observation,
      source: store.chatSource(targetPaneId),
    });
    if (overBudget(startedAt)) {
      keep(targetPaneId, pendingRecord());
      return skipped("slow");
    }

    // 最後の照合を始める余裕が無ければ、送らずに預かりを残す。
    if (remainingWait(startedAt) < HANDOFF_RECHECK_RESERVE_MS) {
      keep(targetPaneId, pendingRecord());
      return skipped("slow");
    }

    // 状態の取り直しも予算の内側で打ち切る。取れなければ、送らずに預かりを残す。
    const latest = await refreshWithin(remainingWait(startedAt));
    if (latest === null) {
      keep(targetPaneId, pendingRecord());
      return skipped("slow");
    }

    // 同じ値に戻る遷移と、この照合の後の TUI 操作は防げない（docs/adr/agent-input.md）。
    const [now, targetNow] = await Promise.all([
      observeOf(latest, observation.paneId),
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

    const budget = remainingWait(startedAt);
    if (budget <= 0) {
      keep(targetPaneId, pendingRecord());
      return skipped("slow");
    }
    try {
      await panes.prompt({ paneId: targetPaneId, text, expectName: agentName, budgetMs: budget });
      return { result: "sent" };
    } catch (error) {
      // 待つ間にペインの相手が入れ替わった。本文は預からず、送り直させない。
      if (isAgentChanged(error)) return skipped("changed");
      // Herdr の応答で拒否と分かったものだけを「送らなかった」にする。期限切れや切断は
      // 届いたかどうか分からない。拒否だけ本文を預かり、後から送り直せるようにする。
      if (error instanceof HerdrError) {
        keep(targetPaneId, {
          text,
          agent,
          agentName,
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
    if (sending.has(targetPaneId)) return skipped("no_pending");
    const record = pending.get(targetPaneId);
    if (record === undefined) return skipped("no_pending");
    const startedAt = clock();

    // 古い要求が、同じペインの新しい起動の預かりを消したり、その本文を送ったりしないよう、
    // 破棄と送信は最初に読んだレコードが今も同じときだけ行う。
    const owned = () => pending.get(targetPaneId) === record;
    const invalidate = () => {
      if (owned()) drop(targetPaneId);
    };

    const state = await refreshWithin(remainingWait(startedAt));
    if (state === null) return skipped("slow");
    const pane = findPane(state, targetPaneId);
    // 種別だけでは同じペインの入れ替わりを防げない。拒否したときに報告されていた会話と
    // 比べ、変わっていれば送らない。
    const source = store.chatSource(targetPaneId);
    if (
      pane === null ||
      pane.agent !== record.agent ||
      pane.agentStatus === "working" ||
      !sameSource(source, record.source)
    ) {
      invalidate();
      return skipped("changed");
    }

    // 照会に時間がかかり続けると、client の期限の外で拒否を返すことになる。以降の照会は
    // 打ち切り、預かりを残したまま「送り直せる」結果を返す。
    if (overBudget(startedAt)) return skipped("slow");

    if (source !== null) {
      const chat = await readChat(source, { refreshMissing: true });
      if (chat.kind === "unreadable") return skipped("unreadable");
      // transcript がまだ無いのは、何も送っていない起動直後の会話。
      if (chat.kind === "ok" && chat.snapshot.messages.length > 0) {
        invalidate();
        return skipped("changed");
      }
    }

    if (overBudget(startedAt)) return skipped("slow");

    // 会話を読む間にも状態は動く。送り先の状態と引継ぎ元を、同じ再取得から確かめる
    // （docs/adr/agent-input.md）。
    const latest = await refreshWithin(remainingWait(startedAt));
    if (latest === null) return skipped("slow");
    const targetPane = findPane(latest, targetPaneId);
    if (
      targetPane === null ||
      targetPane.agent !== record.agent ||
      targetPane.agentStatus === "working"
    ) {
      invalidate();
      return skipped("changed");
    }
    if (remainingWait(startedAt) < HANDOFF_RECHECK_RESERVE_MS) return skipped("slow");
    const now = await observeOf(latest, record.observation.paneId);
    if (!now.ok) {
      invalidate();
      return skipped("changed");
    }
    const target = await toplevelOf(targetPaneId);
    if (target === null) {
      invalidate();
      return skipped("not_git");
    }
    if (target !== record.observation.toplevel) {
      invalidate();
      return skipped("different_checkout");
    }
    if (
      now.observation.toplevel !== record.observation.toplevel ||
      now.observation.status !== record.observation.status ||
      !sameChatSource(now.observation.source, record.observation.source) ||
      newSessions.waiting(now.observation.paneId, now.observation.source)
    ) {
      invalidate();
      return skipped("changed");
    }

    // observe の再取得で送り先の会話 ID が変わることがある。表示が変わらないと onChange は
    // 発火しないので、空と確認した会話が今も同じかをここで読み直す。
    if (!sameSource(store.chatSource(targetPaneId), source)) {
      invalidate();
      return skipped("changed");
    }

    // 予算を使い切っていれば、預かりを残したまま「送り直せる」結果を返す。
    const budget = remainingWait(startedAt);
    if (budget <= 0) return skipped("slow");

    // 預かりを取ってから送る。同じペインへの再送要求が重なっても、送るのは 1 回だけ。
    if (!owned()) return skipped("no_pending");
    pending.delete(targetPaneId);
    sending.set(targetPaneId, record);
    try {
      await panes.prompt({
        paneId: targetPaneId,
        text: record.text,
        expectName: record.agentName,
        budgetMs: budget,
      });
      finishSending(targetPaneId, record);
      return { result: "sent" };
    } catch (error) {
      const restorable = sending.get(targetPaneId) === record;
      finishSending(targetPaneId, record);
      if (error instanceof HerdrError) {
        // 待つ間に相手が入れ替わった。送り直せる本文ではないので預かりを戻さない。
        if (isAgentChanged(error)) return skipped("changed");
        // 送る前に断られた。送信中に終了・入れ替わり・通常入力が無ければ、預かりを戻す。
        if (restorable && pending.get(targetPaneId) === undefined) keep(targetPaneId, record);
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

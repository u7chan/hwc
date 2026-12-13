import { expect, test } from "bun:test";
import type { ChatMessage, ChatSnapshot } from "../server/chat/contract";
import { CHAT_POLL_ACTIVE_MS, CHAT_POLL_IDLE_MS } from "./requests/chat";
import {
  agentInfo,
  awaitsFirstTurn,
  chatPollDelay,
  latestReplyAt,
  newSessionPending,
  newSessionReset,
  newSessionSnapshot,
  paneBody,
  pendingCard,
  pollOnStatusChange,
  shellCopyText,
} from "./chat";

const snapshot: ChatSnapshot = {
  etag: "abc",
  messages: [{ id: "m1", role: "user", text: "hello", at: 1_000 }],
  model: "pi-large",
  effort: "high",
  truncated: false,
  context: null,
  compaction: null,
};

const empty: ChatSnapshot = { ...snapshot, messages: [] };

test("a working pane is read more often than an idle one", () => {
  expect(chatPollDelay("working", "visible")).toBe(CHAT_POLL_ACTIVE_MS);
  expect(chatPollDelay("idle", "visible")).toBe(CHAT_POLL_IDLE_MS);
  // 要対応でも読む頻度は待機と同じ。返答は止まっている。
  expect(chatPollDelay("blocked", "visible")).toBe(CHAT_POLL_IDLE_MS);
});

test("a hidden page stops reading the conversation", () => {
  expect(chatPollDelay("working", "hidden")).toBeNull();
  expect(chatPollDelay("idle", "hidden")).toBeNull();
});

test("a turn that starts while the pane waits is read without waiting", () => {
  // idle の 5 秒待機中に working へ変わる。予約を待たずに読む。
  expect(pollOnStatusChange({ last: "idle", next: "working", visible: true })).toBe("load");
  expect(pollOnStatusChange({ last: "blocked", next: "working", visible: true })).toBe("load");
});

test("the end of a turn is read without waiting", () => {
  expect(pollOnStatusChange({ last: "working", next: "done", visible: true })).toBe("load");
  expect(pollOnStatusChange({ last: "working", next: "idle", visible: true })).toBe("load");
});

test("the first load is not asked for twice", () => {
  // マウント直後とペイン切替直後は、最初の取得と同じ状態でここへ来る。
  expect(pollOnStatusChange({ last: "working", next: "working", visible: true })).toBe("ignore");
  expect(pollOnStatusChange({ last: "idle", next: "idle", visible: true })).toBe("ignore");
});

test("a status change does not read while the page is hidden", () => {
  expect(pollOnStatusChange({ last: "idle", next: "working", visible: false })).toBe("ignore");
});

test("the terminal output is shown until the conversation is readable", () => {
  expect(
    paneBody({ chat: false, blocked: false, failed: false, snapshot, showTerminal: false }),
  ).toEqual({ kind: "output" });
  // 要対応でも、応答待ちが読めなければ端末を見る。
  expect(
    paneBody({ chat: true, blocked: true, failed: false, snapshot, showTerminal: false }),
  ).toEqual({ kind: "output" });
  expect(
    paneBody({ chat: true, blocked: false, failed: true, snapshot: null, showTerminal: false }),
  ).toEqual({ kind: "output" });
});

test("only a late-reporting agent that hwc started and that has no session yet opens empty", () => {
  for (const agent of ["agy", "codex"] as const) {
    const started = { agent, chat: false, launchedByHwc: true as const };
    expect(awaitsFirstTurn(started)).toBe(true);
    // 会話 ID が付けば、読める会話が正になる。
    expect(awaitsFirstTurn({ ...started, chat: true })).toBe(false);
    // 外で起動したペインは、会話 ID が付くまで実物の会話を隠さない。
    expect(awaitsFirstTurn({ agent, chat: false })).toBe(false);
  }
  // Claude と pi は起動時から会話の在り処を報告する。
  for (const agent of ["claude", "opencode", "pi"] as const) {
    expect(awaitsFirstTurn({ agent, chat: false, launchedByHwc: true })).toBe(false);
  }
  expect(awaitsFirstTurn({ agent: null, chat: false, launchedByHwc: true })).toBe(false);
});

test("a chosen terminal view replaces a readable conversation, and only that", () => {
  expect(
    paneBody({ chat: true, blocked: false, failed: false, snapshot, showTerminal: true }),
  ).toEqual({ kind: "output" });
  // 読み込み中も、選んだ端末出力を骨組みで隠さない。
  expect(
    paneBody({ chat: true, blocked: false, failed: false, snapshot: null, showTerminal: true }),
  ).toEqual({ kind: "output" });
  // 選んでいなければ会話のまま。
  expect(
    paneBody({ chat: true, blocked: false, failed: false, snapshot, showTerminal: false }),
  ).toEqual({ kind: "chat", snapshot });
});

test("a blocked pane keeps the conversation only while a pending prompt is readable", () => {
  const waiting: ChatSnapshot = {
    ...snapshot,
    pending: { kind: "tool", toolUseId: "t1", tool: "Bash", summary: "touch /tmp/demo" },
  };
  expect(
    paneBody({ chat: true, blocked: true, failed: false, snapshot: waiting, showTerminal: false }),
  ).toEqual({
    kind: "chat",
    snapshot: waiting,
  });
  // カードから「端末出力を見る」を押した間だけ端末へ切り替える。
  expect(
    paneBody({ chat: true, blocked: true, failed: false, snapshot: waiting, showTerminal: true }),
  ).toEqual({
    kind: "output",
  });
});

const agyQuestion: ChatSnapshot = {
  ...snapshot,
  pending: {
    kind: "question",
    toolUseId: "agy:1",
    tool: "ask_question",
    questions: [
      {
        question: "好きな色は？",
        header: null,
        multiSelect: false,
        options: [{ label: "赤", description: null }],
      },
    ],
  },
};

test("an Antigravity question card is shown whatever Herdr's status is", () => {
  // Herdr は 2 ページ目以降や Write-in の入力中を blocked にしない。BFF が端末の
  // ダイアログと重ねて確かめた待ちだけが pending になる。
  expect(pendingCard(agyQuestion, false)).toEqual(agyQuestion.pending ?? null);
  expect(pendingCard(agyQuestion, true)).toEqual(agyQuestion.pending ?? null);
  expect(
    paneBody({
      chat: true,
      blocked: false,
      failed: false,
      snapshot: agyQuestion,
      showTerminal: false,
    }),
  ).toEqual({ kind: "chat", snapshot: agyQuestion });
  // カードから端末へ切り替えた間は、blocked でなくても端末出力。
  expect(
    paneBody({
      chat: true,
      blocked: false,
      failed: false,
      snapshot: agyQuestion,
      showTerminal: true,
    }),
  ).toEqual({ kind: "output" });
});

test("the pending card is shown only while Herdr reports blocked", () => {
  const waiting: ChatSnapshot = {
    ...snapshot,
    pending: { kind: "tool", toolUseId: "t1", tool: "Bash", summary: null },
  };
  // ツールが実行中の間も末尾は tool_use なので、pending だけでは人間待ちと決められない。
  expect(pendingCard(waiting, false)).toBeNull();
  expect(pendingCard(waiting, true)).toEqual(waiting.pending ?? null);
  expect(pendingCard(snapshot, true)).toBeNull();
  expect(pendingCard(null, true)).toBeNull();
});

test("the conversation replaces the skeleton once a snapshot arrives", () => {
  expect(
    paneBody({ chat: true, blocked: false, failed: false, snapshot: null, showTerminal: false }),
  ).toEqual({ kind: "skeleton" });
  expect(
    paneBody({ chat: true, blocked: false, failed: false, snapshot, showTerminal: false }),
  ).toEqual({ kind: "chat", snapshot });
});

test("an empty conversation is still a conversation", () => {
  expect(
    paneBody({ chat: true, blocked: false, failed: false, snapshot: empty, showTerminal: false }),
  ).toEqual({ kind: "chat", snapshot: empty });
});

test("a new session immediately hides the old history and usage without changing the snapshot", () => {
  const previous: ChatSnapshot = {
    ...snapshot,
    truncated: true,
    context: { tokens: 40_000, window: 200_000 },
    usage: { input: 39_000, output: 1_000, cacheRead: 0, cacheWrite: 0, reasoning: null },
    compaction: { at: 900, tokensBefore: 50_000, summary: "previous", index: 0 },
    pending: { kind: "tool", toolUseId: "t1", tool: "Bash", summary: null },
  };
  const original = structuredClone(previous);
  // 応答待ちも literal で作るので、/new の直後はカードを出さない。
  expect(newSessionSnapshot(previous)).toEqual({
    ...empty,
    truncated: false,
    context: null,
    compaction: null,
  });
  expect(previous).toEqual(original);
});

test("a new session can be displayed before any conversation has loaded", () => {
  expect(newSessionSnapshot(null)).toEqual({
    etag: "",
    messages: [],
    model: null,
    effort: null,
    truncated: false,
    context: null,
    compaction: null,
  });
});

test("a new session in an endpoint pane is still an endpoint conversation", () => {
  expect(newSessionSnapshot({ ...snapshot, endpointSession: true }).endpointSession).toBe(true);
});

test("unchanged or unavailable history cannot bring back the previous conversation", () => {
  const reset = newSessionReset(snapshot, 2_000);
  expect(newSessionPending(reset, snapshot)).toBe(true);
  expect(newSessionPending(reset, null)).toBe(true);
});

test("a changed etag is not a new session while any old message remains", () => {
  const previous: ChatSnapshot = {
    ...snapshot,
    messages: [...snapshot.messages, { id: "a1", role: "agent", text: "reply", at: 1_100 }],
  };
  const reset = newSessionReset(previous, 2_000);
  expect(newSessionPending(reset, { ...previous, etag: "metadata-change" })).toBe(true);
  expect(newSessionPending(reset, { ...snapshot, etag: "older-read" })).toBe(true);
  expect(
    newSessionPending(reset, {
      ...snapshot,
      etag: "appended",
      messages: [...snapshot.messages, { id: "u2", role: "user", text: "later", at: 2_100 }],
    }),
  ).toBe(true);
});

test("an empty or already started new session replaces the local new view", () => {
  const reset = newSessionReset(snapshot, 2_000);
  expect(newSessionPending(reset, { ...empty, etag: "new-empty" })).toBe(false);
  expect(
    newSessionPending(reset, {
      ...snapshot,
      etag: "new-started",
      messages: [{ id: "u2", role: "user", text: "next conversation", at: 2_100 }],
    }),
  ).toBe(false);
});

test("the old compaction alone still belongs to the previous session", () => {
  const previous: ChatSnapshot = {
    ...empty,
    compaction: { at: 900, tokensBefore: 50_000, summary: "previous", index: 0 },
  };
  const reset = newSessionReset(previous, 2_000);
  expect(newSessionPending(reset, { ...previous, etag: "metadata-change" })).toBe(true);
  expect(newSessionPending(reset, { ...empty, etag: "new-empty" })).toBe(false);
});

test("without an initial snapshot, history predating the command stays hidden", () => {
  const reset = newSessionReset(null, 2_000);
  expect(newSessionPending(reset, snapshot)).toBe(true);
  expect(
    newSessionPending(reset, {
      ...empty,
      compaction: { at: 900, tokensBefore: 50_000, summary: "previous", index: 0 },
    }),
  ).toBe(true);
  expect(newSessionPending(reset, empty)).toBe(false);
  expect(
    newSessionPending(reset, {
      ...snapshot,
      messages: [{ id: "u2", role: "user", text: "next conversation", at: 2_100 }],
    }),
  ).toBe(false);
});

test("model and effort are shown only when the session has them", () => {
  expect(agentInfo(null)).toBeNull();
  expect(agentInfo({ ...snapshot, model: null, effort: null })).toBeNull();
  expect(agentInfo(snapshot)).toEqual({ model: "pi-large", effort: "high" });
  expect(agentInfo({ ...snapshot, model: "pi-large", effort: null })).toEqual({
    model: "pi-large",
    effort: null,
  });
  expect(agentInfo({ ...snapshot, model: null, effort: "low" })).toEqual({
    model: null,
    effort: "low",
  });
});

test("the latest reply is the last agent-side message, not a user turn or a task notification", () => {
  const message = (id: string, role: ChatMessage["role"], at: number): ChatMessage => ({
    id,
    role,
    text: id,
    at,
  });
  expect(latestReplyAt([])).toBeNull();
  expect(latestReplyAt([message("u1", "user", 1_000)])).toBeNull();
  expect(latestReplyAt([message("a1", "agent", 1_000), message("u1", "user", 2_000)])).toBe(1_000);
  // 失敗したターンも、エージェントから返ってきた結果として数える。
  expect(latestReplyAt([message("a1", "agent", 1_000), message("e1", "error", 3_000)])).toBe(3_000);
  // 背景タスクの完了通知は応答ではない。プレビュー中に届いても新着にしない。
  expect(latestReplyAt([message("a1", "agent", 1_000), message("t1", "task", 4_000)])).toBe(1_000);
  expect(latestReplyAt([message("t1", "task", 4_000)])).toBeNull();
});

test("copying shell output joins stdout and stderr", () => {
  const output: ChatMessage = {
    id: "s1",
    role: "shell",
    shellKind: "output",
    text: "out",
    shellStderr: "err",
    at: 1,
  };
  expect(shellCopyText(output)).toBe("out\nerr");
  expect(shellCopyText({ ...output, text: "" })).toBe("err");
  const { shellStderr: _, ...stdoutOnly } = output;
  expect(shellCopyText(stdoutOnly)).toBe("out");
  expect(shellCopyText({ ...stdoutOnly, text: "" })).toBe("");
});

test("a new conversation hides the old cache expiry", () => {
  const previous: ChatSnapshot = {
    ...snapshot,
    cacheExpiresAt: 9_999_999,
  };
  expect(newSessionSnapshot(previous)).toEqual({
    etag: "abc",
    messages: [],
    model: "pi-large",
    effort: "high",
    truncated: false,
    context: null,
    compaction: null,
  });
});

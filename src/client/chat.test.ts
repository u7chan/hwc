import { expect, test } from "bun:test";
import type { ChatMessage, ChatSnapshot } from "../server/chat/contract";
import type { PendingMessage } from "./chat";
import { CHAT_POLL_ACTIVE_MS, CHAT_POLL_IDLE_MS } from "./requests/chat";
import {
  agentInfo,
  ANSWER_ECHO_GRACE_MS,
  awaitsFirstTurn,
  answerEchoReleaseAt,
  answerEchoReleased,
  chatPollDelay,
  chatRows,
  compactionInsertIndex,
  echoInsertIndex,
  idleEchoExpired,
  isPendingConfirmed,
  latestReplyAt,
  latestUserAt,
  newSessionPending,
  newSessionReset,
  newSessionSnapshot,
  paneBody,
  pendingCard,
  PENDING_TURN_GRACE_MS,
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

const pending: PendingMessage = {
  id: "pending-1",
  role: "user",
  text: "  steer  ",
  at: 1_000_000,
  from: 990_000,
  waiting: true,
  after: 0,
  command: false,
};

test("the latest user message sets the pending baseline", () => {
  const messages: ChatMessage[] = [
    { id: "u1", role: "user", text: "old", at: 100 },
    { id: "a1", role: "agent", text: "reply", at: 200 },
    { id: "u2", role: "user", text: "last", at: 300 },
  ];
  expect(latestUserAt(messages)).toBe(300);
  expect(latestUserAt([])).toBe(0);
  expect(latestUserAt(messages.filter((message) => message.role === "agent"))).toBe(0);
});

test("a pending message is confirmed by a new user message after its baseline", () => {
  expect(
    isPendingConfirmed(pending, [{ id: "m2", role: "user", text: "steer", at: pending.from + 1 }]),
  ).toBe(true);
  expect(
    isPendingConfirmed(pending, [{ id: "m2", role: "user", text: "steer", at: pending.from }]),
  ).toBe(false);
  expect(
    isPendingConfirmed(pending, [{ id: "m2", role: "agent", text: "steer", at: pending.from + 1 }]),
  ).toBe(false);
  // ask_user の回答として合成された user 行は、通常送信の確定に使わない。
  expect(
    isPendingConfirmed(pending, [
      { id: "m2", role: "user", text: "steer", at: pending.from + 1, synthetic: true },
    ]),
  ).toBe(false);
  expect(isPendingConfirmed(pending, [])).toBe(false);
});

test("a `!` shell input confirms a pending message, its output does not", () => {
  const input: ChatMessage = {
    id: "s1",
    role: "shell",
    shellKind: "input",
    text: "ls",
    at: pending.from + 1,
  };
  expect(isPendingConfirmed(pending, [input])).toBe(true);
  expect(isPendingConfirmed(pending, [{ ...input, shellKind: "output" }])).toBe(false);
});

test("an earlier `!` shell input does not confirm the next send", () => {
  const messages: ChatMessage[] = [
    { id: "u1", role: "user", text: "old", at: 100 },
    { id: "s1", role: "shell", shellKind: "input", text: "ls", at: 200 },
    { id: "s2", role: "shell", shellKind: "output", text: "a.ts", at: 201 },
  ];
  // 出力の行は送信ではない。入力の行までを、送信の基準として数える。
  expect(latestUserAt(messages)).toBe(200);
  const next: PendingMessage = { ...pending, from: latestUserAt(messages) };
  expect(isPendingConfirmed(next, messages)).toBe(false);
  expect(
    isPendingConfirmed(next, [
      ...messages,
      { id: "s3", role: "shell", shellKind: "input", text: "pwd", at: 300 },
    ]),
  ).toBe(true);
});

test("a command echo of `!cmd` is replaced by the same shell input, even when it arrives late", () => {
  const echo: PendingMessage = { ...pending, text: "  !ls -la  ", waiting: false, command: true };
  const input = (text: string, at: number): ChatMessage => ({
    id: `s${at}`,
    role: "shell",
    shellKind: "input",
    text,
    at,
  });
  expect(isPendingConfirmed(echo, [input("ls -la", echo.from + 1)])).toBe(true);
  // 別のコマンド、古い入力、出力の行では置き換えない。
  expect(isPendingConfirmed(echo, [input("pwd", echo.from + 1)])).toBe(false);
  expect(isPendingConfirmed(echo, [input("ls -la", echo.from)])).toBe(false);
  expect(
    isPendingConfirmed(echo, [{ ...input("ls -la", echo.from + 1), shellKind: "output" }]),
  ).toBe(false);
  // `!` で始まらない送信（/reload など）は、同じ本文のシェル入力でも置き換えない。
  const reload: PendingMessage = { ...echo, text: "/reload" };
  expect(isPendingConfirmed(reload, [input("/reload", echo.from + 1)])).toBe(false);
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

test("an answer echo leaves only when the same question is synthesized", () => {
  const answer: PendingMessage = {
    ...pending,
    waiting: false,
    text: "青",
    answer: true,
    toolUseId: "q2",
  };
  expect(
    isPendingConfirmed(answer, [
      {
        id: "a2",
        role: "user",
        text: " 青 ",
        at: pending.from + 1,
        synthetic: true,
        askId: "q2",
      },
    ]),
  ).toBe(true);
  // TUI が別の回答を採用しても、同じ質問の結果なら畳む。
  expect(
    isPendingConfirmed(answer, [
      {
        id: "a2",
        role: "user",
        text: "赤",
        at: pending.from + 1,
        synthetic: true,
        askId: "q2",
      },
    ]),
  ).toBe(true);
  // 別の質問の合成回答では畳まない。
  expect(
    isPendingConfirmed(answer, [
      {
        id: "a1",
        role: "user",
        text: "赤",
        at: pending.from + 1,
        synthetic: true,
        askId: "q1",
      },
    ]),
  ).toBe(false);
  // 同じ本文の通常 user 発話では畳まない。
  expect(
    isPendingConfirmed(answer, [{ id: "a2", role: "user", text: "青", at: pending.from + 1 }]),
  ).toBe(false);
  // 合成した質問と回答でも、askId を持たないもの（askId の無い保存済みセッション）では畳まない。
  expect(
    isPendingConfirmed(answer, [
      { id: "ask:k1:question", role: "agent", text: "Q2", at: pending.from + 1, synthetic: true },
      { id: "ask:k1:answer", role: "user", text: "青", at: pending.from + 2, synthetic: true },
    ]),
  ).toBe(false);
});

test("an answer echo is released when its question is no longer pending", () => {
  const answer: PendingMessage = {
    ...pending,
    waiting: false,
    answer: true,
    toolUseId: "q1",
  };
  expect(answerEchoReleased(answer, "q1")).toBe(false);
  expect(answerEchoReleased(answer, "q2")).toBe(true);
  expect(answerEchoReleased(answer, undefined)).toBe(true);
  // 通常の送信控えは pending の質問 ID を持たないので対象外。
  expect(answerEchoReleased({ ...pending, toolUseId: "q1" }, "q2")).toBe(false);

  // 一度解放した期限は、次の質問が来ても延びない。
  const released = { ...answer, answerReleaseAt: 5_000 };
  expect(answerEchoReleaseAt(released, "q2", 9_000)).toBe(5_000);
  expect(answerEchoReleaseAt({ ...answer, answerReleaseAt: undefined }, "q2", 9_000)).toBe(
    9_000 + ANSWER_ECHO_GRACE_MS,
  );
  // pending が同じ質問に戻ったら期限を外す。
  expect(answerEchoReleaseAt(released, "q1", 9_000)).toBeUndefined();
});

test("an echo whose pane never started working expires after the turn grace", () => {
  const idle: PendingMessage = { ...pending, waiting: false, at: 1_000_000 };
  expect(idleEchoExpired(idle, idle.at + PENDING_TURN_GRACE_MS - 1)).toBe(false);
  expect(idleEchoExpired(idle, idle.at + PENDING_TURN_GRACE_MS)).toBe(true);
  // 実行中に送った echo はターンの終了で畳む。猶予では消さない。
  expect(idleEchoExpired({ ...idle, waiting: true }, idle.at + 60_000)).toBe(false);
});

test("a command echo leaves only when the session records the same text", () => {
  const command: PendingMessage = { ...pending, waiting: false, text: "/reload", command: true };
  // 次の通常のメッセージでは消さない。コマンドの控えを履歴に残すため。
  expect(
    isPendingConfirmed(command, [
      { id: "m2", role: "user", text: "next message", at: pending.from + 1 },
    ]),
  ).toBe(false);
  expect(
    isPendingConfirmed(command, [
      { id: "m2", role: "user", text: " /reload ", at: pending.from + 1 },
    ]),
  ).toBe(true);
  // ask_user の合成回答が同じ文言でも、コマンド控えは消さない。
  expect(
    isPendingConfirmed(command, [
      {
        id: "m2",
        role: "user",
        text: "/reload",
        at: pending.from + 1,
        synthetic: true,
      },
    ]),
  ).toBe(false);
  // 送信前からあった同じ文言は、そのコマンドの発話ではない。
  expect(
    isPendingConfirmed(command, [{ id: "m2", role: "user", text: "/reload", at: pending.from }]),
  ).toBe(false);
});

test("a command echo stays after the messages it was sent after", () => {
  const messages: ChatMessage[] = [
    { id: "u1", role: "user", text: "first", at: 100 },
    { id: "a1", role: "agent", text: "reply", at: 200 },
  ];
  const command: PendingMessage = {
    ...pending,
    id: "command-1",
    text: "/reload",
    at: 300,
    waiting: false,
    after: 2,
    command: true,
  };
  // 次の発話が届いても、コマンドは送った位置（2 件の後ろ）に残る。
  const rows = chatRows(
    [...messages, { id: "u2", role: "user", text: "next", at: 400 }],
    [command],
  );
  expect(rows.map((row) => `${row.echo}:${row.message.id}`)).toEqual([
    "none:u1",
    "none:a1",
    "command:command-1",
    "none:u2",
  ]);
  expect(rows[2]!.seen).toBe(2);
});

test("commands keep their send order and pending echoes stay at the end", () => {
  const messages: ChatMessage[] = [{ id: "u1", role: "user", text: "first", at: 100 }];
  const first: PendingMessage = {
    ...pending,
    id: "c1",
    command: true,
    waiting: false,
    after: 0,
    at: 200,
  };
  const second: PendingMessage = {
    ...pending,
    id: "c2",
    command: true,
    waiting: false,
    after: 0,
    at: 300,
  };
  const tail: PendingMessage = { ...pending, id: "p1" };
  expect(
    chatRows(messages, [first, second, tail]).map((row) => `${row.echo}:${row.message.id}`),
  ).toEqual(["command:c1", "command:c2", "none:u1", "pending:p1"]);
});

test("an anchor past the loaded messages falls back to the end", () => {
  const messages: ChatMessage[] = [{ id: "u1", role: "user", text: "first", at: 100 }];
  const command: PendingMessage = { ...pending, id: "c1", command: true, after: 9 };
  expect(chatRows(messages, [command]).map((row) => row.message.id)).toEqual(["u1", "c1"]);
});

test("the compaction line sits at its message boundary", () => {
  const messages: ChatMessage[] = [
    { id: "u1", role: "user", text: "first", at: 100 },
    { id: "u2", role: "user", text: "second", at: 200 },
  ];
  expect(compactionInsertIndex([], null)).toBeNull();
  expect(compactionInsertIndex(chatRows(messages, []), 1)).toBe(1);
  // 末尾の圧縮は送信中の echo より前。
  const tail: PendingMessage = { ...pending, id: "p1" };
  expect(compactionInsertIndex(chatRows(messages, [tail]), 2)).toBe(2);
  // 同じ境界のコマンドの控えは、圧縮より前。
  const command: PendingMessage = {
    ...pending,
    id: "c1",
    command: true,
    waiting: false,
    after: 2,
  };
  expect(compactionInsertIndex(chatRows(messages, [command, tail]), 2)).toBe(3);
});

test("a running compaction echo stays after the messages and before later echoes", () => {
  const messages: ChatMessage[] = [
    { id: "u1", role: "user", text: "first", at: 100 },
    { id: "a1", role: "agent", text: "reply", at: 200 },
  ];
  const command: PendingMessage = {
    ...pending,
    id: "c1",
    command: true,
    waiting: false,
    after: 2,
    at: 250,
  };
  const later: PendingMessage = { ...pending, id: "p1", waiting: false, at: 400 };
  const rows = chatRows(messages, [command, later]);
  expect(echoInsertIndex(rows, 300)).toBe(3);
  expect(echoInsertIndex(rows, 500)).toBe(rows.length);
  // メッセージの前に差し込まれたコマンドの控えより後ろに置く。
  const anchored: PendingMessage = {
    ...pending,
    id: "c2",
    command: true,
    waiting: false,
    after: 1,
    at: 50,
  };
  expect(echoInsertIndex(chatRows(messages, [anchored]), 10)).toBe(3);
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

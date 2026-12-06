import { expect, test } from "bun:test";
import type { ChatMessage } from "../server/chat/contract";
import {
  ANSWER_ECHO_GRACE_MS,
  answerEchoReleaseAt,
  answerEchoReleased,
  chatRows,
  compactionInsertIndex,
  echoInsertIndex,
  idleEchoExpired,
  isPendingConfirmed,
  latestUserAt,
  PENDING_TURN_GRACE_MS,
  type PendingMessage,
} from "./chat-echo";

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

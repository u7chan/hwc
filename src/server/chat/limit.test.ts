import { expect, test } from "bun:test";
import type { ChatMessage } from "./contract";
import {
  limitExecutions,
  limitMessages,
  MAX_CHAT_BYTES,
  MAX_CHAT_EXECUTIONS,
  MAX_EXECUTION_BYTES,
} from "./limit";

test("ask_user option labels count toward the chat byte budget", () => {
  // 本文は上限未満だが、選択肢を足すと超える。古い行を落として truncated を返す。
  const newest: ChatMessage = {
    id: "new",
    role: "agent",
    text: "x".repeat(MAX_CHAT_BYTES - 10),
    at: 2,
    askOptions: [{ label: "y".repeat(20), recommended: true, selected: false }],
  };
  const older: ChatMessage = { id: "old", role: "user", text: "old", at: 1 };

  expect(limitMessages([older, newest])).toEqual({ messages: [newest], truncated: true });
});

test("executions keep the newest and report truncation by count", () => {
  const messages: ChatMessage[] = [{ id: "m1", role: "user", text: "go", at: 1 }];
  const executions = Array.from({ length: MAX_CHAT_EXECUTIONS + 5 }, (_, index) => ({
    id: `c${index}`,
    command: `cmd ${index}`,
    cwd: null,
    status: "completed",
    exitCode: 0,
    at: index,
    afterId: "m1",
  }));
  const limited = limitExecutions(executions, messages, false);
  expect(limited.truncated).toBe(true);
  expect(limited.executions).toHaveLength(MAX_CHAT_EXECUTIONS);
  expect(limited.executions[0]?.id).toBe("c5");
  expect(limited.executions.at(-1)?.id).toBe(`c${MAX_CHAT_EXECUTIONS + 4}`);
});

test("executions drop the oldest by bytes but never drop the newest", () => {
  const messages: ChatMessage[] = [{ id: "m1", role: "user", text: "go", at: 1 }];
  const half = Math.floor(MAX_EXECUTION_BYTES / 2) + 1;
  const executions = ["a", "b", "c"].map((id, index) => ({
    id,
    command: "x".repeat(half),
    cwd: null,
    status: "completed",
    exitCode: 0,
    at: index,
    afterId: "m1",
  }));
  const limited = limitExecutions(executions, messages, false);
  // 1 件で上限を超えても、新しい側の 1 件は残す。
  expect(limited.executions.map((execution) => execution.id)).toEqual(["c"]);
  expect(limited.truncated).toBe(true);
});

test("an execution whose anchor message was dropped is removed", () => {
  const messages: ChatMessage[] = [{ id: "m2", role: "agent", text: "done", at: 2 }];
  const executions = [
    { id: "old", command: "a", cwd: null, status: "completed", exitCode: 0, at: 1, afterId: "m1" },
    { id: "new", command: "b", cwd: null, status: "completed", exitCode: 0, at: 2, afterId: "m2" },
  ];
  const limited = limitExecutions(executions, messages, false);
  expect(limited.executions.map((execution) => execution.id)).toEqual(["new"]);
  expect(limited.truncated).toBe(true);
  // 先頭（afterId が null）は、会話の先頭を落としていなければ残す。
  const head = [
    { id: "head", command: "a", cwd: null, status: "completed", exitCode: 0, at: 1, afterId: null },
  ];
  expect(
    limitExecutions(head, messages, false).executions.map((execution) => execution.id),
  ).toEqual(["head"]);
  expect(limitExecutions(head, messages, true).executions).toEqual([]);
});

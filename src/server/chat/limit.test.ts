import { expect, test } from "bun:test";
import type { ChatExecution, ChatMessage } from "./contract";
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

const execution = (
  overrides: Partial<ChatExecution> & Pick<ChatExecution, "id">,
): ChatExecution => ({
  tool: "command",
  summary: "bun test",
  cwd: null,
  status: "completed",
  exitCode: 0,
  at: 1,
  afterId: "m1",
  ...overrides,
});

test("executions keep the newest 200 when the conversation itself is intact", () => {
  const messages: ChatMessage[] = [{ id: "m1", role: "user", text: "go", at: 1 }];
  const executions = Array.from({ length: MAX_CHAT_EXECUTIONS + 5 }, (_, index) =>
    execution({ id: `c${index}`, at: index }),
  );
  const limited = limitExecutions(executions, messages, false);
  expect(limited).toHaveLength(MAX_CHAT_EXECUTIONS);
  expect(limited[0]?.id).toBe("c5");
  expect(limited.at(-1)?.id).toBe(`c${MAX_CHAT_EXECUTIONS + 4}`);
});

test("executions drop the oldest by bytes but never drop the newest", () => {
  const messages: ChatMessage[] = [{ id: "m1", role: "user", text: "go", at: 1 }];
  const half = Math.floor(MAX_EXECUTION_BYTES / 2) + 1;
  const executions = ["a", "b", "c"].map((id) => execution({ id, summary: "x".repeat(half) }));
  // 1 件で上限を超えても、新しい側の 1 件は残す。
  expect(limitExecutions(executions, messages, false).map((item) => item.id)).toEqual(["c"]);
});

test("an execution whose anchor message was dropped is removed", () => {
  const messages: ChatMessage[] = [{ id: "m2", role: "agent", text: "done", at: 2 }];
  const executions = [
    execution({ id: "old", afterId: "m1" }),
    execution({ id: "new", afterId: "m2" }),
  ];
  expect(limitExecutions(executions, messages, false).map((item) => item.id)).toEqual(["new"]);
  // 先頭（afterId が null）は、会話の先頭を落としていなければ残す。
  const head = [execution({ id: "head", afterId: null })];
  expect(limitExecutions(head, messages, false).map((item) => item.id)).toEqual(["head"]);
  expect(limitExecutions(head, messages, true)).toEqual([]);
});

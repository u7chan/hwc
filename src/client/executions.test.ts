import { expect, test } from "bun:test";
import type { ChatExecution } from "../server/chat/contract";
import {
  executionGroups,
  executionStatusLabel,
  executionStatusTone,
  executionTally,
} from "./executions";

const execution = (overrides: Partial<ChatExecution> = {}): ChatExecution => ({
  id: "t1/c1",
  tool: "command",
  summary: "bun test",
  cwd: "/work",
  status: "completed",
  exitCode: 0,
  at: 1_000,
  afterId: "t1/a1",
  ...overrides,
});

test("consecutive executions after the same message form one group", () => {
  const groups = executionGroups([
    execution({ id: "t1/c1" }),
    execution({ id: "t1/c2", status: "declined", exitCode: null }),
    execution({ id: "t2/c1", afterId: "t2/a1" }),
  ]);
  expect(groups.map((group) => group.afterId)).toEqual(["t1/a1", "t2/a1"]);
  expect(groups.map((group) => group.executions.length)).toEqual([2, 1]);
  expect(groups[0]?.key).toBe("exec:t1/c1");
});

test("an execution before every message keeps the head of the conversation", () => {
  expect(executionGroups([execution({ afterId: null })])[0]?.afterId).toBeNull();
});

test("the folded heading keeps Codex commands as 実行 N 件 and counts declined and failed apart", () => {
  expect(executionTally([execution()])).toEqual({ counts: "実行 1 件", declined: 0, failed: 0 });
  expect(
    executionTally([
      execution({ id: "a", status: "declined", exitCode: null }),
      execution({ id: "b", status: "failed", exitCode: 2 }),
      execution({ id: "c" }),
    ]),
  ).toEqual({ counts: "実行 3 件", declined: 1, failed: 1 });
});

test("other tools are counted by name in the order they first appear", () => {
  const tally = executionTally([
    execution({ id: "a", tool: "Read" }),
    execution({ id: "b", tool: "Grep" }),
    execution({ id: "c", tool: "Read", status: "failed", exitCode: null }),
    execution({ id: "d", tool: "Read" }),
  ]);
  expect(tally).toEqual({ counts: "Read ×3 · Grep ×1", declined: 0, failed: 1 });
});

test("the state the CLI wrote decides the mark, and an unknown state is not 'ok'", () => {
  expect(executionStatusTone(execution())).toBe("ok");
  expect(executionStatusLabel(execution())).toBe("完了");
  expect(executionStatusLabel(execution({ status: "failed", exitCode: 2 }))).toBe("失敗 2");
  expect(executionStatusLabel(execution({ status: "declined", exitCode: null }))).toBe("拒否");
  expect(executionStatusLabel(execution({ status: "inProgress", exitCode: null }))).toBe("実行中");
  // 状態が completed でも、終了コードが 0 でなければ失敗として出す。
  expect(executionStatusTone(execution({ exitCode: 1 }))).toBe("failed");
  // 知らない状態は完了にせず、不明として出す。
  expect(executionStatusTone(execution({ status: "unknown", exitCode: null }))).toBe("unknown");
  expect(executionStatusLabel(execution({ status: "unknown", exitCode: null }))).toBe("不明");
});

import { expect, test } from "bun:test";
import type { ChatMessage, ChatUsage } from "./contract";
import type {
  SessionAskQuestion,
  SessionAskResult,
  SessionEntry,
  SessionToolCall,
  SessionToolResult,
} from "./pi-entry";
import { foldMessages, latestValues, pairAsks } from "./pi-projection";
import { callId, pairToolResults, toolExecutions } from "./pi-tool-calls";

const entry = (fields: Partial<SessionEntry> & { id: string }): SessionEntry => ({
  parentId: null,
  messages: [],
  askQuestions: [],
  askResults: [],
  toolCalls: [],
  toolResults: [],
  model: null,
  provider: null,
  effort: null,
  usageTokens: null,
  usage: null,
  invalidatesUsage: false,
  compactionEntry: false,
  compaction: null,
  ...fields,
});

const message = (id: string, role: ChatMessage["role"], text: string): ChatMessage => ({
  id,
  role,
  text,
  at: 0,
});

const question = (toolCallId = "call_ask"): SessionAskQuestion => ({
  toolCallId,
  question: "どれにしますか？",
  options: ["赤", "青"],
  recommended: "赤",
  at: 1,
});

const result = (
  toolCallId = "call_ask",
  fields: Partial<SessionAskResult> = {},
): SessionAskResult => ({
  toolCallId,
  status: "answered",
  askId: "ask-1",
  kind: "option",
  answer: "青",
  at: 2,
  ...fields,
});

const usage = (input: number): ChatUsage => ({
  input,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  reasoning: null,
});

test("pairs a result only with the call that precedes it", () => {
  // 中断した呼び出しの result が遅れて書かれても、後から同じ toolCallId で始まった
  // 呼び出しの回答にしない。
  const early = result("call_same", { askId: "ask-early" });
  const call = question("call_same");
  const pairing = pairAsks([
    entry({ id: "r0", askResults: [early] }),
    entry({ id: "a1", messages: [message("a1", "agent", "確認します。")], askQuestions: [call] }),
    entry({ id: "r1", askResults: [result("call_same", { askId: "ask-late" })] }),
  ]);

  expect(pairing.resultKeys.has(early)).toBe(false);
  expect(pairing.questionKeys.get(call)).toBe("a1:call_same:0");
  expect(pairing.askIds.get("a1:call_same:0")).toBe("ask-late");
  expect([...pairing.answered]).toEqual(["a1:call_same:0"]);
});

test("an answered result without an answer does not complete the question", () => {
  // 空の回答は本文が無い。回答済みとして履歴に合成せず、pending カードに残す。
  const pairing = pairAsks([
    entry({ id: "a1", askQuestions: [question()] }),
    entry({ id: "r1", askResults: [result("call_ask", { answer: null })] }),
  ]);

  expect(pairing.resultKeys.size).toBe(1);
  expect(pairing.results.get("a1:call_ask:0")?.answer).toBeNull();
  expect(pairing.answered.size).toBe(0);
});

test("a compaction hides the ask pair before its kept entry", () => {
  const call = question();
  const answer = result();
  const branch = [
    entry({ id: "a1", messages: [message("a1", "agent", "確認します。")], askQuestions: [call] }),
    entry({ id: "r1", askResults: [answer] }),
    entry({ id: "u2", messages: [message("u2", "user", "続けて")] }),
    entry({
      id: "c1",
      compactionEntry: true,
      compaction: { summary: "so far", firstKeptEntryId: "u2", tokensBefore: 10, at: 3 },
    }),
  ];

  const history = foldMessages(branch, pairAsks(branch));

  expect(history.messages.map((item) => item.id)).toEqual(["u2"]);
  expect(history.beforeCompaction).toBe(1);
  expect(history.compaction).toEqual({ at: 3, tokensBefore: 10, summary: "so far" });
});

test("a kept ask pair counts toward the rule position", () => {
  // 合成した Q&A も会話の行なので、区切りの件数に含める。
  const branch = [
    entry({ id: "a1", askQuestions: [question()] }),
    entry({ id: "r1", askResults: [result()] }),
    entry({ id: "u2", messages: [message("u2", "user", "続けて")] }),
    entry({
      id: "c1",
      compactionEntry: true,
      compaction: { summary: "so far", firstKeptEntryId: "a1", tokensBefore: 10, at: 3 },
    }),
  ];

  const history = foldMessages(branch, pairAsks(branch));

  expect(history.messages.map((item) => item.id)).toEqual([
    "ask:a1:call_ask:0:question",
    "ask:a1:call_ask:0:answer",
    "u2",
  ]);
  expect(history.beforeCompaction).toBe(3);
});

test("has no latest values for an empty branch", () => {
  expect(latestValues([])).toEqual({
    model: null,
    provider: null,
    effort: null,
    tokens: null,
    usage: null,
  });
});

test("takes each latest value from its own last entry", () => {
  // 値を持たない entry を挟んでも、それぞれ最後に現れた値が残る。
  const latest = latestValues([
    entry({ id: "a1", model: "model-a", provider: "p", effort: "high" }),
    entry({ id: "m1", model: "model-b", provider: "p", usageTokens: 100, usage: usage(100) }),
    entry({ id: "t1", effort: "low" }),
    entry({ id: "u1", messages: [message("u1", "user", "next")] }),
  ]);

  expect(latest).toEqual({
    model: "model-b",
    provider: "p",
    effort: "low",
    tokens: 100,
    usage: usage(100),
  });
});

test("an invalidation after the last usage clears it", () => {
  // 圧縮より後の回答が無い間は、いまのコンテキスト量が分からない。model と effort は
  // 変わらず最新の値を使う。
  const latest = latestValues([
    entry({ id: "a1", model: "model-a", provider: "p", usageTokens: 100, usage: usage(100) }),
    entry({ id: "m1", model: "model-b", provider: "p" }),
    entry({ id: "e1", effort: "low" }),
    entry({ id: "c1", invalidatesUsage: true }),
  ]);

  expect(latest).toEqual({
    model: "model-b",
    provider: "p",
    effort: "low",
    tokens: null,
    usage: null,
  });
});

const toolCall = (toolCallId: string, tool = "bash"): SessionToolCall => ({
  toolCallId,
  tool,
  summary: `${tool} ${toolCallId}`,
  at: 5,
});

const toolResult = (
  toolCallId: string,
  fields: Partial<SessionToolResult> = {},
): SessionToolResult => ({
  toolCallId,
  isError: false,
  launch: false,
  ...fields,
});

test("a tool result pairs only with a call of the same batch", () => {
  const early = toolCall("call_same");
  const late = toolCall("call_same");
  const finished = toolResult("call_same");
  const paired = pairToolResults([
    entry({ id: "a1", toolCalls: [early] }),
    entry({ id: "u2", messages: [message("u2", "user", "続けて")] }),
    entry({ id: "a2", toolCalls: [late] }),
    entry({ id: "r2", toolResults: [finished] }),
  ]);

  expect(paired.has(early)).toBe(false);
  expect(paired.get(late)).toBe(finished);
});

test("results with the same id are taken in order, one per call", () => {
  const first = toolCall("dup");
  const second = toolCall("dup");
  const one = toolResult("dup");
  const two = toolResult("dup", { isError: true });
  const paired = pairToolResults([
    entry({ id: "a1", toolCalls: [first, second] }),
    entry({ id: "r1", toolResults: [one] }),
    entry({ id: "r2", toolResults: [two] }),
    entry({ id: "r3", toolResults: [toolResult("dup")] }),
  ]);

  expect(paired.get(first)).toBe(one);
  expect(paired.get(second)).toBe(two);
});

test("the same toolCallId in two entries gives two ids that differ from every row", () => {
  const first = toolCall("call_1");
  const second = toolCall("call_1");
  const branch = [
    entry({ id: "a1", toolCalls: [first] }),
    entry({ id: "r1", toolResults: [toolResult("call_1")] }),
    entry({ id: "a2", toolCalls: [second] }),
    entry({ id: "r2", toolResults: [toolResult("call_1")] }),
  ];
  const history = foldMessages(branch, pairAsks(branch));
  const executions = toolExecutions(history.calls, pairToolResults(branch), history.dedicated);

  expect(executions.map((execution) => execution.id)).toEqual(["a1:call_1", "a2:call_1"]);
  expect(callId("a1", "call_1")).toBe(executions[0]?.id);
});

test("a block never anchors to a launch row, a Q&A row or an entry that made no row", () => {
  const ask = question("call_ask");
  const branch = [
    entry({ id: "u1", messages: [message("u1", "user", "go")] }),
    entry({
      id: "a1",
      messages: [message("a1", "agent", "確認します。")],
      askQuestions: [ask],
      toolCalls: [toolCall("call_ask", "ask_user")],
    }),
    entry({ id: "r1", askResults: [result("call_ask")], toolResults: [toolResult("call_ask")] }),
    entry({
      id: "l1",
      messages: [
        {
          ...message("l1", "launch", ""),
          launch: {
            launched: true,
            agent: "pi",
            role: null,
            requested: "x",
            model: null,
            effort: null,
          },
        },
      ],
      toolResults: [toolResult("call_launch", { launch: true })],
    }),
    entry({ id: "a2", toolCalls: [toolCall("call_bash")] }),
  ];
  const history = foldMessages(branch, pairAsks(branch));

  expect(history.messages.map((item) => item.id)).toEqual([
    "u1",
    "a1",
    "ask:a1:call_ask:0:question",
    "ask:a1:call_ask:0:answer",
    "l1",
  ]);
  expect(history.calls.map((item) => [item.call.toolCallId, item.afterId])).toEqual([
    ["call_ask", "a1"],
    ["call_bash", "a1"],
  ]);
  expect([...history.dedicated]).toEqual(["a1:call_ask"]);
});

test("a call paired with a launch notice or a Q&A row is not an execution", () => {
  const launch = toolCall("call_launch", "hwc: launch_agent");
  const bash = toolCall("call_bash");
  const branch = [
    entry({ id: "a1", toolCalls: [launch, bash] }),
    entry({ id: "r1", toolResults: [toolResult("call_launch", { launch: true })] }),
    entry({ id: "r2", toolResults: [toolResult("call_bash")] }),
  ];
  const history = foldMessages(branch, pairAsks(branch));

  expect(
    toolExecutions(history.calls, pairToolResults(branch), history.dedicated).map(
      (execution) => execution.id,
    ),
  ).toEqual(["a1:call_bash"]);
});

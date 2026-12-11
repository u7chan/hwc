import { expect, test } from "bun:test";
import { LAUNCH_AGENT_TOOL } from "../../shared/launch-notice";
import { snapshotOf } from "./claude-projection";
import { parseTranscript } from "./claude-transcript";
import type { ChatExecution } from "./contract";
import { MAX_CHAT_EXECUTIONS, MAX_CHAT_MESSAGES } from "./limit";
import { TOOL_SUMMARY_MAX } from "./tool-call";

const BASE = Date.parse("2026-01-01T09:00:00.000Z");

// 上から順に parentUuid でつなぐ。1 つの API メッセージは block ごとに別 entry で書かれる。
type Step = { kind: "user" | "assistant"; uuid: string; content: unknown; extra?: object };

const userStep = (uuid: string, content: unknown, extra: object = {}): Step => ({
  kind: "user",
  uuid,
  content,
  extra,
});
const assistantStep = (uuid: string, content: unknown[], extra: object = {}): Step => ({
  kind: "assistant",
  uuid,
  content,
  extra,
});

const text = (value: string) => ({ type: "text", text: value });
const use = (id: string, name: string, input: unknown = {}) => ({
  type: "tool_use",
  id,
  name,
  input,
});
const result = (id: string, isError = false) => ({
  type: "tool_result",
  tool_use_id: id,
  content: "ok",
  ...(isError ? { is_error: true } : {}),
});

function entriesOf(steps: readonly Step[]): unknown[] {
  let parentUuid: string | null = null;
  return steps.map((step, index) => {
    const entry: Record<string, unknown> = {
      type: step.kind,
      uuid: step.uuid,
      parentUuid,
      timestamp: new Date(BASE + index * 1_000).toISOString(),
      message:
        step.kind === "user"
          ? { role: "user", content: step.content }
          : {
              id: `msg-${step.uuid}`,
              role: "assistant",
              model: "claude-sonnet-5-5",
              content: step.content,
            },
      ...step.extra,
    };
    parentUuid = step.uuid;
    return entry;
  });
}

function project(entries: readonly unknown[], clipped = false) {
  const raw = entries.map((entry) => JSON.stringify(entry)).join("\n");
  return snapshotOf("session", parseTranscript(raw, clipped).entries, clipped).snapshot;
}

function conversation(steps: readonly Step[], clipped = false) {
  return project(entriesOf(steps), clipped);
}

const summary = (execution: ChatExecution) => `${execution.tool} ${execution.summary}`.trim();

test("two Reads in a row are two executions after the same message", () => {
  const snapshot = conversation([
    userStep("u1", "調べてください。"),
    assistantStep("a1", [text("読みます。")]),
    assistantStep("a2", [use("t1", "Read", { file_path: "/work/a.ts" })]),
    userStep("r1", [result("t1")]),
    assistantStep("a3", [use("t2", "Read", { file_path: "/work/b.ts" })]),
    userStep("r2", [result("t2")]),
  ]);

  expect(snapshot.executions?.map(summary)).toEqual(["Read /work/a.ts", "Read /work/b.ts"]);
  expect(snapshot.executions?.map((execution) => execution.afterId)).toEqual(["a1", "a1"]);
  expect(snapshot.executions?.[0]).toMatchObject({
    id: "t1",
    status: "completed",
    exitCode: null,
    cwd: null,
    at: BASE + 2_000,
  });
});

test("a turn made of tool_use alone anchors to the last message actually returned", () => {
  const snapshot = conversation([
    userStep("u1", "ファイルを読んでください。"),
    // 本文の無い tool_use だけの assistant は行にならない。その uuid を指してはいけない。
    assistantStep("a1", [use("t1", "Read", { file_path: "/work/a.ts" })]),
    userStep("r1", [result("t1")]),
    assistantStep("a2", [use("t2", "Grep", { pattern: "TODO" })]),
    userStep("r2", [result("t2")]),
    assistantStep("a3", [text("読みました。")]),
  ]);

  expect(snapshot.messages.map((message) => message.id)).toEqual(["u1", "a3"]);
  expect(snapshot.executions?.map((execution) => execution.afterId)).toEqual(["u1", "u1"]);
});

test("every execution points at a returned message that is not synthetic, or at the head", () => {
  const snapshot = conversation([
    assistantStep("a0", [use("t0", "Read", { file_path: "/work/head.ts" })]),
    userStep("r0", [result("t0")]),
    userStep("u1", "質問があります。"),
    assistantStep("a1", [text("聞きます。"), use("ask", "AskUserQuestion", askInput())]),
    userStep("r1", [result("ask")], {
      toolUseResult: { answers: { "どちらにしますか？": "A" } },
    }),
    assistantStep("a2", [use("t1", "Read", { file_path: "/work/a.ts" })]),
    userStep("r2", [result("t1")]),
  ]);

  const real = new Set(
    snapshot.messages.filter((message) => message.synthetic !== true).map((message) => message.id),
  );
  expect(snapshot.messages.some((message) => message.synthetic === true)).toBe(true);
  expect(snapshot.executions?.map((execution) => execution.afterId)).toEqual([null, "a1"]);
  for (const execution of snapshot.executions ?? []) {
    expect(execution.afterId === null || real.has(execution.afterId)).toBe(true);
  }
});

function askInput() {
  return {
    questions: [
      {
        question: "どちらにしますか？",
        header: "確認",
        multiSelect: false,
        options: [
          { label: "A", description: "a" },
          { label: "B", description: "b" },
        ],
      },
    ],
  };
}

test("an answered AskUserQuestion is the Q&A rows only, not an execution as well", () => {
  const snapshot = conversation([
    userStep("u1", "確認してください。"),
    assistantStep("a1", [use("ask", "AskUserQuestion", askInput())]),
    userStep("r1", [result("ask")], { toolUseResult: { answers: { "どちらにしますか？": "B" } } }),
  ]);

  expect(snapshot.messages.map((message) => message.id)).toEqual([
    "u1",
    "ask:ask:0:question",
    "ask:ask:0:answer",
  ]);
  expect(snapshot.executions).toEqual([]);
});

test("a question answered from the web is excluded the same way", () => {
  const snapshot = conversation([
    userStep("u1", "確認してください。"),
    assistantStep("a1", [use("ask", "AskUserQuestion", askInput())]),
    userStep("r1", [result("ask", true)]),
    userStep("i1", [text("[Request interrupted by user for tool use]")]),
    userStep("u2", "質問への回答:\nどちらにしますか？: A"),
  ]);

  expect(snapshot.messages.map((message) => message.synthetic === true)).toEqual([
    false,
    true,
    true,
  ]);
  expect(snapshot.executions).toEqual([]);
});

test("a question that got no answer made no row, so it stays in the block as a failure", () => {
  const snapshot = conversation([
    userStep("u1", "確認してください。"),
    assistantStep("a1", [use("ask", "AskUserQuestion", askInput())]),
    userStep("r1", [result("ask", true)]),
    userStep("i1", [text("[Request interrupted by user for tool use]")]),
    userStep("u2", "やっぱり別の方法にします。"),
  ]);

  expect(snapshot.messages.some((message) => message.synthetic === true)).toBe(false);
  expect(snapshot.executions).toMatchObject([
    { id: "ask", tool: "AskUserQuestion", summary: "", status: "failed", afterId: "u1" },
  ]);
});

const launched = JSON.stringify({
  launched: true,
  agent: "claude",
  role: "レビュー",
  requested: null,
  model: null,
  effort: null,
  target: "w1:p3",
});

test("a launch_agent that made its row is not an execution as well", () => {
  const snapshot = conversation([
    userStep("u1", "レビューを頼んでください。"),
    assistantStep("a1", [text("起動します。")]),
    assistantStep("a2", [use("launch", LAUNCH_AGENT_TOOL, { role: "レビュー" })]),
    userStep("r1", [{ ...result("launch"), content: [{ type: "text", text: launched }] }]),
    assistantStep("a3", [use("t1", "Read", { file_path: "/work/a.ts" })]),
    userStep("r2", [result("t1")]),
  ]);

  expect(snapshot.messages.map((message) => message.id)).toEqual(["u1", "a1", "launch:launch"]);
  // 起動結果の行は hwc が作った行なので、その後ろの実行もそれを指さない。
  expect(snapshot.executions).toMatchObject([{ id: "t1", tool: "Read", afterId: "a1" }]);
});

test("a rejected launch is a row too, while an error with no result body stays an execution", () => {
  const rejected = JSON.stringify({ launched: false, code: "rejected", message: "起動できません" });
  const snapshot = conversation([
    userStep("u1", "起動してください。"),
    assistantStep("a1", [use("l1", LAUNCH_AGENT_TOOL, {})]),
    userStep("r1", [{ ...result("l1"), content: [{ type: "text", text: rejected }] }]),
    assistantStep("a2", [use("l2", LAUNCH_AGENT_TOOL, {})]),
    userStep("r2", [{ ...result("l2", true), content: "Tool permission denied" }]),
  ]);

  expect(snapshot.messages.map((message) => message.id)).toEqual(["u1", "launch:l1"]);
  expect(snapshot.executions).toMatchObject([
    { id: "l2", tool: "hwc: launch_agent", status: "failed", afterId: "u1" },
  ]);
});

test("sub-agent tools are not mixed in, whether the tool_use or the tool_result is theirs", () => {
  const snapshot = conversation([
    userStep("u1", "任せます。"),
    assistantStep("a1", [use("main", "Task", { description: "調査" })]),
    assistantStep("s1", [use("side", "Bash", { command: "ls" })], { isSidechain: true }),
    userStep("sr1", [result("side")], { isSidechain: true }),
    userStep("r1", [result("main")]),
    assistantStep("a2", [text("終わりました。")]),
  ]);

  expect(snapshot.executions?.map(summary)).toEqual(["Task 調査"]);
});

test("a tool_use whose result is not recorded yet is not shown", () => {
  const snapshot = conversation([
    userStep("u1", "実行してください。"),
    assistantStep("a1", [
      use("done", "Bash", { command: "ls" }),
      use("open", "Bash", { command: "sleep 60" }),
    ]),
    userStep("r1", [result("done")]),
  ]);

  expect(snapshot.executions?.map((execution) => execution.id)).toEqual(["done"]);
});

test("an error result is a failure, and a missing error flag is a success", () => {
  const snapshot = conversation([
    userStep("u1", "実行してください。"),
    assistantStep("a1", [
      use("t1", "Bash", { command: "false" }),
      use("t2", "Bash", { command: "true" }),
    ]),
    userStep("r1", [result("t1", true), result("t2")]),
  ]);

  expect(snapshot.executions?.map((execution) => execution.status)).toEqual([
    "failed",
    "completed",
  ]);
  // transcript は失敗と拒否を区別しないので、declined は作らない。
  expect(snapshot.executions?.some((execution) => execution.status === "declined")).toBe(false);
});

test("an MCP tool folds to server: tool, and the exclusion and summary use the raw name", () => {
  const snapshot = conversation([
    userStep("u1", "委譲してください。"),
    assistantStep("a1", [
      use("t1", "mcp__hwc__delegate", { target: "w1:p2", message: "秘密の本文" }),
      use("t2", "mcp__hwc__delegate_reply", { target: "w1:p1", message: "別の本文" }),
      use("t3", "mcp__other__Read", { file_path: "/work/a.ts" }),
      use("t4", "SomethingNew", { command: "ls" }),
      use("t5", "mcp__broken", {}),
    ]),
    userStep("r1", [result("t1"), result("t2"), result("t3"), result("t4"), result("t5")]),
  ]);

  expect(snapshot.executions?.map((execution) => [execution.tool, execution.summary])).toEqual([
    ["hwc: delegate", ""],
    ["hwc: delegate_reply", ""],
    ["other: Read", ""],
    ["SomethingNew", ""],
    ["mcp__broken", ""],
  ]);
  expect(JSON.stringify(snapshot)).not.toContain("秘密の本文");
});

test("only the table's field becomes the summary, and a body never reaches the client", () => {
  const body = "本文のコード".repeat(30);
  const snapshot = conversation([
    userStep("u1", "直してください。"),
    assistantStep("a1", [
      use("t1", "Bash", { command: "bun test\n  --bail", description: "テストを走らせる" }),
      use("t2", "Edit", { file_path: "/work/a.ts", old_string: body, new_string: `${body}!` }),
      use("t3", "Write", { file_path: "/work/b.ts", content: body }),
      use("t4", "Grep", { pattern: "TODO", path: "/work" }),
      use("t5", "WebFetch", { url: "https://example.com/a", prompt: body }),
      use("t6", "Task", { description: "調査する", prompt: body }),
    ]),
    userStep(
      "r1",
      [1, 2, 3, 4, 5, 6].map((index) => result(`t${index}`)),
    ),
  ]);

  expect(snapshot.executions?.map(summary)).toEqual([
    "Bash bun test --bail",
    "Edit /work/a.ts",
    "Write /work/b.ts",
    "Grep TODO",
    "WebFetch https://example.com/a",
    "Task 調査する",
  ]);
  expect(JSON.stringify(snapshot)).not.toContain("本文のコード");
});

test("a summary is cut at 200 code points", () => {
  const snapshot = conversation([
    userStep("u1", "実行してください。"),
    assistantStep("a1", [use("t1", "Bash", { command: "😀".repeat(TOOL_SUMMARY_MAX + 20) })]),
    userStep("r1", [result("t1")]),
  ]);

  expect(Array.from(snapshot.executions?.[0]?.summary ?? "")).toHaveLength(TOOL_SUMMARY_MAX);
});

test("order follows the history even when the clock goes backwards", () => {
  const entries = entriesOf([
    userStep("u1", "実行してください。"),
    assistantStep("a1", [use("t1", "Read", { file_path: "/work/a.ts" })]),
    userStep("r1", [result("t1")]),
    assistantStep("a2", [use("t2", "Read", { file_path: "/work/b.ts" })]),
    userStep("r2", [result("t2")]),
  ]) as { timestamp: string }[];
  // 後の tool_use のほうが早い時刻を持つ。
  entries[3]!.timestamp = new Date(BASE - 60_000).toISOString();

  const snapshot = project(entries);

  expect(snapshot.executions?.map((execution) => execution.id)).toEqual(["t1", "t2"]);
  expect(snapshot.executions?.[1]?.at).toBe(BASE - 60_000);
});

test("tools from before a compaction stay, on the same branch as their rows", () => {
  const before = entriesOf([
    userStep("u1", "最初の依頼です。"),
    assistantStep("a1", [text("読みます。")]),
    assistantStep("a2", [use("t1", "Read", { file_path: "/work/old.ts" })]),
    userStep("r1", [result("t1")]),
  ]);
  const after = entriesOf([
    userStep("u2", "続けてください。"),
    assistantStep("a3", [use("t2", "Read", { file_path: "/work/new.ts" })]),
    userStep("r2", [result("t2")]),
  ]) as Record<string, unknown>[];
  after[0]!.parentUuid = "summary-1";
  const boundary = {
    type: "system",
    subtype: "compact_boundary",
    uuid: "boundary-1",
    parentUuid: null,
    logicalParentUuid: "r1",
    timestamp: new Date(BASE + 10_000).toISOString(),
  };
  const summaryEntry = {
    type: "user",
    uuid: "summary-1",
    parentUuid: "boundary-1",
    isCompactSummary: true,
    timestamp: new Date(BASE + 11_000).toISOString(),
    message: { role: "user", content: "要約です。" },
  };

  const snapshot = project([...before, boundary, summaryEntry, ...after]);

  expect(snapshot.executions?.map((execution) => [execution.id, execution.afterId])).toEqual([
    ["t1", "a1"],
    ["t2", "u2"],
  ]);
  const ids = new Set(snapshot.messages.map((message) => message.id));
  expect(snapshot.executions?.every((execution) => ids.has(execution.afterId ?? ""))).toBe(true);
});

test("a tool_use on another branch is not shown", () => {
  const trunk = entriesOf([
    userStep("u1", "最初です。"),
    assistantStep("a1", [use("old", "Bash", { command: "rm" })]),
    userStep("r1", [result("old")]),
  ]);
  const fork = entriesOf([
    userStep("u2", "やり直しです。"),
    assistantStep("a2", [use("new", "Bash", { command: "ls" })]),
    userStep("r2", [result("new")]),
  ]) as Record<string, unknown>[];
  fork[0]!.parentUuid = "u1";

  const snapshot = project([...trunk, ...fork]);

  expect(snapshot.executions?.map((execution) => execution.id)).toEqual(["new"]);
});

test("beyond 200 the oldest are dropped and only the execution flag says so", () => {
  const steps: Step[] = [userStep("u1", "たくさん実行してください。")];
  for (let index = 0; index < MAX_CHAT_EXECUTIONS + 5; index += 1) {
    steps.push(
      assistantStep(`a${index}`, [use(`t${index}`, "Bash", { command: `echo ${index}` })]),
      userStep(`r${index}`, [result(`t${index}`)]),
    );
  }

  const snapshot = conversation(steps);

  expect(snapshot.executions).toHaveLength(MAX_CHAT_EXECUTIONS);
  expect(snapshot.executions?.[0]?.id).toBe("t5");
  expect(snapshot.executionsTruncated).toBe(true);
  expect(snapshot.truncated).toBe(false);
});

test("exactly 200 are all kept and the flag stays off", () => {
  const steps: Step[] = [userStep("u1", "実行してください。")];
  for (let index = 0; index < MAX_CHAT_EXECUTIONS; index += 1) {
    steps.push(
      assistantStep(`a${index}`, [use(`t${index}`, "Bash", { command: `echo ${index}` })]),
      userStep(`r${index}`, [result(`t${index}`)]),
    );
  }

  const snapshot = conversation(steps);

  expect(snapshot.executions).toHaveLength(MAX_CHAT_EXECUTIONS);
  expect(snapshot).not.toHaveProperty("executionsTruncated");
});

test("an execution whose anchor message fell off the conversation limit is not returned", () => {
  const steps: Step[] = [
    assistantStep("early", [use("t-head", "Read", { file_path: "/work/head.ts" })]),
    userStep("r-head", [result("t-head")]),
    userStep("u0", "最初の発言"),
    assistantStep("a0", [use("t-old", "Read", { file_path: "/work/old.ts" })]),
    userStep("r-old", [result("t-old")]),
  ];
  for (let index = 1; index <= MAX_CHAT_MESSAGES; index += 1)
    steps.push(userStep(`u${index}`, `発言 ${index}`));
  steps.push(
    assistantStep("a-last", [use("t-new", "Read", { file_path: "/work/new.ts" })]),
    userStep("r-new", [result("t-new")]),
  );

  const snapshot = conversation(steps);

  expect(snapshot.truncated).toBe(true);
  // 先頭を指す実行も、目印が落ちた実行も出さない。会話の truncated が省略を伝える。
  expect(snapshot.executions?.map((execution) => execution.id)).toEqual(["t-new"]);
  expect(snapshot.executions?.[0]?.afterId).toBe(`u${MAX_CHAT_MESSAGES}`);
  expect(snapshot).not.toHaveProperty("executionsTruncated");
});

test("a transcript clipped at its head does not keep an execution before the first message", () => {
  const steps = [
    assistantStep("a0", [use("t0", "Read", { file_path: "/work/a.ts" })]),
    userStep("r0", [result("t0")]),
    userStep("u1", "続きです。"),
  ];

  expect(conversation(steps, false).executions?.map((execution) => execution.id)).toEqual(["t0"]);
  expect(conversation(steps, true).executions).toEqual([]);
});

test("a conversation without tool calls still carries an empty list", () => {
  const snapshot = conversation([
    userStep("u1", "こんにちは"),
    assistantStep("a1", [text("はい")]),
  ]);

  expect(snapshot.executions).toEqual([]);
  expect(snapshot).not.toHaveProperty("executionsTruncated");
});

test("the executions are part of the etag", () => {
  const steps = [
    userStep("u1", "実行してください。"),
    assistantStep("a1", [use("t1", "Read", {})]),
  ];
  const open = conversation(steps);
  const done = conversation([...steps, userStep("r1", [result("t1")])]);

  expect(open.executions).toEqual([]);
  expect(done.executions).toHaveLength(1);
  expect(done.etag).not.toBe(open.etag);
});

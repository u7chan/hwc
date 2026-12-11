import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatSnapshot } from "./contract";
import { MAX_CHAT_EXECUTIONS, MAX_CHAT_MESSAGES } from "./limit";
import { createChatClient } from "./pi";
import { TOOL_SUMMARY_MAX } from "./tool-call";

let dir: string;
let fileCount = 0;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "hwc-pi-tools-"));
  fileCount = 0;
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const header = JSON.stringify({ type: "session", version: 3, id: "session-1", cwd: "/work/app" });

const line = (id: string, parentId: string | null, message: unknown): string =>
  JSON.stringify({
    type: "message",
    id,
    parentId,
    timestamp: "2026-01-01T00:00:01.000Z",
    message,
  });

const user = (id: string, parentId: string | null, content: string): string =>
  line(id, parentId, { role: "user", content, timestamp: 1_700_000_000_000 });

const call = (id: string, name: string, args: unknown = {}) => ({
  type: "toolCall",
  id,
  name,
  arguments: args,
});

const assistant = (id: string, parentId: string | null, content: unknown[]): string =>
  line(id, parentId, { role: "assistant", content, timestamp: 1_700_000_000_001 });

const toolResult = (
  id: string,
  parentId: string,
  toolCallId: string,
  fields: Record<string, unknown> = {},
): string =>
  line(id, parentId, {
    role: "toolResult",
    toolCallId,
    toolName: "bash",
    content: [{ type: "text", text: "出力" }],
    isError: false,
    timestamp: 1_700_000_000_002,
    ...fields,
  });

async function snapshotOf(...lines: readonly string[]): Promise<ChatSnapshot> {
  fileCount += 1;
  const path = join(dir, `session-${fileCount}.jsonl`);
  await writeFile(path, [header, ...lines].map((entry) => `${entry}\n`).join(""));
  return createChatClient({ loadPiModels: async () => [] }).snapshot(path);
}

const shown = (snapshot: ChatSnapshot): string[] =>
  (snapshot.executions ?? []).map((execution) => `${execution.tool} ${execution.summary}`.trim());

test("bash, read and edit in one turn are three executions in a single block", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "直して"),
    assistant("a1", "u1", [
      { type: "text", text: "調べます。" },
      call("c1", "bash", { command: "bun run lint" }),
      call("c2", "read", { path: "docs/setup.md", offset: 1, limit: 50 }),
      call("c3", "edit", { path: "docs/setup.md", edits: [{ oldText: "秘密", newText: "別" }] }),
    ]),
    toolResult("r1", "a1", "c1"),
    toolResult("r2", "r1", "c2", { toolName: "read" }),
    toolResult("r3", "r2", "c3", { toolName: "edit" }),
  );

  expect(shown(snapshot)).toEqual([
    "bash bun run lint",
    "read docs/setup.md",
    "edit docs/setup.md",
  ]);
  expect(snapshot.executions?.map((execution) => execution.afterId)).toEqual(["a1", "a1", "a1"]);
  expect(snapshot.executions?.map((execution) => execution.status)).toEqual([
    "completed",
    "completed",
    "completed",
  ]);
  expect(snapshot.executionsTruncated).toBeUndefined();
});

test("a body or a diff never reaches the client", async () => {
  const secret = "SECRET-BODY";
  const snapshot = await snapshotOf(
    user("u1", null, "書いて"),
    assistant("a1", "u1", [
      call("c1", "write", { path: "notes.md", content: secret }),
      call("c2", "edit", { path: "notes.md", edits: [{ oldText: secret, newText: secret }] }),
      call("c3", "apply_patch", { input: `*** Begin Patch\n${secret}` }),
      call("c4", "exec_command", { cmd: "git status", workdir: "/work/app" }),
      call("c5", "exec", { code: secret }),
      call("c6", "fetch_content", { url: "https://example.com/a", prompt: secret }),
    ]),
    toolResult("r1", "a1", "c1"),
    toolResult("r2", "r1", "c2"),
    toolResult("r3", "r2", "c3"),
    toolResult("r4", "r3", "c4"),
    toolResult("r5", "r4", "c5"),
    toolResult("r6", "r5", "c6"),
  );

  expect(shown(snapshot)).toEqual([
    "write notes.md",
    "edit notes.md",
    "apply_patch",
    "exec_command git status",
    "exec",
    "fetch_content https://example.com/a",
  ]);
  expect(JSON.stringify(snapshot)).not.toContain(secret);
});

test("a turn made of toolCalls alone anchors to the last message actually returned", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "調べて"),
    assistant("a1", "u1", [call("c1", "read", { path: "a.md" })]),
    toolResult("r1", "a1", "c1"),
    assistant("a2", "r1", [call("c2", "read", { path: "b.md" })]),
    toolResult("r2", "a2", "c2"),
    assistant("a3", "r2", [{ type: "text", text: "読みました。" }]),
  );

  expect(snapshot.messages.map((message) => message.id)).toEqual(["u1", "a3"]);
  expect(snapshot.executions?.map((execution) => [execution.id, execution.afterId])).toEqual([
    ["a1:c1", "u1"],
    ["a2:c2", "u1"],
  ]);
});

test("an assistant with text anchors its own calls to that text", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "go"),
    assistant("a1", "u1", [{ type: "text", text: "確認" }, call("c1", "bash", { command: "ls" })]),
    toolResult("r1", "a1", "c1"),
  );

  expect(snapshot.executions?.map((execution) => execution.afterId)).toEqual(["a1"]);
});

test("a call before the first message anchors to the head", async () => {
  const snapshot = await snapshotOf(
    assistant("a1", null, [call("c1", "bash", { command: "ls" })]),
    toolResult("r1", "a1", "c1"),
    user("u1", "r1", "次"),
  );

  expect(snapshot.executions?.map((execution) => execution.afterId)).toEqual([null]);
});

const askPair = (toolCallId: string, parentId: string) => [
  assistant(`ask-${toolCallId}`, parentId, [
    call(toolCallId, "ask_user", { question: "どれにしますか？", options: ["赤", "青"] }),
  ]),
  toolResult(`ask-r-${toolCallId}`, `ask-${toolCallId}`, toolCallId, {
    toolName: "ask_user",
    content: [{ type: "text", text: "ユーザーの回答: 青" }],
    details: { status: "answered", kind: "option", askId: "q1" },
  }),
];

test("an answered ask_user is the Q&A rows only, not an execution as well", async () => {
  const [question, answer] = askPair("c-ask", "u1");
  const snapshot = await snapshotOf(
    user("u1", null, "決めて"),
    question ?? "",
    answer ?? "",
    assistant("a2", "ask-r-c-ask", [call("c2", "bash", { command: "ls" })]),
    toolResult("r2", "a2", "c2"),
  );

  expect(snapshot.messages.map((message) => message.role)).toEqual(["user", "agent", "user"]);
  expect(shown(snapshot)).toEqual(["bash ls"]);
  // 質問の行は合成。塊の位置にしない。
  expect(snapshot.executions?.map((execution) => execution.afterId)).toEqual(["u1"]);
});

test("an ask_user with no answer made no row, so it stays in the block", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "決めて"),
    assistant("a1", "u1", [call("c1", "ask_user", { question: "どれ？" })]),
    toolResult("r1", "a1", "c1", {
      toolName: "ask_user",
      isError: true,
      details: { status: "cancelled" },
    }),
  );

  expect(snapshot.executions).toMatchObject([
    { id: "a1:c1", tool: "ask_user", status: "failed", afterId: "u1" },
  ]);
});

const launched = JSON.stringify({ launched: true, agent: "pi", role: null, requested: "設計" });

test("a launch_agent that made its row is not an execution as well", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "起動して"),
    assistant("a1", "u1", [
      call("c1", "mcp__hwc__launch_agent", { name: "設計" }),
      call("c2", "bash", { command: "ls" }),
    ]),
    toolResult("r1", "a1", "c1", {
      toolName: "mcp__hwc__launch_agent",
      content: [{ type: "text", text: launched }],
    }),
    toolResult("r2", "r1", "c2"),
  );

  expect(snapshot.messages.map((message) => message.role)).toEqual(["user", "launch"]);
  expect(shown(snapshot)).toEqual(["bash ls"]);
  // 起動結果の行は hwc が作った行。塊の位置にしない。
  expect(snapshot.executions?.map((execution) => execution.afterId)).toEqual(["u1"]);
});

test("a launch_agent whose result is not a launch notice stays as a failure", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "起動して"),
    assistant("a1", "u1", [call("c1", "mcp__hwc__launch_agent", { name: "設計" })]),
    toolResult("r1", "a1", "c1", {
      toolName: "mcp__hwc__launch_agent",
      isError: true,
      content: [{ type: "text", text: "boom" }],
    }),
  );

  expect(snapshot.executions).toMatchObject([
    { tool: "hwc: launch_agent", status: "failed", afterId: "u1" },
  ]);
});

test("delegate and delegate_reply stay in the block with an empty summary", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "頼んで"),
    assistant("a1", "u1", [
      call("c1", "mcp__hwc__delegate", { target: "w1:p2", prompt: "秘密の本文" }),
      call("c2", "mcp__hwc__delegate_reply", { target: "w1:p1", body: "別の本文" }),
    ]),
    toolResult("r1", "a1", "c1", { toolName: "mcp__hwc__delegate" }),
    toolResult("r2", "r1", "c2", { toolName: "mcp__hwc__delegate_reply" }),
  );

  expect(snapshot.executions?.map((execution) => [execution.tool, execution.summary])).toEqual([
    ["hwc: delegate", ""],
    ["hwc: delegate_reply", ""],
  ]);
  expect(JSON.stringify(snapshot)).not.toContain("秘密の本文");
});

test("the same toolCallId in another turn is a separate execution with its own key", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "1"),
    assistant("a1", "u1", [call("call_1", "bash", { command: "echo one" })]),
    toolResult("r1", "a1", "call_1"),
    user("u2", "r1", "2"),
    assistant("a2", "u2", [call("call_1", "bash", { command: "echo two" })]),
    toolResult("r2", "a2", "call_1", { isError: true }),
  );

  expect(
    snapshot.executions?.map((execution) => [execution.id, execution.summary, execution.status]),
  ).toEqual([
    ["a1:call_1", "echo one", "completed"],
    ["a2:call_1", "echo two", "failed"],
  ]);
  const keys = [
    ...(snapshot.messages ?? []).map((message) => message.id),
    ...(snapshot.executions ?? []).map((execution) => execution.id),
  ];
  expect(new Set(keys).size).toBe(keys.length);
});

test("a toolCallId reused inside one entry is shown once", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "go"),
    assistant("a1", "u1", [
      call("dup", "bash", { command: "first" }),
      call("dup", "bash", { command: "second" }),
    ]),
    toolResult("r1", "a1", "dup"),
    toolResult("r2", "r1", "dup"),
  );

  expect(shown(snapshot)).toEqual(["bash first"]);
});

test("an abandoned call does not take the result of a later call with the same id", async () => {
  // 中断した batch の結果は書かれない。次の batch の同じ id の結果を、古い呼び出しにしない。
  const snapshot = await snapshotOf(
    user("u1", null, "1"),
    assistant("a1", "u1", [call("call_1", "bash", { command: "interrupted" })]),
    user("u2", "a1", "2"),
    assistant("a2", "u2", [call("call_1", "bash", { command: "finished" })]),
    toolResult("r2", "a2", "call_1"),
  );

  expect(shown(snapshot)).toEqual(["bash finished"]);
});

test("a call whose result is not recorded yet is not shown", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "go"),
    assistant("a1", "u1", [
      call("c1", "bash", { command: "done" }),
      call("c2", "bash", { command: "running" }),
    ]),
    toolResult("r1", "a1", "c1"),
  );

  expect(shown(snapshot)).toEqual(["bash done"]);
});

test("an error result is a failure and a missing flag is a success", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "go"),
    assistant("a1", "u1", [
      call("c1", "bash", { command: "a" }),
      call("c2", "bash", { command: "b" }),
    ]),
    toolResult("r1", "a1", "c1", { isError: true }),
    toolResult("r2", "r1", "c2", { isError: undefined }),
  );

  expect(snapshot.executions?.map((execution) => execution.status)).toEqual([
    "failed",
    "completed",
  ]);
});

test("broken calls and results are skipped without breaking the rest", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "go"),
    assistant("a1", "u1", [
      { type: "toolCall", name: "bash", arguments: { command: "no id" } },
      { type: "toolCall", id: "c-noname", arguments: {} },
      { type: "toolCall", id: "c-str", name: "bash", arguments: "not an object" },
      { type: "toolCall", id: "c-null", name: "bash", arguments: null },
      "garbage",
      call("c-ok", "bash", { command: "ok" }),
    ]),
    toolResult("r0", "a1", "c-noname"),
    toolResult("r1", "r0", "c-str"),
    toolResult("r2", "r1", "c-null"),
    line("r3", "r2", { role: "toolResult", content: [] }),
    toolResult("r4", "r3", "c-ok"),
  );

  // 引数が壊れていても、呼び出しと結果が揃っていれば、要約が空の実行になる。
  expect(shown(snapshot)).toEqual(["bash", "bash", "bash ok"]);
});

test("an MCP tool folds to server: tool, and an unknown name stays as written", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "go"),
    assistant("a1", "u1", [
      call("c1", "mcp__github__create_issue", { title: "秘密のタイトル" }),
      call("c2", "codemode", { code: "await tools.github.create_issue()" }),
      call("c3", "some_new_tool", { path: "x" }),
    ]),
    toolResult("r1", "a1", "c1"),
    toolResult("r2", "r1", "c2"),
    toolResult("r3", "r2", "c3"),
  );

  expect(snapshot.executions?.map((execution) => execution.tool)).toEqual([
    "github: create_issue",
    "codemode",
    "some_new_tool",
  ]);
  expect(snapshot.executions?.map((execution) => execution.summary)).toEqual(["", "", ""]);
});

test("a summary is one line cut at 200 code points", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "go"),
    assistant("a1", "u1", [
      call("c1", "bash", { command: `${"あ".repeat(300)}\nsecond line` }),
      call("c2", "bash", { command: `first\nsecond\tthird` }),
    ]),
    toolResult("r1", "a1", "c1"),
    toolResult("r2", "r1", "c2"),
  );

  expect(Array.from(snapshot.executions?.[0]?.summary ?? "")).toHaveLength(TOOL_SUMMARY_MAX);
  expect(snapshot.executions?.[1]?.summary).not.toMatch(/[\n\t]/);
});

test("an enormous argument neither breaks nor reaches the client", async () => {
  const huge = "x".repeat(2 * 1024 * 1024);
  const snapshot = await snapshotOf(
    user("u1", null, "go"),
    assistant("a1", "u1", [call("c1", "write", { path: "big.txt", content: huge })]),
    toolResult("r1", "a1", "c1"),
  );

  expect(shown(snapshot)).toEqual(["write big.txt"]);
  expect(JSON.stringify(snapshot).length).toBeLessThan(10_000);
});

test("order follows the history even when the clock goes backwards", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "go"),
    line("a1", "u1", {
      role: "assistant",
      timestamp: 1_700_000_009_000,
      content: [call("c1", "bash", { command: "later" })],
    }),
    toolResult("r1", "a1", "c1"),
    line("a2", "r1", {
      role: "assistant",
      timestamp: 1_700_000_001_000,
      content: [call("c2", "bash", { command: "earlier" })],
    }),
    toolResult("r2", "a2", "c2"),
  );

  expect(shown(snapshot)).toEqual(["bash later", "bash earlier"]);
  expect(snapshot.executions?.map((execution) => execution.at)).toEqual([
    1_700_000_009_000, 1_700_000_001_000,
  ]);
});

test("calls before a compaction's kept entry are not shown, and later ones are", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "古い依頼"),
    assistant("a1", "u1", [call("c1", "bash", { command: "old" })]),
    toolResult("r1", "a1", "c1"),
    user("u2", "r1", "残す依頼"),
    assistant("a2", "u2", [call("c2", "bash", { command: "kept" })]),
    toolResult("r2", "a2", "c2"),
    JSON.stringify({
      type: "compaction",
      id: "k1",
      parentId: "r2",
      timestamp: "2026-01-01T00:00:02.000Z",
      summary: "so far",
      firstKeptEntryId: "u2",
      tokensBefore: 10,
    }),
    user("u3", "k1", "圧縮後"),
    assistant("a3", "u3", [call("c3", "bash", { command: "after" })]),
    toolResult("r3", "a3", "c3"),
  );

  expect(snapshot.messages.map((message) => message.id)).toEqual(["u2", "u3"]);
  expect(snapshot.executions?.map((execution) => [execution.summary, execution.afterId])).toEqual([
    ["kept", "u2"],
    ["after", "u3"],
  ]);
});

test("a compaction whose kept entry is the tool-only turn anchors the first block to the head", async () => {
  const snapshot = await snapshotOf(
    user("u1", null, "古い"),
    assistant("a1", "u1", [call("c1", "bash", { command: "kept" })]),
    toolResult("r1", "a1", "c1"),
    JSON.stringify({
      type: "compaction",
      id: "k1",
      parentId: "r1",
      timestamp: "2026-01-01T00:00:02.000Z",
      summary: "so far",
      firstKeptEntryId: "a1",
      tokensBefore: 10,
    }),
  );

  expect(snapshot.messages).toEqual([]);
  expect(snapshot.executions?.map((execution) => [execution.summary, execution.afterId])).toEqual([
    ["kept", null],
  ]);
});

test("a call on an abandoned branch (after a rewind) is not shown", async () => {
  // u1 の下に 2 本の枝。葉は後から書いた枝にあるので、先の枝の呼び出しは混ぜない。
  const snapshot = await snapshotOf(
    user("u1", null, "go"),
    assistant("a1", "u1", [call("c1", "bash", { command: "abandoned" })]),
    toolResult("r1", "a1", "c1"),
    assistant("b1", "u1", [call("d1", "bash", { command: "current" })]),
    toolResult("s1", "b1", "d1"),
  );

  expect(shown(snapshot)).toEqual(["bash current"]);
});

test("beyond 200 the oldest are dropped and only the execution flag says so", async () => {
  const total = MAX_CHAT_EXECUTIONS + 5;
  const lines = [user("u1", null, "go")];
  let parent = "u1";
  for (let index = 0; index < total; index += 1) {
    lines.push(
      assistant(`a${index}`, parent, [call(`c${index}`, "bash", { command: `n${index}` })]),
    );
    lines.push(toolResult(`r${index}`, `a${index}`, `c${index}`));
    parent = `r${index}`;
  }
  const snapshot = await snapshotOf(...lines);

  expect(snapshot.executions).toHaveLength(MAX_CHAT_EXECUTIONS);
  expect(snapshot.executions?.[0]?.summary).toBe("n5");
  expect(snapshot.executionsTruncated).toBe(true);
  expect(snapshot.truncated).toBe(false);
});

test("exactly 200 are all kept and the flag stays off", async () => {
  const lines = [user("u1", null, "go")];
  let parent = "u1";
  for (let index = 0; index < MAX_CHAT_EXECUTIONS; index += 1) {
    lines.push(
      assistant(`a${index}`, parent, [call(`c${index}`, "bash", { command: `n${index}` })]),
    );
    lines.push(toolResult(`r${index}`, `a${index}`, `c${index}`));
    parent = `r${index}`;
  }
  const snapshot = await snapshotOf(...lines);

  expect(snapshot.executions).toHaveLength(MAX_CHAT_EXECUTIONS);
  expect(snapshot.executionsTruncated).toBeUndefined();
});

test("an execution whose anchor message fell off the conversation limit is not returned", async () => {
  const lines = [
    user("u0", null, "最初"),
    assistant("a0", "u0", [call("c0", "bash", { command: "oldest" })]),
  ];
  lines.push(toolResult("r0", "a0", "c0"));
  let parent = "r0";
  for (let index = 1; index <= MAX_CHAT_MESSAGES; index += 1) {
    lines.push(user(`u${index}`, parent, `m${index}`));
    parent = `u${index}`;
  }
  lines.push(assistant("aN", parent, [call("cN", "bash", { command: "newest" })]));
  lines.push(toolResult("rN", "aN", "cN"));
  const snapshot = await snapshotOf(...lines);

  expect(snapshot.truncated).toBe(true);
  expect(shown(snapshot)).toEqual(["bash newest"]);
  expect(snapshot.executions?.[0]?.afterId).toBe(`u${MAX_CHAT_MESSAGES}`);
  const ids = new Set(snapshot.messages.map((message) => message.id));
  for (const execution of snapshot.executions ?? []) {
    expect(execution.afterId === null || ids.has(execution.afterId)).toBe(true);
  }
});

test("every execution points at a returned message that is not synthetic, or at the head", async () => {
  const [question, answer] = askPair("c-ask", "r2");
  const snapshot = await snapshotOf(
    user("u1", null, "go"),
    assistant("a1", "u1", [
      { type: "text", text: "やります" },
      call("c1", "mcp__hwc__launch_agent", { name: "設計" }),
    ]),
    toolResult("r1", "a1", "c1", {
      toolName: "mcp__hwc__launch_agent",
      content: [{ type: "text", text: launched }],
    }),
    assistant("a2", "r1", [call("c2", "bash", { command: "ls" })]),
    toolResult("r2", "a2", "c2"),
    question ?? "",
    answer ?? "",
    assistant("a3", "ask-r-c-ask", [call("c3", "read", { path: "x" })]),
    toolResult("r3", "a3", "c3"),
  );

  const real = new Set(
    snapshot.messages
      .filter((message) => message.synthetic !== true && message.role !== "launch")
      .map((message) => message.id),
  );
  expect(snapshot.executions?.map((execution) => execution.afterId)).toEqual(["a1", "a1"]);
  for (const execution of snapshot.executions ?? []) {
    expect(execution.afterId === null || real.has(execution.afterId)).toBe(true);
  }
});

test("a conversation without tool calls still carries an empty list", async () => {
  const snapshot = await snapshotOf(user("u1", null, "hi"));

  expect(snapshot.executions).toEqual([]);
  expect(snapshot.executionsTruncated).toBeUndefined();
});

test("two thousand turns project in a single pass", async () => {
  const lines = [user("u1", null, "go")];
  let parent = "u1";
  for (let index = 0; index < 2000; index += 1) {
    lines.push(assistant(`a${index}`, parent, [call(`c${index}`, "read", { path: `f${index}` })]));
    lines.push(toolResult(`r${index}`, `a${index}`, `c${index}`, { toolName: "read" }));
    parent = `r${index}`;
  }
  const started = performance.now();
  const snapshot = await snapshotOf(...lines);

  expect(snapshot.executions).toHaveLength(MAX_CHAT_EXECUTIONS);
  expect(performance.now() - started).toBeLessThan(2_000);
});

test("the executions are part of the etag", async () => {
  const first = await snapshotOf(user("u1", null, "go"));
  const second = await snapshotOf(
    user("u1", null, "go"),
    assistant("a1", "u1", [call("c1", "bash", { command: "ls" })]),
    toolResult("r1", "a1", "c1"),
  );

  expect(second.etag).not.toBe(first.etag);
});

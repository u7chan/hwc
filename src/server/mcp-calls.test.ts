import { afterEach, expect, test } from "bun:test";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpCallEntry } from "../shared/mcp";
import { MCP_ARG_HEAD_CHARS, MCP_CALL_LIMIT, createMcpCallLog, summarizeArgs } from "./mcp-calls";

const roots: string[] = [];

function tempPath(name = "calls.jsonl"): string {
  const root = mkdtempSync(join(tmpdir(), "hwc-mcp-calls-"));
  roots.push(root);
  const path = join(root, "mcp", name);
  mkdirSync(join(root, "mcp"), { recursive: true });
  return path;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function entry(n: number): McpCallEntry {
  return {
    at: n,
    tool: "delegate",
    pane: "w1:p1",
    via: "header",
    ms: 1,
    ok: true,
    args: {},
  };
}

test("reads back what was appended, newest first", () => {
  const log = createMcpCallLog(tempPath());

  log.append(entry(1));
  log.append(entry(2));

  expect(log.read().map((item) => item.at)).toEqual([2, 1]);
});

test("orders by the time the call started, even when a slow call finished after a later one", () => {
  const log = createMcpCallLog(tempPath());

  log.append(entry(200));
  log.append(entry(100));

  expect(log.read().map((item) => item.at)).toEqual([200, 100]);
});

test("a log that was never written is empty, and unreadable files do not throw", () => {
  expect(createMcpCallLog(tempPath()).read()).toEqual([]);

  const broken = tempPath();
  appendFileSync(broken, '{not json}\n\n{"tool":"delegate"}\n', { flag: "w" });
  expect(createMcpCallLog(broken).read()).toEqual([]);
});

test(`keeps the newest ${MCP_CALL_LIMIT} entries and drops the rest from the file`, () => {
  const path = tempPath();
  const log = createMcpCallLog(path);
  for (let n = 1; n <= MCP_CALL_LIMIT + 5; n += 1) log.append(entry(n));

  const calls = log.read();

  expect(calls).toHaveLength(MCP_CALL_LIMIT);
  expect(calls[0]!.at).toBe(MCP_CALL_LIMIT + 5);
  expect(calls.at(-1)!.at).toBe(6);
  expect(readFileSync(path, "utf8").trimEnd().split("\n")).toHaveLength(MCP_CALL_LIMIT);
});

test("a file left longer than the limit is trimmed on the next append", () => {
  const path = tempPath();
  const longer = Array.from({ length: MCP_CALL_LIMIT + 3 }, (_, index) =>
    JSON.stringify(entry(index)),
  );
  writeFileSync(path, `${longer.join("\n")}\n`);

  const log = createMcpCallLog(path);
  log.append(entry(999));

  expect(log.read()).toHaveLength(MCP_CALL_LIMIT);
  expect(log.read()[0]!.at).toBe(999);
});

test("a write that cannot happen does not throw, because the call itself must not fail", () => {
  const root = mkdtempSync(join(tmpdir(), "hwc-mcp-calls-"));
  roots.push(root);
  const file = join(root, "not-a-directory");
  writeFileSync(file, "");
  const log = createMcpCallLog(join(file, "calls.jsonl"));

  expect(() => log.append(entry(1))).not.toThrow();
  expect(log.read()).toEqual([]);
});

test("writes the log as a file only the owner can read", () => {
  const path = tempPath();
  createMcpCallLog(path).append(entry(1));

  expect(readFileSync(path, "utf8")).toContain('"tool":"delegate"');
  expect(statSync(path).mode & 0o777).toBe(0o600);
});

test("summarizes a delegation without keeping the whole prompt", () => {
  const prompt = `一行目\n二行目 ${"あ".repeat(MCP_ARG_HEAD_CHARS * 2)}`;

  const summary = summarizeArgs("delegate", { target: "w1:p2", reply: false, prompt });

  expect(summary).toMatchObject({ target: "w1:p2", reply: false, promptLength: prompt.length });
  expect(String(summary.promptHead)).toContain("一行目 二行目 あ");
  expect(String(summary.promptHead).length).toBeLessThanOrEqual(MCP_ARG_HEAD_CHARS + 20);
  expect(JSON.stringify(summary)).not.toContain("\n");
});

test("summarizes a return, a launch and a role listing", () => {
  expect(
    summarizeArgs("delegate_reply", { target: "w1:p1", status: "completed", body: "x" }),
  ).toEqual({ target: "w1:p1", status: "completed", bodyLength: 1, bodyHead: "x" });
  expect(summarizeArgs("launch_agent", { role: "レビュー", name: "rv" })).toEqual({
    role: "レビュー",
    name: "rv",
  });
  expect(summarizeArgs("list_roles", undefined)).toEqual({});
});

test("a call with arguments that are not an object still has an empty summary", () => {
  expect(summarizeArgs("delegate", "text")).toEqual({});
  expect(summarizeArgs("delegate", { target: 1, prompt: null })).toEqual({});
});

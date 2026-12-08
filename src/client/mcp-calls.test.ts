import { expect, test } from "bun:test";
import type { McpCallEntry } from "../shared/mcp";
import { callDetail, callHead, callResultLabel, callTimeLabel, callTitle } from "./mcp-calls";

function entry(over: Partial<McpCallEntry> = {}): McpCallEntry {
  return {
    at: 0,
    tool: "delegate",
    pane: "w1:p1",
    via: "header",
    ms: 40,
    ok: true,
    args: {},
    ...over,
  };
}

test("a call today shows the clock, an older one adds the day", () => {
  const today = new Date(2026, 11, 6, 15, 4).getTime();
  const sameDay = new Date(2026, 11, 6, 9, 5).getTime();
  const older = new Date(2026, 11, 4, 9, 5).getTime();

  expect(callTimeLabel(sameDay, today)).toBe("09:05");
  expect(callTimeLabel(older, today)).toBe("12/4 09:05");
});

test("the title names the tool and where it went", () => {
  expect(callTitle(entry({ args: { target: "w1:p2" } }))).toBe("delegate → w1:p2");
  expect(callTitle(entry({ tool: "launch_agent", args: {}, launched: "w1:p9" }))).toBe(
    "launch_agent → w1:p9",
  );
  expect(callTitle(entry({ tool: "list_roles", args: {} }))).toBe("list_roles");
});

test("the detail shows what was sent, not the whole body", () => {
  expect(callDetail(entry({ args: { promptLength: 812, reply: false } }))).toBe(
    "812 文字 / 返却なし",
  );
  expect(
    callDetail(entry({ tool: "delegate_reply", args: { status: "blocked", bodyLength: 3 } })),
  ).toBe("blocked / 3 文字");
  expect(callDetail(entry({ tool: "launch_agent", args: { role: "レビュー", name: "rv" } }))).toBe(
    "レビュー / rv",
  );
  expect(callDetail(entry({ tool: "list_roles", args: {} }))).toBeNull();
});

test("the head is the start of the body that was sent", () => {
  expect(callHead(entry({ args: { promptHead: "HTTP の入口を" } }))).toBe("HTTP の入口を");
  expect(callHead(entry({ tool: "delegate_reply", args: { bodyHead: "直しました" } }))).toBe(
    "直しました",
  );
  expect(callHead(entry({ tool: "list_roles", args: {} }))).toBeNull();
});

test("a failure names the code the tool returned", () => {
  expect(callResultLabel(entry())).toBe("成功");
  expect(callResultLabel(entry({ ok: false, code: "edge_denied" }))).toBe("失敗（edge_denied）");
  expect(callResultLabel(entry({ ok: false }))).toBe("失敗");
});

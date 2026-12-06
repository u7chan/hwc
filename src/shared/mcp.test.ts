import { expect, test } from "bun:test";
import { DEFAULT_MCP_SETTINGS, isMcpServer, parseMcpSettings } from "./mcp";

test("MCP is off by default", () => {
  expect(DEFAULT_MCP_SETTINGS).toEqual({ hwc: false });
});

test("only an explicit true turns a server on", () => {
  expect(parseMcpSettings({ hwc: true })).toEqual({ hwc: true });
  expect(parseMcpSettings({ hwc: false })).toEqual({ hwc: false });
  // 壊れた値や知らない形は、入口を開く側へ倒さない。
  for (const value of [null, undefined, "on", 1, [], {}, { hwc: "true" }, { hwc: 1 }]) {
    expect(parseMcpSettings(value)).toEqual({ hwc: false });
  }
});

test("a server name that settings do not manage is refused", () => {
  expect(isMcpServer("hwc")).toBe(true);
  expect(isMcpServer("docs")).toBe(false);
  expect(isMcpServer(undefined)).toBe(false);
});

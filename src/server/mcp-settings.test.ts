import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { createMcpSettingsFile, createMcpSettingsStore, mcpSettingsPath } from "./mcp-settings";

function createRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "hwc-mcp-settings-"));
  process.on("exit", () => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("a missing file leaves MCP off", () => {
  const store = createMcpSettingsStore(createMcpSettingsFile(createRoot()));
  expect(store.get()).toEqual({ hwc: false });
});

test("a server turned on stays on after a restart of the BFF", () => {
  const root = createRoot();
  const store = createMcpSettingsStore(createMcpSettingsFile(root));
  store.set("hwc", true);

  expect(createMcpSettingsStore(createMcpSettingsFile(root)).get()).toEqual({ hwc: true });
  expect(JSON.parse(readFileSync(mcpSettingsPath(root), "utf8"))).toEqual({ hwc: true });
  // 書き込みは一意な tmp を rename で置き換えるので、残骸を残さない。
  expect(readdirSync(root)).toEqual(["mcp.json"]);
});

test("a server turned back off stays off after a restart of the BFF", () => {
  const root = createRoot();
  const store = createMcpSettingsStore(createMcpSettingsFile(root));
  store.set("hwc", true);
  store.set("hwc", false);

  expect(createMcpSettingsStore(createMcpSettingsFile(root)).get()).toEqual({ hwc: false });
});

test("a broken file falls back to off instead of opening the entrance", () => {
  const root = createRoot();
  writeFileSync(mcpSettingsPath(root), "{not json");
  expect(createMcpSettingsStore(createMcpSettingsFile(root)).get()).toEqual({ hwc: false });
});

test("a failed write keeps the value in memory unchanged", () => {
  const store = createMcpSettingsStore({
    read: () => null,
    write: () => {
      throw new Error("disk full");
    },
  });
  expect(() => store.set("hwc", true)).toThrow("disk full");
  expect(store.get()).toEqual({ hwc: false });
});

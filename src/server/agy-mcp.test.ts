import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureAgyMcpArgs } from "./agy-mcp";
import { MCP_TOOLS } from "./mcp-protocol";

const ENTRANCE = { url: "http://127.0.0.1:31000/mcp", port: 31000 };
let stateRoot = "";

beforeEach(async () => {
  stateRoot = await mkdtemp(join(tmpdir(), "hwc-agy-mcp-"));
});

afterEach(async () => {
  await rm(stateRoot, { recursive: true, force: true });
});

function pluginFile(name: string, port = ENTRANCE.port) {
  return join(stateRoot, "agy-mcp", String(port), ".agents", "plugins", "hwc", name);
}

test("does not write a plugin or inject any args when MCP is off", async () => {
  expect(ensureAgyMcpArgs(stateRoot, null)).toBeNull();
  expect(await readdir(stateRoot)).toEqual([]);
});

test("writes only the per-port MCP plugin with all catalog tools and allows only that server", async () => {
  expect(ensureAgyMcpArgs(stateRoot, ENTRANCE)).toEqual([
    "--add-dir",
    join(stateRoot, "agy-mcp", "31000"),
    "--settings",
    '{"permissions":{"allow":["mcp(hwc_hwc/*)"]}}',
  ]);
  expect(await readdir(join(stateRoot, "agy-mcp", "31000"))).toEqual([".agents"]);
  expect(JSON.parse(await readFile(pluginFile("plugin.json"), "utf8"))).toMatchObject({
    name: "hwc",
  });
  expect(JSON.parse(await readFile(pluginFile("mcp_config.json"), "utf8"))).toEqual({
    mcpServers: {
      hwc: {
        serverUrl: ENTRANCE.url,
        tools: Object.fromEntries(MCP_TOOLS.map(({ name }) => [name, {}])),
      },
    },
  });
});

test("keeps both files when unchanged, with 0600, and isolates different ports", async () => {
  ensureAgyMcpArgs(stateRoot, ENTRANCE);
  const paths = [pluginFile("plugin.json"), pluginFile("mcp_config.json")];
  for (const path of paths) {
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    await utimes(path, 10, 10);
    await chmod(path, 0o644);
  }
  ensureAgyMcpArgs(stateRoot, ENTRANCE);
  ensureAgyMcpArgs(stateRoot, { url: "http://127.0.0.1:32000/mcp", port: 32000 });

  for (const path of paths) {
    const info = await stat(path);
    expect(info.mtimeMs).toBe(10_000);
    expect(info.mode & 0o777).toBe(0o600);
  }
  expect(await readFile(pluginFile("mcp_config.json"), "utf8")).toContain(ENTRANCE.url);
  expect(await readFile(pluginFile("mcp_config.json", 32000), "utf8")).toContain(":32000/mcp");
});

test("does not return launch args when it cannot write the MCP config", async () => {
  await mkdir(pluginFile("mcp_config.json"), { recursive: true });
  expect(() => ensureAgyMcpArgs(stateRoot, ENTRANCE)).toThrow();
});

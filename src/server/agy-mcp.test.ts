import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureAgyLaunchArgs, ensureAgyPluginArgs } from "./agy-mcp";
import { MCP_TOOLS } from "./mcp-protocol";

const ENTRANCE = { url: "http://127.0.0.1:31000/mcp", port: 31000 };
let stateRoot = "";

beforeEach(async () => {
  stateRoot = await mkdtemp(join(tmpdir(), "hwc-agy-mcp-"));
});

afterEach(async () => {
  await rm(stateRoot, { recursive: true, force: true });
});

function pluginRoot(args: string[] | null): string {
  expect(args?.[0]).toBe("--add-dir");
  return join(args![1]!, ".agents", "plugins", "hwc");
}

test("does not write a plugin or inject any args when both MCP and rules are absent", async () => {
  expect(ensureAgyPluginArgs(stateRoot, null, null)).toBeNull();
  expect(await readdir(stateRoot)).toEqual([]);
});

test("writes the MCP plugin with all catalog tools and allows only that server", async () => {
  const args = ensureAgyPluginArgs(stateRoot, ENTRANCE, null);
  expect(args).toEqual([
    "--add-dir",
    expect.stringMatching(new RegExp(`^${stateRoot}/agy-plugins/[0-9a-f]{32}$`)),
    "--settings",
    '{"permissions":{"allow":["mcp(hwc_hwc/*)"]}}',
  ]);
  const root = pluginRoot(args);
  expect(await readdir(args![1]!)).toEqual([".agents"]);
  expect((await readdir(root)).sort()).toEqual(["mcp_config.json", "plugin.json"]);
  expect(JSON.parse(await readFile(join(root, "plugin.json"), "utf8"))).toMatchObject({
    name: "hwc",
  });
  expect(JSON.parse(await readFile(join(root, "mcp_config.json"), "utf8"))).toEqual({
    mcpServers: {
      hwc: {
        serverUrl: ENTRANCE.url,
        tools: Object.fromEntries(MCP_TOOLS.map(({ name }) => [name, {}])),
      },
    },
  });
});

test("writes rules/AGENTS.md without MCP config or permissions when MCP is off", async () => {
  const args = ensureAgyPluginArgs(stateRoot, null, "コードは変更せず、指摘だけを返してください。");
  expect(args).toEqual([
    "--add-dir",
    expect.stringMatching(new RegExp(`^${stateRoot}/agy-plugins/[0-9a-f]{32}$`)),
  ]);
  const root = pluginRoot(args);
  expect((await readdir(root)).sort()).toEqual(["plugin.json", "rules"]);
  expect(await readFile(join(root, "rules", "AGENTS.md"), "utf8")).toBe(
    "コードは変更せず、指摘だけを返してください。",
  );
  expect((await stat(join(root, "rules", "AGENTS.md"))).mode & 0o777).toBe(0o600);
});

test("bundles MCP config and rules in one plugin directory, keeps unchanged files with 0600, and isolates different ports or rules", async () => {
  const first = ensureAgyPluginArgs(stateRoot, ENTRANCE, "role A");
  const root = pluginRoot(first);
  const paths = [
    join(root, "plugin.json"),
    join(root, "mcp_config.json"),
    join(root, "rules", "AGENTS.md"),
  ];
  for (const path of paths) {
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    await utimes(path, 10, 10);
    await chmod(path, 0o644);
  }

  expect(ensureAgyPluginArgs(stateRoot, ENTRANCE, "role A")).toEqual(first);
  const otherPort = ensureAgyPluginArgs(
    stateRoot,
    { url: "http://127.0.0.1:32000/mcp", port: 32000 },
    "role A",
  );
  const otherRule = ensureAgyPluginArgs(stateRoot, ENTRANCE, "role B");

  expect(otherPort![1]).not.toBe(first![1]);
  expect(otherRule![1]).not.toBe(first![1]);
  for (const path of paths) {
    const info = await stat(path);
    expect(info.mtimeMs).toBe(10_000);
    expect(info.mode & 0o777).toBe(0o600);
  }
  expect(await readFile(join(pluginRoot(otherPort), "mcp_config.json"), "utf8")).toContain(
    ":32000/mcp",
  );
  expect(await readFile(join(pluginRoot(otherRule), "rules", "AGENTS.md"), "utf8")).toBe("role B");
});

test("does not return launch args when it cannot write the plugin", async () => {
  await mkdir(join(stateRoot, "agy-plugins"), { recursive: true });
  const first = ensureAgyPluginArgs(stateRoot, ENTRANCE, null);
  const configPath = join(pluginRoot(first), "mcp_config.json");
  await rm(configPath);
  await mkdir(configPath);

  expect(() => ensureAgyPluginArgs(stateRoot, ENTRANCE, null)).toThrow();
});

test("ensureAgyLaunchArgs prepares the system prompt with MCP state and falls back to the role prompt file", async () => {
  const roleFile = join(stateRoot, "role.md");
  const combinedFile = join(stateRoot, "combined.md");
  await writeFile(roleFile, "role only");
  await writeFile(combinedFile, "role + note");

  const systemPrompt = mock(async () => combinedFile);
  const withNote = await ensureAgyLaunchArgs(stateRoot, ENTRANCE, roleFile, systemPrompt);
  expect(systemPrompt).toHaveBeenCalledWith(roleFile, true);
  expect(await readFile(join(pluginRoot(withNote), "rules", "AGENTS.md"), "utf8")).toBe(
    "role + note",
  );

  const failingPrompt = mock(async () => {
    throw new Error("note unavailable");
  });
  const fallback = await ensureAgyLaunchArgs(stateRoot, null, roleFile, failingPrompt);
  expect(failingPrompt).toHaveBeenCalledWith(roleFile, false);
  expect(await readFile(join(pluginRoot(fallback), "rules", "AGENTS.md"), "utf8")).toBe(
    "role only",
  );
});

test("ensureAgyLaunchArgs throws when the role prompt file cannot be read", async () => {
  await expect(
    ensureAgyLaunchArgs(stateRoot, ENTRANCE, join(stateRoot, "missing.md")),
  ).rejects.toThrow();
});

test("carries the trusted workspace in the same --settings as the MCP permission", () => {
  const args = ensureAgyPluginArgs(stateRoot, ENTRANCE, null, "/state/worktrees/wt");
  expect(args).toEqual([
    "--add-dir",
    expect.stringMatching(new RegExp(`^${stateRoot}/agy-plugins/[0-9a-f]{32}$`)),
    "--settings",
    '{"permissions":{"allow":["mcp(hwc_hwc/*)"]},"trustedWorkspaces":["/state/worktrees/wt"]}',
  ]);
});

test("trusts the workspace even when MCP and rules are off", async () => {
  const args = ensureAgyPluginArgs(stateRoot, null, null, "/state/worktrees/wt");
  expect(args).toEqual([
    "--add-dir",
    expect.stringMatching(new RegExp(`^${stateRoot}/agy-plugins/[0-9a-f]{32}$`)),
    "--settings",
    '{"trustedWorkspaces":["/state/worktrees/wt"]}',
  ]);
  expect(await readdir(pluginRoot(args))).toEqual(["plugin.json"]);
});

import { createHash } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { HWC_MCP_SERVER, type McpEntrance } from "../shared/mcp";
import type { SystemPromptProvider } from "./create-pane";
import { MCP_TOOLS } from "./mcp-protocol";
import { createStateFile } from "./state-file";

export function ensureAgyPluginArgs(
  stateRoot: string,
  mcp: (McpEntrance & { port: number }) | null,
  rules: string | null = null,
  trustedWorkspace: string | null = null,
): string[] | null {
  if (mcp === null && rules === null && trustedWorkspace === null) return null;
  const name = HWC_MCP_SERVER;
  const manifest = { name, version: "0.0.0", description: "hwc orchestration tools" };
  const mcpConfig =
    mcp === null
      ? null
      : {
          mcpServers: {
            [name]: {
              serverUrl: mcp.url,
              tools: Object.fromEntries(MCP_TOOLS.map(({ name }) => [name, {}])),
            },
          },
        };
  // ポートやルール内容ごとに分け、起動済みの別ペインが参照するプラグインを上書きしない。
  const hash = createHash("sha256")
    .update(JSON.stringify({ manifest, mcpConfig, rules }))
    .digest("hex")
    .slice(0, 32);
  const workspace = join(stateRoot, "agy-plugins", hash);
  const plugin = join(workspace, ".agents", "plugins", name);
  mkdirSync(plugin, { recursive: true, mode: 0o700 });
  ensureFile(join(plugin, "plugin.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  if (mcpConfig !== null) {
    ensureFile(join(plugin, "mcp_config.json"), `${JSON.stringify(mcpConfig, null, 2)}\n`);
  }
  if (rules !== null) {
    const rulesDir = join(plugin, "rules");
    mkdirSync(rulesDir, { recursive: true, mode: 0o700 });
    ensureFile(join(rulesDir, "AGENTS.md"), rules);
  }
  // agy は同じ --settings を複数渡すと最後の 1 つだけを読む。権限と信頼は 1 つの JSON にまとめる。
  const settings = {
    ...(mcp === null ? {} : { permissions: { allow: [`mcp(${name}_${name}/*)`] } }),
    ...(trustedWorkspace === null ? {} : { trustedWorkspaces: [trustedWorkspace] }),
  };
  return [
    "--add-dir",
    workspace,
    ...(Object.keys(settings).length === 0 ? [] : ["--settings", JSON.stringify(settings)]),
  ];
}

export async function ensureAgyLaunchArgs(
  stateRoot: string,
  mcp: (McpEntrance & { port: number }) | null,
  rolePromptFile: string | null,
  systemPrompt?: SystemPromptProvider,
  trustedWorkspace: string | null = null,
): Promise<string[] | null> {
  const prepared = (await systemPrompt?.(rolePromptFile, mcp !== null).catch(() => null)) ?? null;
  let rules: string | null = null;
  if (prepared !== null) {
    rules = await readFile(prepared, "utf8").catch(() => null);
  }
  if (rules === null && rolePromptFile !== null) {
    rules = await readFile(rolePromptFile, "utf8");
  }
  return ensureAgyPluginArgs(stateRoot, mcp, rules, trustedWorkspace);
}

function ensureFile(path: string, content: string): void {
  const file = createStateFile(path, { mode: 0o600 });
  if (file.read() === content) chmodSync(path, 0o600);
  else file.write(content);
}

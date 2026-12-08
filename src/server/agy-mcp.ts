import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { HWC_MCP_SERVER, type McpEntrance } from "../shared/mcp";
import { MCP_TOOLS } from "./mcp-protocol";
import { createStateFile } from "./state-file";

export function ensureAgyMcpArgs(
  stateRoot: string,
  mcp: (McpEntrance & { port: number }) | null,
): string[] | null {
  if (mcp === null) return null;
  const workspace = join(stateRoot, "agy-mcp", String(mcp.port));
  const name = HWC_MCP_SERVER;
  const plugin = join(workspace, ".agents", "plugins", name);
  mkdirSync(plugin, { recursive: true, mode: 0o700 });
  ensureJson(join(plugin, "plugin.json"), {
    name,
    version: "0.0.0",
    description: "hwc orchestration tools",
  });
  ensureJson(join(plugin, "mcp_config.json"), {
    mcpServers: {
      [name]: {
        serverUrl: mcp.url,
        tools: Object.fromEntries(MCP_TOOLS.map(({ name }) => [name, {}])),
      },
    },
  });
  return [
    "--add-dir",
    workspace,
    "--settings",
    JSON.stringify({ permissions: { allow: [`mcp(${name}_${name}/*)`] } }),
  ];
}

function ensureJson(path: string, value: unknown): void {
  const content = `${JSON.stringify(value, null, 2)}\n`;
  const file = createStateFile(path, { mode: 0o600 });
  if (file.read() === content) chmodSync(path, 0o600);
  else file.write(content);
}

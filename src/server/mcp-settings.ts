import { join } from "node:path";
import {
  DEFAULT_MCP_SETTINGS,
  parseMcpSettings,
  type McpServer,
  type McpSettings,
} from "../shared/mcp";
import { createJsonStore, createStateFile, type JsonStore, type StateFile } from "./state-file";

export type McpSettingsFile = StateFile;

export function mcpSettingsPath(root: string): string {
  return join(root, "mcp.json");
}

export function createMcpSettingsFile(root: string): McpSettingsFile {
  return createStateFile(mcpSettingsPath(root));
}

export type McpSettingsStore = {
  get: () => McpSettings;
  set: (server: McpServer, enabled: boolean) => void;
};

export function createMcpSettingsStore(file: McpSettingsFile): McpSettingsStore {
  const store: JsonStore<McpSettings> = createJsonStore(
    file,
    DEFAULT_MCP_SETTINGS,
    parseMcpSettings,
  );
  return {
    get: () => store.get(),
    set: (server, enabled) => store.save({ ...store.get(), [server]: enabled }),
  };
}

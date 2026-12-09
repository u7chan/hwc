import { HWC_MCP_SERVER, type McpEntrance } from "../shared/mcp";

// Codex には返却ツールだけを出す。`delegate` と `launch_agent` で委譲を始められる側を増やさない
// （docs/adr/mcp-server.md）。`--config` は起動の 1 回だけに効き、`~/.codex` は書き換えない。
// 値は TOML。URL は ASCII なので、JSON の文字列がそのまま TOML の基本文字列になる。
export function codexReplyArgs(entrance: McpEntrance | null): string[] {
  if (entrance === null) return [];
  const entries: Array<[string, string]> = [
    ["url", JSON.stringify(entrance.url)],
    // ヘッダの値は、Codex が自分の環境変数 HERDR_PANE_ID から読む。
    ["env_http_headers", '{ "X-Hwc-Pane" = "HERDR_PANE_ID" }'],
    ["enabled_tools", '["delegate_reply"]'],
    // 承認は端末でしか答えられず、返却が人の操作待ちで止まるので、返却ツール 1 つだけ先に許す。
    ["default_tools_approval_mode", '"approve"'],
  ];
  return entries.flatMap(([key, value]) => [
    "--config",
    `mcp_servers.${HWC_MCP_SERVER}.${key}=${value}`,
  ]);
}

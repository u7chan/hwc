import { expect, test } from "bun:test";
import { codexReplyArgs } from "./codex-mcp";

test("adds nothing while the MCP switch is off or the entrance is not listening yet", () => {
  expect(codexReplyArgs(null)).toEqual([]);
});

test("exposes only the return tool, with the pane read from Codex's own environment", () => {
  const args = codexReplyArgs({ url: "http://127.0.0.1:3000/mcp" });
  const entries = args.filter((_, index) => index % 2 === 1);

  // 値は `--config` の直前のフラグと対で渡す。
  expect(args.filter((_, index) => index % 2 === 0)).toEqual(entries.map(() => "--config"));
  expect(entries).toEqual([
    'mcp_servers.hwc.url="http://127.0.0.1:3000/mcp"',
    'mcp_servers.hwc.env_http_headers={ "X-Hwc-Pane" = "HERDR_PANE_ID" }',
    'mcp_servers.hwc.enabled_tools=["delegate_reply"]',
    'mcp_servers.hwc.default_tools_approval_mode="approve"',
  ]);
});

test("does not offer the tools that start a delegation, and carries no control character", () => {
  const joined = codexReplyArgs({ url: "http://127.0.0.1:3000/mcp" }).join(" ");

  expect(joined).not.toContain('delegate"');
  expect(joined).not.toContain("launch_agent");
  expect(joined).not.toMatch(/\p{Cc}/u);
});

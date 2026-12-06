import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { HWC_MCP_SERVER } from "../shared/mcp";

// 差し込む入口の URL。スイッチが有効で、待ち受けた後にだけ渡す。
export type PiMcp = { url: string };

// ユーザーの ~/.pi を書き換えず、-e で渡すセッション単位の拡張を状態ディレクトリへ置く。
export async function ensurePiMcpExtension(
  stateRoot: string,
  mcp: PiMcp | null = null,
): Promise<string | null> {
  if (mcp === null) return null;
  const dir = join(stateRoot, "pi");
  const path = join(dir, "mcp-extension.ts");
  const content = piMcpExtensionSource(mcp.url);
  const existing = await readFile(path, "utf8").catch(() => null);
  if (existing !== content) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(path, content, { mode: 0o600 });
  }
  await chmod(path, 0o600);
  return path;
}

// ヘッダの ${HERDR_PANE_ID} は Pi が自分の環境変数から展開する。既定の codemode は JS 越しに
// なるため、履歴にツール名を残せる direct で公開する（docs/adr/mcp-server.md）。
export function piMcpExtensionSource(url: string): string {
  const config = {
    url,
    headers: { "X-Hwc-Pane": "${HERDR_PANE_ID}" },
    exposure: "direct",
    description: "hwc orchestration tools",
  };
  return [
    "export default function (pi) {",
    `  pi.registerMcpServer(${JSON.stringify(HWC_MCP_SERVER)}, ${JSON.stringify(config, null, 2)});`,
    "}",
    "",
  ].join("\n");
}

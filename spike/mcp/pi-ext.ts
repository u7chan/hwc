// #598 の spike。Pi の拡張で、echo MCP サーバーをセッション単位で登録する。
// 使い方: pi -e spike/mcp/pi-ext.ts
// Pi には MCP 用の起動フラグが無く、`pi mcp` は拡張を読まないので、拡張から登録する。
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  pi.registerMcpServer("hwc", {
    url: process.env.ECHO_URL ?? "http://127.0.0.1:31999/mcp",
    // ヘッダの ${HERDR_PANE_ID} は Pi が自分の環境変数から展開する。
    headers: { "X-Hwc-Pane": "${HERDR_PANE_ID}", Authorization: "Bearer spike" },
    // 既定の codemode だと、モデルは JS を書いてツールを呼ぶ。直接呼ばせるなら direct。
    exposure: (process.env.HWC_MCP_EXPOSURE ?? "direct") as "direct" | "codemode",
    description: "hwc orchestration tools (spike)",
  });
}

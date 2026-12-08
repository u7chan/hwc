// 設定画面が有効無効を切り替える MCP。いまは hwc が提供する 1 つだけ。
export const MCP_SERVERS = ["hwc"] as const;

export type McpServer = (typeof MCP_SERVERS)[number];

export const HWC_MCP_SERVER: McpServer = MCP_SERVERS[0];

// 差し込む入口の URL。スイッチが有効で、待ち受けた後にだけ渡す。
export type McpEntrance = { url: string };

// 全端末で共有するので BFF が正で、設定画面だけが変える（docs/adr/state-storage.md）。
export type McpSettings = Record<McpServer, boolean>;

// 設定画面に見せる、MCP が提供するツール。定義は BFF が `tools/list` に返すものが正で、
// ここには表示に要る形だけを置く（docs/adr/mcp-server.md）。説明が空のツールは押しても開かない。
export type McpToolInfo = { name: string; description: string };

export type McpTools = Record<McpServer, McpToolInfo[]>;

// 既定は無効。保存が無いときも壊れた値も、黙って入口が開かないようにする。利用枠の表示の
// 既定（切っていなければ出す）とは逆向き。
export const DEFAULT_MCP_SETTINGS: McpSettings = { hwc: false };

export function isMcpServer(value: unknown): value is McpServer {
  return MCP_SERVERS.some((server) => server === value);
}

export function parseMcpSettings(value: unknown): McpSettings {
  const raw =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  return { hwc: raw.hwc === true };
}

// hwc の MCP が受けた tools/call 1 件。承認で止まった試行は届かないので載らない
// （docs/adr/mcp-server.md）。CLI の履歴に頼らず、hwc だけが見た事実を残す。
export type McpCallEntry = {
  at: number;
  tool: string;
  // 解決後の呼び出し元ペイン。特定できなければ null。
  pane: string | null;
  // ペインをどこから得たか。conversation は agy の _meta の会話 ID。
  via: "header" | "conversation" | null;
  ms: number;
  ok: boolean;
  // 失敗の理由（DelegateCode / LaunchCode）。
  code?: string;
  // launch_agent が作ったペイン。
  launched?: string;
  // 引数の要約。本文は先頭だけで、全体の長さを別に持つ。
  args: Record<string, string | number | boolean | null>;
};

export type McpCalls = { calls: McpCallEntry[] };

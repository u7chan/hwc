import { isMcpServer } from "../../shared/mcp";
import { mcpToolCatalog } from "../mcp-protocol";
import type { AppContext, PlainContext } from "./context";

export function createMcpHandlers(ctx: AppContext) {
  const { store, mcpSettings } = ctx;

  return {
    // 設定画面が MCP ごとに見せるツール。設定でも Herdr の状態でもなく、変わらない定義なので、
    // スイッチの状態とは別に、開いたときに読む。
    tools: (c: PlainContext) => c.json(mcpToolCatalog()),
    // 呼び出しの記録は状態ではないので、開いたときに読む。新しい順。
    calls: (c: PlainContext) => c.json({ calls: ctx.mcpCalls.read() }),
    // MCP の有効無効は Herdr の状態ではなく hwc の設定。保存したら手元の状態を配り直し、全端末に
    // 同じ設定を届ける。応答は状態ではなく、新しい設定は SSE で届く（docs/adr/bff-client-transport.md）。
    put: async (c: PlainContext) => {
      const body = await c.req.json().catch(() => null);
      if (typeof body !== "object" || body === null) {
        return c.json({ error: "invalid_request" }, 400);
      }
      const { server, enabled } = body as { server?: unknown; enabled?: unknown };
      if (!isMcpServer(server) || typeof enabled !== "boolean") {
        return c.json({ error: "invalid_request" }, 400);
      }
      try {
        mcpSettings.set(server, enabled);
      } catch {
        // メモリ上の設定は変えない。画面には古い設定が残る。
        return c.json({ error: "settings_unavailable" }, 500);
      }
      store.republish();
      return c.json({ ok: true });
    },
  };
}

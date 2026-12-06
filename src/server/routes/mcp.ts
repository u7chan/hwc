import { isMcpServer } from "../../shared/mcp";
import type { AppContext, PlainContext } from "./context";

export function createMcpHandlers(ctx: AppContext) {
  const { mcpSettings } = ctx;

  return {
    get: (c: PlainContext) => c.json(mcpSettings.get()),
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
      // 設定画面だけが読む。SSE の状態には載せず、応答の全体で画面を置き換える。
      return c.json(mcpSettings.get());
    },
  };
}

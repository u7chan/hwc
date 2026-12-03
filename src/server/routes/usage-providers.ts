import { isUsageAgent } from "../../shared/usage-providers";
import type { AppContext, PlainContext } from "./context";

export function createUsageProvidersHandlers(ctx: AppContext) {
  const { usageProviders } = ctx;

  return {
    get: (c: PlainContext) => {
      // 足元と設定画面が読む。共有キャッシュに残さない。
      c.header("cache-control", "no-store");
      return c.json({ providers: usageProviders.get() });
    },
    put: async (c: PlainContext) => {
      const body = await c.req.json().catch(() => null);
      if (typeof body !== "object" || body === null) {
        return c.json({ error: "invalid_request" }, 400);
      }
      const { agent, enabled } = body as { agent?: unknown; enabled?: unknown };
      if (!isUsageAgent(agent) || typeof enabled !== "boolean") {
        return c.json({ error: "invalid_request" }, 400);
      }
      try {
        usageProviders.set(agent, enabled);
      } catch {
        // メモリ上の設定は変えない。画面には古い設定が残る。
        return c.json({ error: "settings_unavailable" }, 500);
      }
      return c.json({ providers: usageProviders.get() });
    },
  };
}

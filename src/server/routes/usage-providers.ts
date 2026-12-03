import { isUsageAgent } from "../../shared/usage-providers";
import type { AppContext, PlainContext } from "./context";

export function createUsageProvidersHandlers(ctx: AppContext) {
  const { store, usageProviders } = ctx;

  return {
    // Usage の表示は Herdr の状態ではなく hwc の設定。保存したら手元の状態を配り直し、全端末に
    // 同じ設定を届ける。応答は状態ではなく、新しい設定は SSE で届く（docs/adr/bff-client-transport.md）。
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
      store.republish();
      return c.json({ ok: true });
    },
  };
}

import { isUsageRefreshMode } from "../../shared/usage";
import type { AppContext, PlainContext } from "./context";

export function createUsageHandlers(ctx: AppContext) {
  const { usage } = ctx;

  return {
    // 取得の完了は待たない。操作の受付と上流の完了を分け、結果は SSE の状態で届く
    // （docs/adr/bff-client-transport.md）。応答の本文は状態に使わない。
    refresh: async (c: PlainContext) => {
      const body = await c.req.json().catch(() => null);
      const mode =
        typeof body === "object" && body !== null ? (body as { mode?: unknown }).mode : null;
      if (!isUsageRefreshMode(mode)) return c.json({ error: "invalid_request" }, 400);
      usage.refresh(mode);
      return c.json({ ok: true });
    },
  };
}

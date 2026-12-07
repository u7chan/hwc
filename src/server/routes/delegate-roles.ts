import { parseRoles } from "../../shared/delegate-roles";
import type { AppContext, PlainContext } from "./context";

export function createDelegateRolesHandlers(ctx: AppContext) {
  const { delegateRoles } = ctx;

  return {
    get: (c: PlainContext) => {
      c.header("cache-control", "no-store");
      return c.json({ roles: delegateRoles.get() });
    },
    // 一覧を丸ごと置き換える。初期のロールを欠いた一覧は削除の要求なので断る。
    put: async (c: PlainContext) => {
      const body = await c.req.json().catch(() => null);
      const roles =
        typeof body === "object" && body !== null
          ? parseRoles((body as { roles?: unknown }).roles)
          : null;
      if (roles === null) return c.json({ error: "invalid_request" }, 400);
      try {
        delegateRoles.save(roles);
      } catch {
        // メモリ上の一覧は変えない。画面には古い一覧が残る。
        return c.json({ error: "settings_unavailable" }, 500);
      }
      return c.json({ roles: delegateRoles.get() });
    },
  };
}

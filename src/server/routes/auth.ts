import { createMiddleware } from "hono/factory";
import { getCookie, setCookie } from "hono/cookie";
import { SESSION_COOKIE, SESSION_MAX_AGE_MS } from "../auth";
import type { AppContext, PlainContext } from "./context";

export function createAuthHandlers(ctx: AppContext) {
  const { auth } = ctx;

  return {
    session: (c: PlainContext) =>
      c.json({ authenticated: auth.isAuthenticated(getCookie(c, SESSION_COOKIE)) }),
    login: async (c: PlainContext) => {
      const body: unknown = await c.req.json().catch(() => null);
      const pin =
        typeof body === "object" && body !== null ? (body as { pin?: unknown }).pin : null;
      if (typeof pin !== "string") return c.json({ error: "invalid_request" }, 400);
      const result = auth.login(pin);
      if (!result.ok) {
        if (result.reason === "too_fast") {
          c.header("retry-after", "1");
          return c.json({ error: "too_many_attempts" }, 429);
        }
        return c.json({ error: "wrong_pin" }, 401);
      }
      // HTTP で配るので Secure は付けられない。SameSite=Strict で、別サイトからの
      // リクエストには Cookie を載せない（requireJson の無い添付アップロードの CSRF も塞ぐ）。
      setCookie(c, SESSION_COOKIE, result.cookie, {
        httpOnly: true,
        sameSite: "Strict",
        path: "/",
        maxAge: SESSION_MAX_AGE_MS / 1000,
      });
      return c.json({ ok: true });
    },
    requireSession: createMiddleware(async (c, next) => {
      if (!auth.isAuthenticated(getCookie(c, SESSION_COOKIE))) {
        return c.json({ error: "unauthorized" }, 401);
      }
      await next();
    }),
  };
}

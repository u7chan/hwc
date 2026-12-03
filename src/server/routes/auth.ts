import { createMiddleware } from "hono/factory";
import { setCookie } from "hono/cookie";
import { SESSION_COOKIE, SESSION_MAX_AGE_MS } from "../auth";
import type { AppContext, PlainContext } from "./context";

export function createAuthHandlers(ctx: AppContext) {
  const { auth, sessionOf } = ctx;

  const pinOf = async (c: PlainContext): Promise<string | null> => {
    const body: unknown = await c.req.json().catch(() => null);
    const pin = typeof body === "object" && body !== null ? (body as { pin?: unknown }).pin : null;
    return typeof pin === "string" ? pin : null;
  };

  // HTTP で配るので Secure は付けられない。SameSite=Strict で、別サイトからの
  // リクエストには Cookie を載せない（requireJson の無い添付アップロードの CSRF も塞ぐ）。
  const startSession = (c: PlainContext, cookie: string) => {
    setCookie(c, SESSION_COOKIE, cookie, {
      httpOnly: true,
      sameSite: "Strict",
      path: "/",
      maxAge: SESSION_MAX_AGE_MS / 1000,
    });
    return c.json({ ok: true });
  };

  return {
    session: (c: PlainContext) =>
      c.json({ authenticated: sessionOf(c) !== null, registered: auth.registered() }),
    register: async (c: PlainContext) => {
      const pin = await pinOf(c);
      if (pin === null) return c.json({ error: "invalid_request" }, 400);
      const result = auth.register(pin);
      if (!result.ok) {
        if (result.reason === "already_registered") {
          return c.json({ error: "already_registered" }, 409);
        }
        return c.json({ error: "invalid_pin" }, 400);
      }
      return startSession(c, result.cookie);
    },
    login: async (c: PlainContext) => {
      const pin = await pinOf(c);
      if (pin === null) return c.json({ error: "invalid_request" }, 400);
      const result = auth.login(pin);
      if (!result.ok) {
        if (result.reason === "not_registered") return c.json({ error: "not_registered" }, 409);
        if (result.reason === "too_fast") {
          c.header("retry-after", "1");
          return c.json({ error: "too_many_attempts" }, 429);
        }
        return c.json({ error: "wrong_pin" }, 401);
      }
      return startSession(c, result.cookie);
    },
    requireSession: createMiddleware(async (c, next) => {
      if (sessionOf(c) === null) return c.json({ error: "unauthorized" }, 401);
      await next();
    }),
  };
}

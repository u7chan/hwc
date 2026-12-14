import { parseEndpointInput } from "../../shared/endpoints";
import type { EndpointWriteError } from "../endpoints";
import type { AppContext, PlainContext } from "./context";

export function createEndpointsHandlers(ctx: AppContext) {
  const { endpoints } = ctx;

  const respond = (c: PlainContext, write: () => EndpointWriteError | null) => {
    let failed: EndpointWriteError | null;
    try {
      failed = write();
    } catch {
      return c.json({ error: "settings_unavailable" }, 500);
    }
    if (failed === null) return c.json({ endpoints: endpoints.list() });
    const status = failed === "not_found" ? 404 : failed === "key_required" ? 400 : 409;
    return c.json({ error: failed }, status);
  };

  const readInput = async (c: PlainContext) =>
    parseEndpointInput(await c.req.json().catch(() => null));

  return {
    get: (c: PlainContext) => {
      // キーの末尾を含むので、共有キャッシュに残さない。
      c.header("cache-control", "no-store");
      return c.json({ endpoints: endpoints.list() });
    },
    post: async (c: PlainContext) => {
      const read = await readInput(c);
      if (read === null) return c.json({ error: "invalid_request" }, 400);
      if ("error" in read) return c.json({ error: read.error }, 400);
      return respond(c, () => endpoints.create(read.input));
    },
    put: async (c: PlainContext) => {
      const id = c.req.param("id") ?? "";
      const read = await readInput(c);
      if (read === null) return c.json({ error: "invalid_request" }, 400);
      if ("error" in read) return c.json({ error: read.error }, 400);
      return respond(c, () => endpoints.update(id, read.input));
    },
    delete: (c: PlainContext) => {
      const id = c.req.param("id") ?? "";
      return respond(c, () => endpoints.remove(id));
    },
  };
}

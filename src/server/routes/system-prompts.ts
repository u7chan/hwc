import { parseSystemPromptList } from "../../shared/system-prompts";
import type { AppContext, PlainContext } from "./context";

export function createSystemPromptsHandlers(ctx: AppContext) {
  const { systemPrompts } = ctx;

  return {
    get: (c: PlainContext) => {
      c.header("cache-control", "no-store");
      return c.json(systemPrompts.get());
    },
    // 一覧を丸ごと置き換える。組み込みを欠いた一覧は削除の要求なので断る。
    put: async (c: PlainContext) => {
      const body = await c.req.json().catch(() => null);
      const list = parseSystemPromptList(body);
      if (list === null) return c.json({ error: "invalid_request" }, 400);
      try {
        systemPrompts.save(list);
      } catch {
        // メモリ上の一覧は変えない。画面には古い一覧が残る。
        return c.json({ error: "settings_unavailable" }, 500);
      }
      return c.json(systemPrompts.get());
    },
  };
}

import { type AgentModel, modelKey, supportsModelSelection } from "../../shared/agents";
import { parseAllowedModels } from "../../shared/model-allowlist";
import type { AppContext, PlainContext } from "./context";

export function createModelAllowlistHandlers(ctx: AppContext) {
  const { modelAllowlist, models, launchDefaults, delegateRoles, homeDirectory } = ctx;

  return {
    // 画面は、絞る前の候補と、いま外しているモデルを読む。絞った一覧だけを返すと、
    // 一度隠したモデルを二度と戻せない。
    get: async (c: PlainContext) => {
      const agent = c.req.query("agent");
      if (!supportsModelSelection(agent)) return c.json({ error: "invalid_request" }, 400);

      let catalog: AgentModel[] | null = null;
      if (models !== undefined) {
        try {
          catalog = await (models.catalog ?? models.list)(agent, homeDirectory);
        } catch {
          // 候補を読めなくても、いまの許可リストは返す。CLI 側の不調で設定を触れなくしない。
          catalog = null;
        }
      }

      const defaults = launchDefaults.get();
      const usedBy: Record<string, string[]> = {};
      const add = (model: AgentModel | null, label: string) => {
        if (model === null) return;
        const key = modelKey(model);
        (usedBy[key] ??= []).push(label);
      };
      const saved = defaults[agent];
      if (saved !== undefined) add(saved.model, "エージェントの既定");
      for (const role of delegateRoles.get()) {
        // モデルが既定のロールは、既定を外すと起動できなくなる。警告は既定側に出す。
        if (role.provider === agent) add(role.model, `ロール「${role.name}」`);
      }

      c.header("cache-control", "no-store");
      return c.json({
        agent,
        models: catalog,
        allowed: modelAllowlist.allowed(agent),
        usedBy,
      });
    },
    put: async (c: PlainContext) => {
      const body = await c.req.json().catch(() => null);
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        return c.json({ error: "invalid_request" }, 400);
      }
      const { agent, allowed } = body as { agent?: unknown; allowed?: unknown };
      if (!supportsModelSelection(agent)) return c.json({ error: "invalid_request" }, 400);
      if (allowed !== null) {
        const parsed = parseAllowedModels(allowed);
        if (parsed === null) return c.json({ error: "invalid_request" }, 400);
        try {
          modelAllowlist.set(agent, parsed);
        } catch {
          // メモリ上の値は変えない。画面には保存前の一覧が残る。
          return c.json({ error: "settings_unavailable" }, 500);
        }
        return c.json({ allowed: parsed });
      }
      try {
        modelAllowlist.set(agent, null);
      } catch {
        return c.json({ error: "settings_unavailable" }, 500);
      }
      return c.json({ allowed: null });
    },
  };
}

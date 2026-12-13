import { createDelegate, createDelegateReply } from "../mcp-delegate";
import { createLaunchAgent } from "../mcp-launch";
import { handleMcpMessage } from "../mcp-protocol";
import { roleCatalog } from "../mcp-roles";
import { replyGuideFor } from "../reply-route";
import type { AppContext, PlainContext } from "./context";

export function createMcpEndpointHandlers(ctx: AppContext) {
  const { mcpSettings } = ctx;
  const deps = { store: ctx.store, panes: ctx.panes };
  const sendDeps = { ...deps, dialogs: ctx.paneDialogs };
  const delegate = createDelegate({
    ...sendDeps,
    replyGuide: (pane) =>
      replyGuideFor(pane, { routes: ctx.replyRoutes, shellCommand: ctx.replyShell }),
  });
  const delegateReply = createDelegateReply(sendDeps);
  const launchAgent = createLaunchAgent({
    ...deps,
    launchDefaults: ctx.launchDefaults,
    roles: ctx.delegateRoles,
    endpoints: ctx.endpoints,
    rolePromptFile: ctx.rolePromptFile,
    launchModels: ctx.launchModels,
    allowlist: ctx.modelAllowlist,
    models: ctx.models,
    piDefaults: ctx.piDefaults,
    claudeSettings: ctx.claudeSettings,
    piMcp: ctx.piMcp,
    agyMcp: ctx.agyMcp,
    codexReply: ctx.codexReply,
    systemPrompt: ctx.systemPrompt,
  });
  const listRoles = async () => roleCatalog(ctx.delegateRoles.get());

  return {
    // PIN の外にある入口（docs/adr/mcp-server.md）。スイッチの判定は要求のたびに行い、無効にした
    // 時点で、起動済みのペインからの呼び出しも断る。
    post: async (c: PlainContext) => {
      // ブラウザの要求には必ず Origin が付く。MCP のクライアントは付けない。DNS rebinding で
      // ブラウザから PIN の外の入口を叩かせない。
      if (c.req.header("origin") !== undefined) return c.json({ error: "forbidden_origin" }, 403);
      if (!mcpSettings.get().hwc) return c.json({ error: "mcp_disabled" }, 403);

      const body: unknown = await c.req.json().catch(() => undefined);
      if (body === undefined) {
        return c.json(
          { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } },
          400,
        );
      }
      // バッチは 2025-06-18 で仕様から外れた。Claude も送らない。
      if (Array.isArray(body)) {
        return c.json(
          { jsonrpc: "2.0", id: null, error: { code: -32600, message: "invalid request" } },
          400,
        );
      }
      const response = await handleMcpMessage(body, {
        paneHeader: c.req.header("x-hwc-pane") ?? null,
        delegate,
        delegateReply,
        launchAgent,
        listRoles,
        calls: ctx.mcpCalls,
      });
      return response === null ? c.body(null, 202) : c.json(response);
    },
    // サーバーからの通知は持たないので、GET の SSE も DELETE のセッション終了も使わない。
    other: (c: PlainContext) => c.json({ error: "method_not_allowed" }, 405, { Allow: "POST" }),
  };
}

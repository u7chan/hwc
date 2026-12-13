import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { createAppContext, type CreateAppOptions } from "./routes/context";
import { createAgentInstallsHandlers } from "./routes/agent-installs";
import { createAgentSkillsHandlers } from "./routes/agent-skills";
import { createAuthHandlers } from "./routes/auth";
import { createChatHandlers } from "./routes/chat";
import { createEditMessageHandlers } from "./routes/edit-message";
import { createFilesHandlers } from "./routes/files";
import { createNotificationsHandlers } from "./routes/notifications";
import { createPanesHandlers } from "./routes/panes";
import { createRestartHandlers } from "./routes/restart";
import { createTemplatesHandlers } from "./routes/templates";
import { createLaunchDefaultsHandlers } from "./routes/launch-defaults";
import { createModelAllowlistHandlers } from "./routes/model-allowlist";
import { createDelegateRolesHandlers } from "./routes/delegate-roles";
import { createEndpointsHandlers } from "./routes/endpoints";
import { createSystemPromptsHandlers } from "./routes/system-prompts";
import { createMcpHandlers } from "./routes/mcp";
import { createMcpEndpointHandlers } from "./routes/mcp-endpoint";
import { createUsageProvidersHandlers } from "./routes/usage-providers";
import { createUsageHandlers } from "./routes/usage";
import { createStateHandlers } from "./routes/state";
import { createWorkspacesHandlers } from "./routes/workspaces";

export { RESTART_DELAY_MS, SSE_HEARTBEAT_MS } from "./routes/context";

// 状態を変える JSON POST は simple request で叩かれないようにする。
// CORS を返さないので、cross-origin は preflight で止まる。body はここでは読まない。
const requireJson = createMiddleware(async (c, next) => {
  const contentType = (c.req.header("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    return c.json({ error: "content-type must be application/json" }, 415);
  }
  await next();
});

export function createApp(options: CreateAppOptions) {
  const ctx = createAppContext(options);
  const agentInstallsHandlers = createAgentInstallsHandlers(ctx);
  const agentSkillsHandlers = createAgentSkillsHandlers(ctx);
  const authHandlers = createAuthHandlers(ctx);
  const chatHandlers = createChatHandlers(ctx);
  const editMessageHandlers = createEditMessageHandlers(ctx);
  const filesHandlers = createFilesHandlers(ctx);
  const notificationsHandlers = createNotificationsHandlers(ctx);
  const panesHandlers = createPanesHandlers(ctx);
  const restartHandlers = createRestartHandlers(ctx);
  const templatesHandlers = createTemplatesHandlers(ctx);
  const launchDefaultsHandlers = createLaunchDefaultsHandlers(ctx);
  const modelAllowlistHandlers = createModelAllowlistHandlers(ctx);
  const delegateRolesHandlers = createDelegateRolesHandlers(ctx);
  const endpointsHandlers = createEndpointsHandlers(ctx);
  const systemPromptsHandlers = createSystemPromptsHandlers(ctx);
  const usageProvidersHandlers = createUsageProvidersHandlers(ctx);
  const mcpHandlers = createMcpHandlers(ctx);
  const mcpEndpointHandlers = createMcpEndpointHandlers(ctx);
  const usageHandlers = createUsageHandlers(ctx);
  const stateHandlers = createStateHandlers(ctx);
  const workspacesHandlers = createWorkspacesHandlers(ctx);

  return (
    new Hono()
      // ゲートの外に置く口。Hono は登録順に走り、応答を返した口の後ろには進まない。
      .get("/api/auth/session", authHandlers.session)
      .post("/api/auth/register", requireJson, authHandlers.register)
      .post("/api/auth/login", requireJson, authHandlers.login)
      // プレビューの HTML は不透明なオリジンで動き、その相対参照の要求には Cookie が付かない。
      // 認証を求めると mock.css などが 401 で落ちる（docs/adr/authentication.md）。
      .get("/api/panes/:id/preview/:root/:path{.+}", filesHandlers.preview)
      // MCP の入口。/api の外にあり、PIN の代わりに設定画面のスイッチで開閉する（docs/adr/mcp-server.md）。
      .post("/mcp", mcpEndpointHandlers.post)
      .all("/mcp", mcpEndpointHandlers.other)
      .use("/api/*", authHandlers.requireSession)
      .get("/api/health", stateHandlers.health)
      .get("/api/restart", restartHandlers.get)
      .put("/api/restart", requireJson, restartHandlers.put)
      // 応答を返してから起動する。実行できたかは起動前の判定までで、終了は待たない。
      .post("/api/restart", requireJson, restartHandlers.run)
      .get("/api/templates", templatesHandlers.get)
      .put("/api/templates", requireJson, templatesHandlers.put)
      .get("/api/notifications", notificationsHandlers.get)
      .put("/api/notifications", requireJson, notificationsHandlers.put)
      .put("/api/notifications/discord", requireJson, notificationsHandlers.putDiscord)
      .delete("/api/notifications/discord", notificationsHandlers.deleteDiscord)
      .post("/api/notifications/discord/test", requireJson, notificationsHandlers.testDiscord)
      .get("/api/launch-defaults", launchDefaultsHandlers.get)
      .put("/api/launch-defaults", requireJson, launchDefaultsHandlers.put)
      .get("/api/model-allowlist", modelAllowlistHandlers.get)
      .put("/api/model-allowlist", requireJson, modelAllowlistHandlers.put)
      .get("/api/delegate-roles", delegateRolesHandlers.get)
      .put("/api/delegate-roles", requireJson, delegateRolesHandlers.put)
      .get("/api/endpoints", endpointsHandlers.get)
      .post("/api/endpoints", requireJson, endpointsHandlers.post)
      .put("/api/endpoints/:id", requireJson, endpointsHandlers.put)
      .delete("/api/endpoints/:id", endpointsHandlers.delete)
      .get("/api/system-prompts", systemPromptsHandlers.get)
      .put("/api/system-prompts", requireJson, systemPromptsHandlers.put)
      .put("/api/usage-providers", requireJson, usageProvidersHandlers.put)
      .put("/api/mcp", requireJson, mcpHandlers.put)
      .get("/api/mcp/tools", mcpHandlers.tools)
      .get("/api/mcp/calls", mcpHandlers.calls)
      // 利用枠の取得を頼む契機だけを受ける。取得の間隔は BFF が守り、結果は SSE の状態で配る。
      .post("/api/usage/refresh", requireJson, usageHandlers.refresh)
      // 作成ダイアログと設定画面が、CLI の無いエージェントを選べなくするために引く。
      .get("/api/agents", agentInstallsHandlers.get)
      // 設定画面のエージェント詳細に出す、その CLI がグローバルに認識するスキル。
      .get("/api/agents/:agent/skills", agentSkillsHandlers.get)
      // 設定画面の候補。ペインを持たないので、BFF がホームディレクトリで読む。
      .get("/api/models", chatHandlers.homeModels)
      .get("/api/model-labels", chatHandlers.homeModelLabels)
      .get("/api/efforts", chatHandlers.homeEfforts)
      .get("/api/panes/:id/models", chatHandlers.models)
      .get("/api/panes/:id/efforts", chatHandlers.efforts)
      .get("/api/state", stateHandlers.state)
      // 状態を取り直す契機だけを返す。新しい状態は SSE で配る（docs/adr/herdr-socket.md）。
      .post("/api/state/refresh", requireJson, stateHandlers.refresh)
      // アクティブ一覧の帯の並び。Herdr ではなく hwc の見え方として保存する。
      .put("/api/active-order", requireJson, stateHandlers.setActiveOrder)
      .get("/api/events", stateHandlers.events)
      .get("/api/workspaces/:id/pull-request", workspacesHandlers.pullRequest)
      .post("/api/workspaces/:id/git", requireJson, workspacesHandlers.git)
      .post("/api/workspaces/move", requireJson, workspacesHandlers.move)
      .get("/api/panes/:id/chat", chatHandlers.chat)
      .post("/api/panes/:id/edit-message", requireJson, editMessageHandlers.edit)
      .post("/api/panes/:id/answer-question", requireJson, chatHandlers.answerQuestion)
      .post("/api/panes/:id/switch-model", requireJson, chatHandlers.switchModel)
      .get("/api/panes/:id/effort-choices", chatHandlers.effortChoices)
      .post("/api/panes/:id/switch-effort", requireJson, chatHandlers.switchEffort)
      .get("/api/panes/:id/default-model", chatHandlers.defaultModel)
      .get("/api/panes/:id/launch-model", chatHandlers.launchModel)
      .get("/api/panes/:id/activity", chatHandlers.activity)
      // マニフェストがあるディレクトリを、ペインの cwd から下だけ列挙する。
      // 兄弟プロジェクトは、このペインから相対パスで届く範囲に無いものとして扱う。
      .get("/api/panes/:id/projects", chatHandlers.projects)
      .post("/api/panes/:id/attachments", filesHandlers.uploadAttachment)
      .get("/api/panes/:id/attachments/:name", filesHandlers.serveAttachment)
      // エージェントが本文で示した画像を返す。根はチェックアウトと追加根で、
      // realpath で解決した実体がその配下にあるときだけ返す。root は根の番号。
      .get("/api/panes/:id/files", filesHandlers.files)
      // ワークスペースのチェックアウトを 1 階層ずつ返す。ツリーの子は開いたときに
      // だけ取りに来る。根の外を指す symlink は名前だけ返す。
      .get("/api/panes/:id/tree", filesHandlers.tree)
      // チェックアウトの 1 ファイルの、最後のコミットとの差分。
      .get("/api/panes/:id/diff", filesHandlers.diff)
      // エージェントが書いた HTML と、そこから相対参照されるファイル。パス形式にして、
      // `<link href="./app.css">` のような参照をそのまま解決させる。先頭の番号は根の番号で、
      // 相対参照でも保たれる（同名ファイルが別の根にあっても取り違えない）。
      .get("/api/panes/:id/output", panesHandlers.output)
      .post("/api/panes/:id/clear-output", requireJson, panesHandlers.clearOutput)
      .post("/api/panes/:id/confirm-folder-trust", requireJson, panesHandlers.confirmFolderTrust)
      .post("/api/panes/:id/confirm-permission", requireJson, panesHandlers.confirmPermission)
      .post("/api/panes/:id/input", requireJson, panesHandlers.input)
      .get("/api/panes/:id/process", panesHandlers.process)
      .post("/api/panes/:id/stop", requireJson, panesHandlers.stop)
      .post("/api/panes/:id/focus", requireJson, panesHandlers.focus)
      .post("/api/panes/:id/rename", requireJson, panesHandlers.rename)
      .post("/api/panes/:id/close", requireJson, panesHandlers.close)
      .post("/api/panes/:id/exit", requireJson, panesHandlers.exit)
      .post("/api/panes/:id/create-tab", requireJson, panesHandlers.createTab)
      .post("/api/panes/:id/agent", requireJson, panesHandlers.agent)
      .post("/api/panes/:id/retry-handoff", requireJson, panesHandlers.retryHandoff)
      .post("/api/panes/:id/create-space", requireJson, workspacesHandlers.createSpace)
      .post("/api/workspaces/:id/create-worktree", requireJson, workspacesHandlers.createWorktree)
      .post("/api/workspaces/:id/remove-worktree", requireJson, workspacesHandlers.removeWorktree)
      .post("/api/workspaces/:id/close", requireJson, workspacesHandlers.close)
  );
}

export type AppType = ReturnType<typeof createApp>;

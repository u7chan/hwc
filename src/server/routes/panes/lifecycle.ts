import type { PaneCloseAction } from "../../../shared/pane-close";
import { findPane } from "../../herdr/state";
import { HerdrError } from "../../herdr/socket";
import type { AppContext, IdContext } from "../context";
import { parseRenameBody } from "../panes-request";
import type { PanesDeps } from "./deps";

export function createLifecycleHandlers(ctx: AppContext, deps: PanesDeps) {
  const {
    store,
    panes,
    folderTrust,
    permissionPrompts,
    launchModels,
    replyRoutes,
    piDefaults,
    resolvePane,
    paneFailure,
  } = ctx;
  const { handoff, closePane } = deps;

  const requestClose = async (c: IdContext, action: PaneCloseAction) => {
    const paneId = c.req.param("id") ?? "";
    try {
      const result = await closePane(paneId, action);
      if (result === "missing") return c.json({ error: "pane_not_found" }, 404);
      if (result === "changed") return c.json({ error: "pane_action_changed" }, 409);
      // 終了は、エージェントが消えたと観測した時点で exitCleanup が預かりと旧画面を捨てる。
      if (action === "close") {
        launchModels.forget(paneId);
        replyRoutes.forget(paneId);
        piDefaults.forget(paneId);
        handoff.forget(paneId);
      }
      return c.json({ ok: true });
    } catch (error) {
      if (error instanceof HerdrError && error.code === "agent_exit_unsafe") {
        return c.json({ error: error.code }, 409);
      }
      if (error instanceof HerdrError && error.code === "agent_exit_unconfirmed") {
        return c.json({ error: error.code }, 504);
      }
      return paneFailure(c, error);
    }
  };

  return {
    rename: async (c: IdContext) => {
      const body = await c.req.json().catch(() => null);
      const request = parseRenameBody(body);
      if (!request.ok) return c.json({ error: request.error }, request.status);

      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId } = resolved;

      try {
        await panes.rename({ paneId, label: request.value.name });
      } catch (error) {
        return paneFailure(c, error);
      }
      // イベント（pane.updated）を待たず、応答の時点で状態を新しい名前にしておく。
      // 名前は付いているので、取り直しの失敗を rename の失敗にしない。
      await store.refresh().catch(() => {});
      return c.json({ ok: true });
    },
    close: (c: IdContext) => requestClose(c, "close"),
    exit: (c: IdContext) => requestClose(c, "exit"),
    confirmFolderTrust: async (c: IdContext) => {
      const body = (await c.req.json().catch(() => null)) as { id?: unknown } | null;
      if (typeof body?.id !== "string" || body.id.length === 0 || body.id.length > 128) {
        return c.json({ error: "invalid_request" }, 400);
      }
      try {
        const state = await store.refresh();
        const pane = findPane(state, c.req.param("id"));
        if (!pane) return c.json({ error: "pane_not_found" }, 404);
        const result = await folderTrust.accept(pane, body.id);
        if (result === "changed") return c.json({ error: "confirmation_changed" }, 409);
        // Claude の ↓ のあとを確かめられなかった。Enter は送っておらず、再送もしない。
        if (result === "unconfirmed") return c.json({ error: result }, 502);
        return c.json({ ok: true });
      } catch (error) {
        return paneFailure(c, error);
      }
    },
    confirmPermission: async (c: IdContext) => {
      const body = (await c.req.json().catch(() => null)) as {
        id?: unknown;
        decision?: unknown;
      } | null;
      if (typeof body?.id !== "string" || body.id.length === 0 || body.id.length > 128) {
        return c.json({ error: "invalid_request" }, 400);
      }
      if (body.decision !== "approve" && body.decision !== "reject") {
        return c.json({ error: "invalid_request" }, 400);
      }
      try {
        const state = await store.refresh();
        const pane = findPane(state, c.req.param("id"));
        if (!pane) return c.json({ error: "pane_not_found" }, 404);
        const result = await permissionPrompts.answer(pane, body.id, body.decision);
        if (result === "changed") return c.json({ error: "confirmation_changed" }, 409);
        // 送ったあとの状態を確かめられなかった。同じキーは再送しない。
        if (result !== "done") return c.json({ error: result }, 502);
        return c.json({ ok: true });
      } catch (error) {
        return paneFailure(c, error);
      }
    },
  };
}

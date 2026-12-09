import type { AgentKind } from "../../../shared/agents";
import { isModelAllowed } from "../../../shared/model-allowlist";
import { createPane, startAgentInPane } from "../../create-pane";
import type { AppState } from "../../herdr/state";
import { HerdrError } from "../../herdr/socket";
import type { HandoffBaseline } from "../../handoff";
import type { AppContext, IdContext } from "../context";
import { parseCreateTabBody, parseStartBody } from "../panes-request";
import type { PanesDeps } from "./deps";

export function createLaunchHandlers(ctx: AppContext, deps: PanesDeps) {
  const {
    panes,
    models,
    claudeSettings,
    piMcp,
    systemPrompt,
    agyMcp,
    codexReply,
    launchModels,
    modelAllowlist,
    piDefaults,
    resolveState,
    resolvePane,
    paneFailure,
  } = ctx;
  const { handoff, forgetClaudeMissing } = deps;

  // 一覧から外したモデルは、画面に出さないだけでなく起動もしない。タブを作る前に断り、
  // シェルだけのタブを残さない（docs/adr/agent-launch.md）。
  const modelNotAllowed = (
    agent: AgentKind | null,
    model: { provider: string; id: string } | null | undefined,
  ): boolean =>
    agent !== null && model != null && !isModelAllowed(modelAllowlist.allowed(agent), model);

  const findPaneWorkspace = (state: AppState, paneId: string): string | null => {
    for (const workspace of state.workspaces) {
      for (const tab of workspace.tabs) {
        if (tab.panes.some((pane) => pane.id === paneId)) return workspace.id;
      }
    }
    return null;
  };

  return {
    createTab: async (c: IdContext) => {
      // 追加の指定（名前・起動するエージェント）は body から読む。body 無しは不正。
      const body = await c.req.json().catch(() => null);
      const request = parseCreateTabBody(body);
      if (!request.ok) return c.json({ error: request.error }, request.status);

      const resolved = await resolveState(c);
      if (!resolved.ok) return resolved.response;
      const paneId = c.req.param("id");
      const workspaceId = findPaneWorkspace(resolved.state, paneId);
      if (workspaceId === null) return c.json({ error: "pane_not_found" }, 404);
      if (modelNotAllowed(request.value.agent, request.value.model))
        return c.json({ error: "model_not_allowed" }, 400);

      try {
        const { deferStart, ...launch } = request.value;
        const result = await createPane(
          panes,
          workspaceId,
          // 画面はタブを先に作り、起動は /agent に任せる。ここでは選んだモデルの検査だけを
          // 済ませ、起動はしない（docs/adr/agent-launch.md）。
          deferStart === true ? { ...launch, agent: null, model: null, effort: null } : launch,
          models,
          piDefaults,
          claudeSettings,
          piMcp,
          systemPrompt,
          agyMcp,
          codexReply,
        );
        // 名前の付け直しに失敗してもエージェントは起動している。起動できた場合だけ、
        // 選んだモデルを会話に載るまでの表示に使う。
        if (deferStart !== true && (result.ok || result.error === "pane_rename_failed")) {
          launchModels.select(
            result.paneId,
            launch.agent,
            launch.model,
            launch.effort ?? null,
            launch.autoReview === true,
          );
        }
        if (!result.ok) {
          return c.json({ error: result.error, paneId: result.paneId }, 502);
        }

        // 取り直しは tab.created / pane.created に任せる。
        return c.json({ paneId: result.paneId });
      } catch (error) {
        return paneFailure(c, error);
      }
    },
    agent: async (c: IdContext) => {
      // 既存のシェルペインで起動する。名前は付け直さないので body に含めない。
      const body = await c.req.json().catch(() => null);
      const request = parseStartBody(body);
      if (!request.ok) return c.json({ error: request.error }, request.status);

      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId, pane } = resolved;
      // 画面が古い・TUI から先に起動された場合の取りこぼしを、Herdr を呼ぶ前に止める。
      if (pane.agent !== null) return c.json({ error: "pane_not_shell" }, 409);
      if (modelNotAllowed(request.value.agent, request.value.model))
        return c.json({ error: "model_not_allowed" }, 400);

      // 引継ぎ元は起動の前に読む。起動を待つ間の変化を、送信の直前に見つけるため。
      const { handoffFrom } = request.value;
      let baseline: HandoffBaseline | null = null;
      if (handoffFrom !== null) baseline = await handoff.baseline(handoffFrom, paneId);

      try {
        const started = await startAgentInPane(
          panes,
          paneId,
          request.value,
          models,
          piDefaults,
          claudeSettings,
          piMcp,
          systemPrompt,
          agyMcp,
          codexReply,
        );
        if (started.failure !== null) return c.json({ error: started.failure }, 502);
        // 分割 API と同じく、最初のメッセージを送るまでのモデル表示に使う。
        launchModels.select(
          paneId,
          request.value.agent,
          request.value.model,
          request.value.effort ?? null,
          request.value.autoReview === true,
        );
        if (baseline === null) {
          // 取り直しは pane.updated に任せる。
          return c.json({ ok: true });
        }
        const result = await handoff.send(paneId, baseline, request.value.agent, started.agentName);
        if (result.result === "sent") forgetClaudeMissing(paneId);
        return c.json({ ok: true, handoff: result });
      } catch (error) {
        // 前景でコマンドが動いている。クライアントの 3 秒ポーリングが古い場合に届く。
        if (error instanceof HerdrError && error.code === "agent_pane_busy") {
          return c.json({ error: "pane_busy" }, 409);
        }
        return paneFailure(c, error);
      }
    },
    retryHandoff: async (c: IdContext) => {
      try {
        // ペインが消えていても、送り直せる本文が無いという結果で返す。画面の通知を
        // 消し忘れた端末に、404 では理由を伝えられない。
        const paneId = c.req.param("id") ?? "";
        const result = await handoff.retry(paneId);
        if (result.result === "sent") forgetClaudeMissing(paneId);
        return c.json({ ok: true, handoff: result });
      } catch (error) {
        return paneFailure(c, error);
      }
    },
  };
}

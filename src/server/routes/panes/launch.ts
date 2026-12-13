import { createHash } from "node:crypto";
import type { AgentKind } from "../../../shared/agents";
import { isModelAllowed } from "../../../shared/model-allowlist";
import {
  codexModelArgs,
  codexArgs,
  agentLineBytes,
  MAX_AGENT_LINE_BYTES,
} from "../../codex-launch";
import { createPane, startAgentInPane, type StartRequest } from "../../create-pane";
import { findLaunchPrompt } from "../../../shared/system-prompts";
import type { EndpointSelection } from "../../../shared/endpoints";
import { resolveEndpointLaunch } from "../../endpoint-launch";
import { trustedCheckoutOnLaunch } from "../../folder-trust";
import type { AppState, WorkspaceState } from "../../herdr/state";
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
    endpoints,
    piDefaults,
    systemPrompts,
    launchLog,
    rolePromptFile,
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

  // 接続先のモデルは CLI の候補に無いので、許可リストの対象にしない（docs/adr/model-endpoints.md）。
  const resolveLaunchTarget = (request: {
    agent: AgentKind | null;
    model?: { provider: string; id: string } | null;
    endpointSelection?: EndpointSelection;
  }) => {
    if (request.endpointSelection !== undefined) {
      const resolved = resolveEndpointLaunch(endpoints.list(), request.endpointSelection);
      return "error" in resolved ? { ...resolved, status: 409 as const } : resolved;
    }
    return modelNotAllowed(request.agent, request.model)
      ? { error: "model_not_allowed" as const, status: 400 as const }
      : { endpoint: null };
  };

  // Codex・OpenCode は本文のまま、ほかはファイルで渡す（docs/adr/system-prompts.md）。起動引数に
  // 収まらないときは、シェルのペインが残るだけの段階で断る。
  const deliverPrompt = (
    start: StartRequest,
    body: string,
  ): Pick<StartRequest, "systemPromptFile" | "rolePrompt"> | "too_long" | "unavailable" => {
    if (start.agent === "opencode") return { rolePrompt: body };
    if (start.agent === "codex") {
      const model = start.model;
      const line = agentLineBytes(
        "codex",
        codexArgs({
          reply: codexReply?.args() ?? [],
          autoReview: start.autoReview === true,
          extra: model === null ? [] : codexModelArgs(model, start.effort),
          role: body,
        }),
      );
      return line > MAX_AGENT_LINE_BYTES ? "too_long" : { rolePrompt: body };
    }
    try {
      return { systemPromptFile: rolePromptFile(body) };
    } catch {
      return "unavailable";
    }
  };

  const findPaneWorkspace = (state: AppState, paneId: string): WorkspaceState | null => {
    for (const workspace of state.workspaces) {
      for (const tab of workspace.tabs) {
        if (tab.panes.some((pane) => pane.id === paneId)) return workspace;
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
      const workspace = findPaneWorkspace(resolved.state, paneId);
      if (workspace === null) return c.json({ error: "pane_not_found" }, 404);
      const target = resolveLaunchTarget(request.value);
      if ("error" in target) return c.json({ error: target.error }, target.status);

      try {
        const { deferStart, endpointSelection: _, ...launch } = request.value;
        const result = await createPane(
          panes,
          workspace.id,
          // 画面はタブを先に作り、起動は /agent に任せる。ここでは選んだモデルの検査だけを
          // 済ませ、起動はしない（docs/adr/agent-launch.md）。
          deferStart === true
            ? { ...launch, agent: null, model: null, effort: null }
            : {
                ...launch,
                endpoint: target.endpoint,
                trustedCheckout: trustedCheckoutOnLaunch(workspace),
              },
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
      const { paneId, pane, state } = resolved;
      const workspace = findPaneWorkspace(state, paneId);
      // 画面が古い・TUI から先に起動された場合の取りこぼしを、Herdr を呼ぶ前に止める。
      if (pane.agent !== null) return c.json({ error: "pane_not_shell" }, 409);
      const target = resolveLaunchTarget(request.value);
      if ("error" in target) return c.json({ error: target.error }, target.status);

      // 選んだ文面が消えた・無効になった後でも、黙って文面なしで起動しない。
      const { promptId, endpointSelection: _, ...start } = request.value;
      const prompt = promptId === null ? null : findLaunchPrompt(systemPrompts.get(), promptId);
      if (promptId !== null && prompt === null) return c.json({ error: "prompt_unavailable" }, 409);
      const delivery = prompt === null ? {} : deliverPrompt(start, prompt.body);
      if (delivery === "too_long") return c.json({ error: "prompt_too_long" }, 400);
      if (delivery === "unavailable") return c.json({ error: "prompt_unavailable" }, 500);
      launchLog(
        `launch: pane=${paneId} agent=${start.agent} prompt=${prompt === null ? "none" : `${prompt.id} sha=${promptDigest(prompt.body)}`}`,
      );

      // 引継ぎ元は起動の前に読む。起動を待つ間の変化を、送信の直前に見つけるため。
      const { handoffFrom } = request.value;
      let baseline: HandoffBaseline | null = null;
      if (handoffFrom !== null) baseline = await handoff.baseline(handoffFrom, paneId);

      try {
        const started = await startAgentInPane(
          panes,
          paneId,
          {
            ...start,
            ...delivery,
            endpoint: target.endpoint,
            trustedCheckout: workspace === null ? null : trustedCheckoutOnLaunch(workspace),
          },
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

// 起動の記録に残す。本文は載せず、あとで編集されても、どの版で起動したかが分かる。
function promptDigest(body: string): string {
  return createHash("sha256").update(body).digest("hex").slice(0, 12);
}

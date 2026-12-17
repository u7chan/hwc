import { attachAttachmentSizes } from "../attachments";
import { keepLiveQuestion } from "../agy-dialog";
import { createAgyAnswerer } from "../answer-agy";
import { createAskAnswerer } from "../answer-ask";
import { createOpencodeAnswerer } from "../answer-opencode";
import { createQuestionAnswerer } from "../answer-question";
import { readActivity } from "../chat/activity";
import { snapshotOf as claudeSnapshotOf } from "../chat/claude-projection";
import { ChatMissingError } from "../chat/errors";
import { OpencodeServiceNotRunningError } from "../chat/opencode";
import { attachMessageFiles } from "../message-files";
import {
  type AgentModel,
  isAgentModel,
  type ChatAgentKind,
  supportsModelSelection,
} from "../../shared/agents";
import { parseAnswerRequest } from "../../shared/answer";
import { parseEffortSwitchRequest, supportsEffortSwitch } from "../../shared/effort-switch";
import { parseModelSwitchRequest } from "../../shared/model-switch";
import { chatSourceOf, findPane } from "../herdr/state";
import type { AppContext, IdContext, PlainContext } from "./context";
import { sameChatSource } from "../new-session";

export function createChatHandlers(ctx: AppContext) {
  const {
    store,
    panes,
    chat,
    opencode,
    codex,
    agy,
    claude,
    models,
    modelLabels,
    homeDirectory,
    projects,
    previewRoots,
    attachmentsRoot,
    launchModels,
    piDefaults,
    newSessions,
    modelSwitcher,
    isEndpointSession,
    effortSwitcher,
    resolvePane,
    paneFailure,
  } = ctx;

  // 質問への回答は、会話を読める Claude のペインだけ。読み取り口が無い構成では答えない。
  const questionAnswerer =
    claude === undefined ? null : createQuestionAnswerer({ panes, chat: claude });
  // pi の ask_user は answer ファイルだけを書く。キーも本文も送らない。
  const askAnswerer = createAskAnswerer();
  // agy の ask_question は、ダイアログをキーで操作して答える（docs/adr/antigravity-integration.md）。
  const agyAnswerer = agy === undefined ? null : createAgyAnswerer({ panes, chat: agy });
  // OpenCode の question は、サービスの API で答える（docs/adr/opencode-integration.md）。
  const opencodeAnswerer =
    opencode?.answerQuestion === undefined
      ? null
      : createOpencodeAnswerer({ chat: { answerQuestion: opencode.answerQuestion } });

  // If-None-Match は弱比較。W/ と引用符を落として比べ、複数値と * も受ける。
  const matchesEtag = (header: string | undefined, etag: string): boolean => {
    if (header === undefined) return false;
    return header.split(",").some((value) => {
      const trimmed = value.trim();
      if (trimmed === "*") return true;
      const unquoted = (trimmed.startsWith("W/") ? trimmed.slice(2) : trimmed).replace(
        /^"|"$/g,
        "",
      );
      return unquoted === etag;
    });
  };

  // refresh=1 は、BFF が覚えている候補を使わずに取り直す。省くと、既存の呼び出しと同じ引数になる。
  const refreshOf = (c: PlainContext): [] | [{ refresh: true }] =>
    c.req.query("refresh") === "1" ? [{ refresh: true }] : [];

  const listModels = async (
    c: PlainContext,
    agent: ChatAgentKind,
    directory: () => Promise<string>,
  ) => {
    try {
      if (!models) return c.json({ error: "models_unavailable" }, 502);
      return c.json({ models: await models.list(agent, await directory(), ...refreshOf(c)) });
    } catch (error) {
      if (agent === "opencode" && error instanceof OpencodeServiceNotRunningError)
        return c.json({ error: "opencode_not_running" }, 502);
      return c.json({ error: "models_unavailable" }, 502);
    }
  };

  const listEfforts = async (
    c: PlainContext,
    agent: ChatAgentKind,
    model: AgentModel,
    directory: () => Promise<string>,
  ) => {
    try {
      if (!models) return c.json({ error: "efforts_unavailable" }, 502);
      return c.json({
        efforts: await models.efforts(agent, model, await directory(), ...refreshOf(c)),
      });
    } catch {
      return c.json({ error: "efforts_unavailable" }, 502);
    }
  };

  // effort を扱うペインの、エージェントとセッション、候補を読む作業ディレクトリ。セッションの
  // 在り処はクライアントから受け取らず、BFF がペイン id から引く。
  const effortTarget = async (c: IdContext) => {
    const resolved = await resolvePane(c);
    if (!resolved.ok) return { ok: false as const, response: resolved.response };
    const { state, paneId, pane } = resolved;
    if (!supportsEffortSwitch(pane.agent)) {
      return { ok: false as const, response: c.json({ error: "not_supported" }, 400) };
    }
    newSessions.retain(state);
    const source = store.chatSource(paneId);
    const sessionId = source?.agent === "pi" ? source.path : source?.sessionId;
    if (!pane.chat || source?.agent !== pane.agent || sessionId === undefined) {
      return { ok: false as const, response: c.json({ error: "not_available" }, 409) };
    }
    // `/new` のあと、最初の発言までは Herdr が旧セッションの ID を返す。会話ビューと同じく空として
    // 扱い、旧セッションを切り替えない。
    if (newSessions.waiting(paneId, source)) {
      return { ok: false as const, response: c.json({ error: "not_available" }, 409) };
    }
    if (effortSwitcher === null) {
      return { ok: false as const, response: c.json({ error: "not_available" }, 409) };
    }
    // 候補の取得の間に、別の端末から発言されたり、セッションが替わったりしうる。送信・書き込みの
    // 直前に、Herdr の今の状態で確かめ直す。BFF の状態（store）は git の読み取りで公開が遅れる。
    const ready = async () => {
      const latest = await panes.agentState({ paneId });
      return (
        (latest.status === "idle" || latest.status === "done") &&
        sameChatSource(source, chatSourceOf(latest.session)) &&
        !newSessions.waiting(paneId, source)
      );
    };
    try {
      const directory = await panes.directory({ paneId });
      return {
        ok: true as const,
        switcher: effortSwitcher,
        agent: pane.agent,
        paneId,
        sessionId,
        directory,
        ready,
      };
    } catch (error) {
      return { ok: false as const, response: paneFailure(c, error) };
    }
  };

  return {
    models: async (c: IdContext) => {
      const agent = c.req.query("agent");
      if (!supportsModelSelection(agent)) return c.json({ error: "invalid_request" }, 400);
      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId } = resolved;
      return listModels(c, agent, () => panes.directory({ paneId }));
    },
    efforts: async (c: IdContext) => {
      const agent = c.req.query("agent");
      const model = { provider: c.req.query("provider"), id: c.req.query("model") };
      if (!supportsModelSelection(agent) || !isAgentModel(model))
        return c.json({ error: "invalid_request" }, 400);
      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId } = resolved;
      return listEfforts(c, agent, model, () => panes.directory({ paneId }));
    },
    // 設定画面にはペインが無い。hwc の作業ディレクトリで読むと hwc リポジトリの
    // プロジェクト設定を拾うので、ホームで読む。
    homeModels: async (c: PlainContext) => {
      const agent = c.req.query("agent");
      if (!supportsModelSelection(agent)) return c.json({ error: "invalid_request" }, 400);
      return listModels(c, agent, async () => homeDirectory);
    },
    // 候補を読む口とは分ける。ラベルは表示の補いだけなので、読めなくても候補は返す。
    homeModelLabels: async (c: PlainContext) => {
      if (c.req.query("agent") !== "claude") {
        return c.json({ error: "invalid_request" }, 400);
      }
      if (modelLabels === undefined) return c.json({ labels: null });
      try {
        return c.json({ labels: await modelLabels.read() });
      } catch {
        return c.json({ labels: null });
      }
    },
    homeEfforts: async (c: PlainContext) => {
      const agent = c.req.query("agent");
      const model = { provider: c.req.query("provider"), id: c.req.query("model") };
      if (!supportsModelSelection(agent) || !isAgentModel(model))
        return c.json({ error: "invalid_request" }, 400);
      return listEfforts(c, agent, model, async () => homeDirectory);
    },
    chat: async (c: IdContext) => {
      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { state, paneId, pane } = resolved;
      newSessions.retain(state);

      // セッションの在り処はクライアントから受け取らず、BFF がペイン id から引く。
      const source = store.chatSource(paneId);
      if (!pane.chat || source === null) return c.json({ error: "no_chat" }, 404);

      const client = { pi: chat, opencode, codex, claude, agy }[source.agent];
      if (client === undefined) return c.json({ error: "chat_unavailable" }, 502);

      try {
        const raw = await client
          .snapshot(source.agent === "pi" ? source.path : source.sessionId)
          .catch((error: unknown) => {
            // 起動直後の Claude は最初の送信まで transcript が無い。502 にすると client が端末出力へ
            // 倒れ、起動バナーが会話の代わりに出る。読めない・壊れているときは今までどおり 502。
            if (error instanceof ChatMissingError && source.agent === "claude") {
              return claudeSnapshotOf(source.sessionId, [], false).snapshot;
            }
            throw error;
          });
        // agy の質問は、ダイアログが端末に出ている間だけ待ちとして返す。
        const live =
          source.agent === "agy"
            ? await keepLiveQuestion(raw, () => panes.read({ paneId, source: "detection" }))
            : raw;
        // 解決済みの既定は捨てる。預かりは残すので、/new の後は読み直せる（docs/adr/agent-launch.md）。
        piDefaults.dropResolved(paneId, live.model);
        const launched = launchModels.apply(paneId, source.agent, live);
        // 切り替えた値は、次の応答が transcript に載るまで表示を補う（docs/adr/claude-integration.md）。
        const switched =
          source.agent === "claude" && modelSwitcher !== null
            ? modelSwitcher.apply(paneId, source.sessionId, launched)
            : launched;
        // etag も変える。印が付く前の etag を持ったクライアントに 304 を返さない。
        const snapshot =
          source.agent === "claude" && (await isEndpointSession(source.sessionId))
            ? { ...switched, etag: `${switched.etag}+endpoint`, endpointSession: true as const }
            : switched;
        // 添付のチップに出すサイズは保存済みファイルの実バイト数。名前から引く。
        const withSizes = await attachAttachmentSizes(snapshot, {
          root: attachmentsRoot,
          paneId,
        });
        // 本文が指しているファイルを足す。中身が変わると etag も変わり、次の取得で新しい URL になる。
        const withFiles = await attachMessageFiles(
          withSizes,
          store.workspaceRoot(paneId),
          previewRoots,
        );
        if (!sameChatSource(source, store.chatSource(paneId))) {
          return c.json({ error: "chat_unavailable" }, 502);
        }
        const displayed = newSessions.apply(paneId, source, withFiles);
        c.header("ETag", `"${displayed.etag}"`);
        if (matchesEtag(c.req.header("if-none-match"), displayed.etag)) {
          return c.body(null, 304);
        }
        return c.json(displayed);
      } catch {
        return c.json({ error: "chat_unavailable" }, 502);
      }
    },
    // 質問への回答。Claude は Esc で閉じて本文で答え、pi はセッションの隣の answer ファイルを
    // 書き、OpenCode はサービスの API で答える（docs/adr/claude-integration.md /
    // docs/adr/pi-integration.md / docs/adr/opencode-integration.md）。
    answerQuestion: async (c: IdContext) => {
      const request = parseAnswerRequest(await c.req.json().catch(() => null));
      if (request === null) return c.json({ error: "invalid_request" }, 400);

      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId, pane } = resolved;

      // ask_user の回答はキーでも本文でもない。TUI のダイアログが開いていても、
      // ファイルだけを置いて待ちを解かせる。
      if (pane.agent === "pi") {
        const source = store.chatSource(paneId);
        if (!pane.chat || source?.agent !== "pi") {
          return c.json({ error: "not_waiting" }, 409);
        }
        const outcome = await askAnswerer.answer({
          paneId,
          sessionPath: source.path,
          blocked: pane.agentStatus === "blocked",
          request,
        });
        return outcome.ok ? c.json({ ok: true }) : c.json({ error: outcome.error }, outcome.status);
      }

      if (pane.agent === "agy") {
        const source = store.chatSource(paneId);
        if (!pane.chat || source?.agent !== "agy" || agyAnswerer === null) {
          return c.json({ error: "not_waiting" }, 409);
        }
        // Herdr の blocked は見ない。2 ページ目以降や Write-in の入力中は blocked にならない。
        const outcome = await agyAnswerer.answer({
          paneId,
          sessionId: source.sessionId,
          request,
        });
        return outcome.ok ? c.json({ ok: true }) : c.json({ error: outcome.error }, outcome.status);
      }

      if (pane.agent === "opencode") {
        const source = store.chatSource(paneId);
        if (!pane.chat || source?.agent !== "opencode" || opencodeAnswerer === null) {
          return c.json({ error: "not_waiting" }, 409);
        }
        const outcome = await opencodeAnswerer.answer({
          paneId,
          sessionId: source.sessionId,
          request,
        });
        return outcome.ok ? c.json({ ok: true }) : c.json({ error: outcome.error }, outcome.status);
      }

      if (pane.agent !== "claude") return c.json({ error: "not_claude" }, 400);

      // セッションの在り処はクライアントから受け取らず、BFF がペイン id から引く。
      const source = store.chatSource(paneId);
      if (!pane.chat || source?.agent !== "claude" || questionAnswerer === null) {
        return c.json({ error: "not_waiting" }, 409);
      }

      const outcome = await questionAnswerer.answer({
        paneId,
        sessionId: source.sessionId,
        blocked: pane.agentStatus === "blocked",
        request,
      });
      return outcome.ok ? c.json({ ok: true }) : c.json({ error: outcome.error }, outcome.status);
    },
    // 実行中の Claude のモデルと effort を、`/model` と `/effort` で切り替える
    // （docs/adr/claude-integration.md）。Claude だけ。
    switchModel: async (c: IdContext) => {
      const request = parseModelSwitchRequest(await c.req.json().catch(() => null));
      if (request === null) return c.json({ error: "invalid_request" }, 400);

      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId, pane } = resolved;
      if (pane.agent !== "claude") return c.json({ error: "not_claude" }, 400);

      // セッションの在り処はクライアントから受け取らず、BFF がペイン id から引く。
      const source = store.chatSource(paneId);
      // 接続先のペインは、起動で選んだモデルとエフォートのまま使う（docs/adr/model-endpoints.md）。
      if (
        !pane.chat ||
        source?.agent !== "claude" ||
        modelSwitcher === null ||
        (await isEndpointSession(source.sessionId))
      ) {
        return c.json({ error: "not_available" }, 409);
      }

      let directory: string;
      try {
        directory = await panes.directory({ paneId });
      } catch (error) {
        return paneFailure(c, error);
      }

      const outcome = await modelSwitcher.switch({
        paneId,
        sessionId: source.sessionId,
        directory,
        idle: pane.agentStatus === "idle" || pane.agentStatus === "done",
        blocked: () => {
          const state = store.get();
          return (state && findPane(state, paneId)?.agentStatus) === "blocked";
        },
        request,
      });
      return outcome.ok ? c.json({ ok: true }) : c.json({ error: outcome.error }, outcome.status);
    },
    // pi と OpenCode のペインで、モデルを変えずに選べる effort。クライアントは提供元を持たないので、
    // セッションのモデルは BFF が引いて返す（docs/adr/agent-input.md）。
    effortChoices: async (c: IdContext) => {
      const target = await effortTarget(c);
      if (!target.ok) return target.response;
      c.header("cache-control", "no-store");
      const { agent, sessionId, directory } = target;
      const outcome = await target.switcher.choices({
        agent,
        sessionId,
        directory,
        refresh: c.req.query("refresh") === "1",
      });
      return outcome.ok
        ? c.json(outcome.choices)
        : c.json({ error: outcome.error }, outcome.status);
    },
    // pi と OpenCode のモデルは変えず、effort だけを切り替える（docs/adr/agent-input.md）。
    switchEffort: async (c: IdContext) => {
      // ブラウザの期限は、要求を受けたときから数える。作業ディレクトリの取得も含む。
      const startedAt = Date.now();
      const request = parseEffortSwitchRequest(await c.req.json().catch(() => null));
      if (request === null) return c.json({ error: "invalid_request" }, 400);
      const target = await effortTarget(c);
      if (!target.ok) return target.response;
      const { agent, paneId, sessionId, directory, ready } = target;

      const outcome = await target.switcher.switch({
        agent,
        paneId,
        sessionId,
        directory,
        startedAt,
        ready,
        request,
      });
      return outcome.ok ? c.json({ ok: true }) : c.json({ error: outcome.error }, outcome.status);
    },
    defaultModel: async (c: IdContext) => {
      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId, pane } = resolved;
      // 既定モデルは pi の起動直後だけに意味がある。シェルや他のエージェントには出さない。
      if (pane.agent !== "pi" || !pane.chat) return c.json({ model: null, effort: null });

      let directory: string;
      try {
        directory = await panes.directory({ paneId });
      } catch (error) {
        return paneFailure(c, error);
      }
      // 表示だけの補い。読めなくても会話は止めず、何も出さない。
      c.header("cache-control", "no-store");
      try {
        return c.json((await piDefaults.read(paneId, directory)) ?? { model: null, effort: null });
      } catch {
        return c.json({ error: "default_model_unavailable" }, 502);
      }
    },
    launchModel: async (c: IdContext) => {
      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId, pane } = resolved;

      // 会話が読めるまでの表示だけに使う。シェルや、hwc 以外から起動したペインは空。
      c.header("cache-control", "no-store");
      const empty = { model: null, effort: null, autoReview: false };
      if (pane.agent === null) return c.json(empty);
      return c.json(launchModels.read(paneId, pane.agent) ?? empty);
    },
    activity: async (c: IdContext) => {
      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId, pane } = resolved;

      // 使い捨ての値。null を返すときも、ブラウザや中間に残さない。
      c.header("cache-control", "no-store");
      // 段階は会話の読み取りから導く。path はペイン id から引き、クライアントへは渡さない。
      // pi はセッションの隣の sidecar、Claude は transcript の進行行から読む（docs/adr/pi-integration.md / docs/adr/claude-integration.md）。
      const source = store.chatSource(paneId);
      if (!pane.chat || source === null) return c.json({ activity: null, session: null });
      if (source.agent === "pi") {
        return c.json({ activity: await readActivity(source.path), session: null });
      }
      // クライアントは保持中の値と session を比べ、変わっていれば捨てる。会話の id は渡すが、
      // path は渡さない。
      const session = source.sessionId;
      if (source.agent !== "claude" || claude?.activity === undefined) {
        return c.json({ activity: null, session });
      }
      // 段階は Herdr が working の間だけ返す。rewind の直後は idle なので、旧枝の未完了は出ない。
      if (pane.agentStatus !== "working") return c.json({ activity: null, session });
      try {
        const derived = await claude.activity(session);
        // ターンの最初の取得で、新しい prompt がまだ書かれていない間は出さない。
        const claimed = derived.prompt !== null && store.claimTurn(paneId, derived.prompt);
        return c.json({ activity: claimed ? derived.activity : null, session });
      } catch {
        return c.json({ activity: null, session });
      }
    },
    projects: async (c: IdContext) => {
      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId, pane } = resolved;
      // + メニューと `@` 候補は会話 ID が付く前のエージェントでも使う。シェルには出さない。
      if (pane.agent === null) return c.json({ error: "no_agent" }, 404);

      let cwd: string;
      try {
        cwd = await panes.directory({ paneId });
      } catch (error) {
        return paneFailure(c, error);
      }

      // マニフェストの追加を 30 秒まで待たせないよう、ブラウザ側にも残さない。
      c.header("cache-control", "no-store");
      try {
        return c.json(await projects.list({ cwd }));
      } catch {
        return c.json({ error: "projects_unavailable" }, 502);
      }
    },
  };
}

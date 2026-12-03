import { composeInputText } from "../../shared/attachments";
import { attachmentExists, attachmentFilePath } from "../attachments";
import { createPaneCloser } from "../close-pane";
import { createExitCleanup } from "../exit-cleanup";
import { createHandoff, type HandoffBaseline } from "../handoff";
import { createPane, startAgentInPane } from "../create-pane";
import { exceedsTextLimit, TEXT_TOO_LONG, TEXT_WITH_ATTACHMENTS_TOO_LONG } from "../herdr/panes";
import {
  isOpencodeCommand,
  parseInputBody,
  parseOutputQuery,
  parseRenameBody,
  parseSplitBody,
  parseStartBody,
} from "./panes-request";
import { type AppState, findPane, type TabState } from "../herdr/state";
import type { PaneCloseAction } from "../../shared/pane-close";
import { MAX_PANES_PER_TAB } from "../../shared/panes";
import { isAgentKind } from "../../shared/agents";
import { HerdrError } from "../herdr/socket";
import type { AppContext, IdContext } from "./context";

export function createPanesHandlers(ctx: AppContext) {
  const {
    store,
    panes,
    models,
    claude,
    claudeSettings,
    attachmentsRoot,
    current,
    freshPane,
    folderTrust,
    permissionPrompts,
    paneDialogs,
    launchModels,
    piDefaults,
    newSessions,
    resolvePane,
    resolveState,
    paneFailure,
    git,
    chat,
    opencode,
    codex,
    agy,
  } = ctx;

  const handoff = createHandoff({
    store,
    panes,
    git,
    chats: { pi: chat, claude, codex, opencode, agy },
    newSessions,
  });

  // 会話が見つからない記憶は、送信で transcript ができる可能性を受けて捨てる
  // （docs/adr/claude-integration.md）。
  const forgetClaudeMissing = (paneId: string) => {
    const source = store.chatSource(paneId);
    if (source?.agent === "claude") claude?.forgetMissing?.(source.sessionId);
  };

  const exitCleanup = createExitCleanup(store, panes, (paneId) => {
    launchModels.forget(paneId);
    piDefaults.forget(paneId);
    handoff.forget(paneId);
  });
  const closePane = createPaneCloser(store, panes, exitCleanup);
  const requestClose = async (c: IdContext, action: PaneCloseAction) => {
    const paneId = c.req.param("id") ?? "";
    try {
      const result = await closePane(paneId, action);
      if (result === "missing") return c.json({ error: "pane_not_found" }, 404);
      if (result === "changed") return c.json({ error: "pane_action_changed" }, 409);
      // 終了は、エージェントが消えたと観測した時点で exitCleanup が預かりと旧画面を捨てる。
      if (action === "close") {
        launchModels.forget(paneId);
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

  const findPaneTab = (state: AppState, paneId: string): TabState | null => {
    for (const workspace of state.workspaces) {
      for (const tab of workspace.tabs) {
        if (tab.panes.some((pane) => pane.id === paneId)) return tab;
      }
    }
    return null;
  };

  return {
    output: async (c: IdContext) => {
      const query = parseOutputQuery(new URL(c.req.url).searchParams);
      if (!query.ok) return c.json({ error: query.error }, query.status);

      try {
        const resolved = await resolvePane(c);
        if (!resolved.ok) return resolved.response;
        const { state, paneId, pane } = resolved;
        const paneIds = state.workspaces.flatMap((workspace) =>
          workspace.tabs.flatMap((tab) => tab.panes.map((item) => item.id)),
        );
        folderTrust.retain(paneIds);
        permissionPrompts.retain(paneIds);
        const output = await panes.read({ paneId, ...query.value });
        const interaction = await paneDialogs.interaction(pane);
        return c.json({ ...output, interaction });
      } catch (error) {
        return paneFailure(c, error);
      }
    },
    clearOutput: async (c: IdContext) => {
      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId } = resolved;

      try {
        await panes.clear({ paneId });
        // 状態は変わらない。表示はクライアントが次の read で置き換える。
        return c.json({ ok: true });
      } catch (error) {
        return paneFailure(c, error);
      }
    },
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
    input: async (c: IdContext) => {
      // body は JSON として読み切ってから text のバイト数で上限を見る。Content-Type の検証で
      // browser の cross-origin は preflight に落ちるが、LAN の非 browser client はここまで
      // 到達し得る。その場合の巨大 body は Bun の body 読み込みに任せる。
      const body = await c.req.json().catch(() => null);
      const input = parseInputBody(body);
      if (!input.ok) return c.json({ error: input.error }, input.status);

      const paneId = c.req.param("id");
      const paths: string[] = [];
      const state = await current();
      // 入力は TUI のダイアログへ届く。ペインを確認できないまま送らない。
      if (state === null) return c.json({ error: "herdr_unavailable" }, 502);
      newSessions.retain(state);
      const pane = findPane(state, paneId);
      // 送信直前の状態で決める。下の fresh で上書きする。
      let agent = pane?.agent ?? null;
      if (pane !== null) {
        try {
          if (await paneDialogs.shown(pane)) return c.json({ error: "confirmation_pending" }, 409);
        } catch (error) {
          return paneFailure(c, error);
        }
      }
      // 添付が無いときは Herdr の pane_not_found に任せる。ペインの実在を状態から引くと、
      // 従来の経路に余分な往復が増える。
      if (input.value.attachments.length > 0) {
        const resolved = await resolvePane(c);
        if (!resolved.ok) return resolved.response;
        const { pane } = resolved;
        // Antigravity と Codex は最初のターンまで pane.chat が false のまま。
        // エージェントのペインなら会話 ID が付く前でも添付を添えて送れる。
        if (pane.agent === null) return c.json({ error: "no_agent" }, 404);

        // 書式は parseInputBody が見ている。ここではこのペインの保存先の実在を確かめる。
        for (const name of input.value.attachments) {
          const path = attachmentFilePath(attachmentsRoot, paneId, name);
          if (path === null || !(await attachmentExists(attachmentsRoot, paneId, name))) {
            return c.json({ error: "invalid_request" }, 400);
          }
          paths.push(path);
        }
      }

      // 上限は注記を組み立てた後の本文で測る。パスの分だけ書ける量が減る。
      const text = composeInputText(input.value.text, paths);
      if (exceedsTextLimit(text)) {
        return c.json(
          { error: paths.length === 0 ? TEXT_TOO_LONG : TEXT_WITH_ATTACHMENTS_TOO_LONG },
          413,
        );
      }

      // 状態の照合は送信の直前に行う。確認の途中で blocked に変わる競合や、状態の
      // キャッシュが古いままの送信を防ぐ。ペインを確認できなければ送らない。
      try {
        const fresh = await freshPane(paneId);
        if (fresh === null) return c.json({ error: "pane_not_found" }, 404);
        agent = fresh.agent;
        // 送信直前にエージェントが終わってシェルへ戻っていれば、添付注記を送らない。
        if (paths.length > 0 && fresh.agent === null) {
          return c.json({ error: "no_agent" }, 404);
        }
        if (fresh.agent === "pi" && fresh.agentStatus === "blocked") {
          return c.json({ error: "not_waiting" }, 409);
        }
        // 最初の確認からここまでの間にダイアログが開くことがある（承認は操作の直前に
        // 出る）。種別が同じでも、送る直前に必ず画面を読み直す。
        if (await paneDialogs.shown(fresh)) {
          return c.json({ error: "confirmation_pending" }, 409);
        }
        // 種別が変わっていたら、新しい種別の状態を取り直す。古い種別の確認結果で
        // ダイアログへ本文を流さない。
        if (pane === null || fresh.agent !== pane.agent) {
          // 確認の読み取り中に状態が変わる。送信直前にもう一度確かめる。
          const afterTrust = await freshPane(paneId);
          if (afterTrust === null) return c.json({ error: "pane_not_found" }, 404);
          if (afterTrust.agent !== fresh.agent) {
            return c.json({ error: "not_waiting" }, 409);
          }
          if (afterTrust.agent === "pi" && afterTrust.agentStatus === "blocked") {
            return c.json({ error: "not_waiting" }, 409);
          }
        }
      } catch (error) {
        return paneFailure(c, error);
      }

      const sourceBefore = store.chatSource(paneId);
      try {
        if (
          input.value.submit &&
          agent === "opencode" &&
          isOpencodeCommand(input.value.text, paths.length)
        ) {
          await panes.sendCommand({ paneId, text });
        } else {
          await panes.send({ paneId, text, submit: input.value.submit });
        }
      } catch (error) {
        return paneFailure(c, error);
      }
      // 手動の入力が通ったら、拒否された引継ぎ文はもう要らない。Herdr が会話 ID や
      // working を報告するまでに送り直すと、同じペインへ二重に届く。
      handoff.forget(paneId);
      // 送信は通った。transcript は最初の送信でできるので、見つからない記憶を捨て、
      // 次の poll で会話ビューへ切り替える（ENTER を送らない入力ではできない。docs/adr/claude-integration.md）。
      if (input.value.submit) {
        if (sourceBefore?.agent === agent) {
          newSessions.sent(paneId, sourceBefore, input.value.text, paths.length);
        }
        forgetClaudeMissing(paneId);
      }
      return c.json({ ok: true });
    },
    process: async (c: IdContext) => {
      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId } = resolved;

      try {
        return c.json({ process: await panes.process({ paneId }) });
      } catch (error) {
        return paneFailure(c, error);
      }
    },
    stop: async (c: IdContext) => {
      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId, pane } = resolved;

      // シェルは前景プロセスを C-c で止める。プロンプトへの C-c は入力中の行を消すだけなので、
      // 何か動いているときだけ送る。画面が古いだけの再クリックは成功として扱う。
      if (pane.agent === null) {
        try {
          if ((await panes.process({ paneId })).running) await panes.interrupt({ paneId });
          return c.json({ ok: true });
        } catch (error) {
          return paneFailure(c, error);
        }
      }

      // 確認のダイアログは working と blocked の間に出る。その間だけ画面を読み、止める操作が
      // 確認への回答になってしまう経路を塞ぐ（docs/adr/agent-input.md）。それ以外の状態では
      // 画面を読まないので、読めないペインでも従来どおりの no-op を返す。
      if (pane.agentStatus === "working" || pane.agentStatus === "blocked") {
        try {
          if (await paneDialogs.shown(pane)) {
            return c.json({ error: "confirmation_pending" }, 409);
          }
        } catch (error) {
          return paneFailure(c, error);
        }
      }

      // 止まっているペインに Esc を送ると、入力欄やダイアログを閉じてしまう。
      // 画面が古いだけの再クリックは成功として扱い、状態の反映はイベントに任せる。
      if (pane.agentStatus !== "working") return c.json({ ok: true });

      try {
        await panes.stop({ paneId, agent: isAgentKind(pane.agent) ? pane.agent : null });
        return c.json({ ok: true });
      } catch (error) {
        return paneFailure(c, error);
      }
    },
    focus: async (c: IdContext) => {
      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId } = resolved;

      try {
        await panes.focus({ paneId });
        // 状態の取り直しは Herdr のイベント（pane.focused / pane.agent_status_changed）に任せる。
        // ここで refresh を待つと、成功した focus が再取得の失敗で 502 になる。
        return c.json({ ok: true });
      } catch (error) {
        return paneFailure(c, error);
      }
    },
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
    split: async (c: IdContext) => {
      // 追加の指定（名前・起動するエージェント）は body から読む。body 無しは不正。
      const body = await c.req.json().catch(() => null);
      const request = parseSplitBody(body);
      if (!request.ok) return c.json({ error: request.error }, request.status);

      const resolved = await resolveState(c);
      if (!resolved.ok) return resolved.response;
      const paneId = c.req.param("id");
      const tab = findPaneTab(resolved.state, paneId);
      if (tab === null) return c.json({ error: "pane_not_found" }, 404);
      // 画面が古い・同時に押された場合の取りこぼしを、Herdr を呼ぶ前に止める。
      if (tab.panes.length >= MAX_PANES_PER_TAB) return c.json({ error: "pane_limit" }, 409);

      try {
        const result = await createPane(
          panes,
          paneId,
          request.value,
          models,
          piDefaults,
          claudeSettings,
        );
        // 名前の付け直しに失敗してもエージェントは起動している。起動できた場合だけ、
        // 選んだモデルを会話に載るまでの表示に使う。
        if (result.ok || result.error === "pane_rename_failed") {
          launchModels.select(
            result.paneId,
            request.value.agent,
            request.value.model,
            request.value.effort ?? null,
          );
        }
        if (!result.ok) {
          if (result.error === "pane_limit") return c.json({ error: result.error }, 409);
          return c.json({ error: result.error, paneId: result.paneId }, 502);
        }

        // 取り直しは pane.created に任せる。
        return c.json({ paneId: result.paneId });
      } catch (error) {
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

      // 引継ぎ元は起動の前に読む。起動を待つ間の変化を、送信の直前に見つけるため。
      const { handoffFrom } = request.value;
      let baseline: HandoffBaseline | null = null;
      if (handoffFrom !== null) baseline = await handoff.baseline(handoffFrom, paneId);

      try {
        const failure = await startAgentInPane(
          panes,
          paneId,
          request.value,
          models,
          piDefaults,
          claudeSettings,
        );
        if (failure !== null) return c.json({ error: failure }, 502);
        // 分割 API と同じく、最初のメッセージを送るまでのモデル表示に使う。
        launchModels.select(
          paneId,
          request.value.agent,
          request.value.model,
          request.value.effort ?? null,
        );
        if (baseline === null) {
          // 取り直しは pane.updated に任せる。
          return c.json({ ok: true });
        }
        const result = await handoff.send(paneId, baseline, request.value.agent);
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
  };
}

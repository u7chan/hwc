import { agentInputText } from "../../../shared/agent-commands";
import { composeInputText } from "../../../shared/attachments";
import { isAgentKind } from "../../../shared/agents";
import { attachmentExists, attachmentFilePath } from "../../attachments";
import { exceedsTextLimit, TEXT_TOO_LONG, TEXT_WITH_ATTACHMENTS_TOO_LONG } from "../../herdr/panes";
import { findPane } from "../../herdr/state";
import type { AppContext, IdContext } from "../context";
import { isOpencodeCommand, parseInputBody } from "../panes-request";
import type { PanesDeps } from "./deps";

export function createInputHandlers(ctx: AppContext, deps: PanesDeps) {
  const {
    store,
    panes,
    attachmentsRoot,
    current,
    freshPane,
    paneDialogs,
    newSessions,
    resolvePane,
    paneFailure,
  } = ctx;
  const { handoff, forgetClaudeMissing } = deps;

  return {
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
          const { submit } = input.value;
          // 添付注記の付いた本文はコマンドではないので、書き換えない。
          await panes.send({
            paneId,
            text: submit && paths.length === 0 ? agentInputText(agent, text) : text,
            submit,
          });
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
  };
}

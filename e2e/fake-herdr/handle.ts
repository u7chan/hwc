import type net from "node:net";
import { stat, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import { isAgentKind } from "../../src/shared/agents";
import { ATTACHED_FILES_OPEN } from "../../src/shared/attachments";
import { CLAUDE_TRUST_FOCUSED_SCREEN, CLAUDE_TRUST_SCREEN } from "../fixtures/folder-trust";
import {
  DEFAULT_PI_EFFORT,
  DEFAULT_PI_MODEL,
  HANDOFF_FAILS_MODEL_ID,
  START_FAILS_MODEL_ID,
  STARTUP_MODELS,
} from "../fixtures/scenario";
import type { Agy } from "./agy";
import type { AgyPermission } from "./agy-permission";
import type { CodexLive } from "./codex-live";
import type { Claude } from "./claude";
import type { CodexPermission } from "./codex-permission";
import type { FakeContext } from "./context";
import type { Layout } from "./layout";
import type { Pi } from "./pi";
import type { Workspaces } from "./workspaces";

type WireRequest = { id?: string; method?: string; params?: unknown };

// detached HEAD の `.git/HEAD` は、ブランチの参照ではなくコミットの sha になる。
const DETACHED_HEAD = "0123456789abcdef0123456789abcdef01234567";

export function createHandle(
  ctx: FakeContext,
  pi: Pi,
  workspaces: Workspaces,
  paneLayouts: Layout,
  claude: Claude,
  agy: Agy,
  agyPermission: AgyPermission,
  codexLive: CodexLive,
  codexPermission: CodexPermission,
) {
  const {
    root,
    snapshot,
    outputs,
    revisions,
    pendingPiSessions,
    pendingCodexThreads,
    subscribers,
    foreground,
    send,
    broadcast,
    findPane,
    foregroundJob,
    stopListener,
    later,
  } = ctx;
  const {
    focus,
    closePane,
    moveWorkspaceBlock,
    removeWorkspace,
    removeWorktree,
    createWorktree,
    createWorkspace,
    setAgentStatus,
    refreshAggregates,
  } = workspaces;
  const {
    activityEpochs,
    appendCompaction,
    appendRewindMarker,
    appendUserEntry,
    applyThinking,
    clearPiActivity,
    drafts,
    editorScreen,
    isPiPane,
    startCodexThread,
    startNewCodexSession,
    startPiActivity,
  } = pi;
  const { createTab } = paneLayouts;
  const { start: startClaudeActivity } = claude;

  // E2E の操作が fixture の外のチェックアウトを書き換えないよう、根の下だけを受ける。
  const withinRoot = (target: string): string | null => {
    const base = resolve(root);
    const resolved = resolve(target);
    return resolved === base || resolved.startsWith(`${base}/`) ? resolved : null;
  };

  const handle = async (socket: net.Socket, line: string) => {
    let message: WireRequest;
    try {
      message = JSON.parse(line) as WireRequest;
    } catch {
      return;
    }
    const id = typeof message.id === "string" ? message.id : "";
    const params = (message.params ?? {}) as Record<string, unknown>;

    switch (message.method) {
      case "session.snapshot":
        send(socket, { id, result: { type: "session_snapshot", snapshot } });
        return;
      case "events.subscribe":
        subscribers.add(socket);
        send(socket, { id, result: { type: "subscription_started" } });
        return;
      case "pane.read": {
        const paneId = typeof params.pane_id === "string" ? params.pane_id : "";
        if (findPane(paneId) === null) {
          send(socket, { id, error: { code: "pane_not_found", message: paneId } });
          return;
        }
        send(socket, {
          id,
          result: {
            type: "pane_read",
            read: {
              pane_id: paneId,
              // Herdr が agent の検出に使う画面。会話のある pi は TUI の画面になる。
              text:
                (params.source === "detection" ? await editorScreen(paneId) : null) ??
                outputs.get(paneId) ??
                "",
              truncated: false,
              revision: revisions.get(paneId) ?? 0,
            },
          },
        });
        return;
      }
      case "pane.clear": {
        const paneId = typeof params.pane_id === "string" ? params.pane_id : "";
        if (findPane(paneId) === null) {
          send(socket, { id, error: { code: "pane_not_found", message: paneId } });
          return;
        }
        // 実 Herdr は画面とスクロールバックを消し、入力中の 1 行だけを残す。
        const lines = (outputs.get(paneId) ?? "").split("\n").filter((line) => line !== "");
        const prompt = lines.at(-1) ?? "";
        outputs.set(paneId, prompt === "" ? "" : `${prompt}\n`);
        revisions.set(paneId, (revisions.get(paneId) ?? 0) + 1);
        send(socket, { id, result: { type: "ok" } });
        return;
      }
      case "pane.process_info": {
        const paneId = typeof params.pane_id === "string" ? params.pane_id : "";
        if (findPane(paneId) === null) {
          send(socket, { id, error: { code: "pane_not_found", message: paneId } });
          return;
        }
        const job = foregroundJob(paneId);
        send(socket, {
          id,
          result: {
            type: "pane_process_info",
            process_info: {
              pane_id: paneId,
              shell_pid: 100,
              foreground_process_group_id: job === null ? 100 : job.pid,
              foreground_processes: [job ?? { pid: 100, name: "bash", cmdline: "/bin/bash" }],
            },
          },
        });
        return;
      }
      case "agent.prompt": {
        const target = typeof params.target === "string" ? params.target : "";
        // 実 Herdr と同じく、ペイン ID でもエージェント名でも指定できる。hwc は名前で送る。
        const targetAgent = snapshot.agents?.find(
          (item) => item.pane_id === target || item.name === target,
        );
        const paneId = targetAgent?.pane_id ?? target;
        const agent = targetAgent;
        const pane = findPane(paneId);
        if (pane === null || !isAgentKind(agent?.agent)) {
          send(socket, { id, error: { code: "agent_not_ready", message: paneId } });
          return;
        }
        if (ctx.handoffBlocked.delete(paneId)) {
          send(socket, { id, error: { code: "agent_blocked", message: paneId } });
          return;
        }
        if (pane.agent_status === "blocked") {
          send(socket, { id, error: { code: "agent_blocked", message: paneId } });
          return;
        }
        const text = typeof params.text === "string" ? params.text : "";
        // `/quit` 以外は、起動直後の引継ぎ文。通常の送信と同じく会話へ追記する。
        if (text !== "/quit") {
          if (text === "") {
            send(socket, { id, error: { code: "invalid_params", message: "text" } });
            return;
          }
          if (!(await claude.appendUser(paneId, text))) {
            await startCodexThread(paneId);
            await appendUserEntry(paneId, text);
          }
          send(socket, { id, result: { type: "ok" } });
          broadcast("pane.updated", { pane_id: paneId });
          return;
        }
        setAgentStatus(paneId, "idle");
        pane.agent_status = "unknown";
        pane.agent_session = null;
        snapshot.agents = (snapshot.agents ?? []).filter((item) => item.pane_id !== paneId);
        // 実 Herdr と同じく、終了したエージェントの画面は消さずにシェルのプロンプトを足す。
        // hwc が終了を観測して pane.clear を送るので、E2E では消えた後の表示も確かめられる。
        const screen = outputs.get(paneId) ?? "";
        outputs.set(
          paneId,
          screen === "" || screen.endsWith("\n") ? `${screen}$ ` : `${screen}\n$ `,
        );
        revisions.set(paneId, (revisions.get(paneId) ?? 0) + 1);
        send(socket, { id, result: { type: "ok" } });
        broadcast("pane.updated", { pane_id: paneId });
        return;
      }
      case "pane.send_input": {
        const paneId = typeof params.pane_id === "string" ? params.pane_id : "";
        if (findPane(paneId) === null) {
          send(socket, { id, error: { code: "pane_not_found", message: paneId } });
          return;
        }
        const text = typeof params.text === "string" ? params.text : "";
        // 質問のダイアログを開いている agy は、本文を画面に足さず、入力欄へ打つ。
        const typedKeys = Array.isArray(params.keys)
          ? params.keys.filter((key): key is string => typeof key === "string")
          : [];
        if (await agy.input(paneId, text, typedKeys)) {
          send(socket, { id, result: { type: "ok" } });
          return;
        }
        if (await codexLive.input(paneId, text, typedKeys)) {
          send(socket, { id, result: { type: "ok" } });
          return;
        }
        // 会話のある pi の入力欄。Enter なしの本文は下書きに残し、会話にも画面にも足さない。
        if (isPiPane(paneId) && !text.includes(ATTACHED_FILES_OPEN)) {
          if (!typedKeys.includes("enter")) {
            drafts.set(paneId, `${drafts.get(paneId) ?? ""}${text}`);
            send(socket, { id, result: { type: "ok" } });
            return;
          }
          // `/thinking <level>` は発言にならない。下書きがあれば実 pi では下書きの続きになるが、
          // hwc は送らないので、ここでは扱わない。
          if (!drafts.has(paneId) && (await applyThinking(paneId, text))) {
            send(socket, { id, result: { type: "ok" } });
            broadcast("pane.updated", { pane_id: paneId });
            return;
          }
          drafts.delete(paneId);
        }
        outputs.set(paneId, `${outputs.get(paneId) ?? ""}${text}\n`);
        revisions.set(paneId, (revisions.get(paneId) ?? 0) + 1);
        // フィクスチャ専用。実 Herdr と同じく、シェルの cd はスナップショットの cwd を
        // 変えるがイベントは流さない。hwc の可視中の取り直しで追随することを確かめる
        // （docs/adr/herdr-socket.md）。git checkout も同じく、HEAD を書くだけでイベントは流さない。
        const shellLine = text.includes(ATTACHED_FILES_OPEN) ? null : text.trim();
        const hasAgent = snapshot.agents?.some((agent) => agent.pane_id === paneId) === true;
        if (shellLine !== null && !hasAgent && !foreground.has(paneId)) {
          const cd = /^cd (\S+)$/.exec(shellLine);
          if (cd !== null) {
            const pane = findPane(paneId);
            const target = withinRoot(cd[1]!);
            if (pane !== null && target !== null) {
              const info = await stat(target).catch(() => null);
              if (info?.isDirectory() === true) pane.cwd = target;
            }
            send(socket, { id, result: { type: "ok" } });
            return;
          }
          const checkout = /^git checkout (\S+)$/.exec(shellLine);
          if (checkout !== null) {
            // --detach は実 git と同じく HEAD にコミットを書き、ブランチから外す。
            const head =
              checkout[1] === "--detach" ? DETACHED_HEAD : `ref: refs/heads/${checkout[1]}`;
            const cwd = findPane(paneId)?.cwd;
            const target = typeof cwd === "string" ? withinRoot(cwd) : null;
            if (target !== null) {
              try {
                await writeFile(join(target, ".git", "HEAD"), `${head}\n`);
              } catch {
                // git 管理外の場所では何も起きない。架空のシェルも同じく黙って戻る。
              }
            }
            send(socket, { id, result: { type: "ok" } });
            return;
          }
        }
        // フィクスチャ専用の入力。実 Herdr には無い。既読を進めない限り idle にならない
        // done を E2E から作れるようにして、終了時刻の表示と端末間の一致を確かめる。
        if (text.trim() === "/done") {
          send(socket, { id, result: { type: "ok" } });
          setAgentStatus(paneId, "done");
          return;
        }
        // フィクスチャ専用の入力。許可待ちや質問で止まった状態を E2E から作る。
        // 実 Herdr では、ペインが人間の応答を待つと blocked になる。
        if (text.trim() === "/blocked") {
          send(socket, { id, result: { type: "ok" } });
          setAgentStatus(paneId, "blocked");
          return;
        }
        // フィクスチャ専用の入力。mypi の ask_user を模し、セッションの隣に pending を置いて
        // blocked にする。`/ask` は選択肢、`/ask-text` は自由入力（docs/e2e.md）。
        if (
          !text.includes(ATTACHED_FILES_OPEN) &&
          (text.trim() === "/ask" || text.trim() === "/ask-text")
        ) {
          send(socket, { id, result: { type: "ok" } });
          // 送信の控えが「送信中」のまま残らないよう、実セッションにも発言として残す。
          await pi.appendUserEntry(paneId, text);
          await pi.startAsk(
            paneId,
            text.trim() === "/ask-text" ? null : ["そのまま進める", "いったん止める"],
          );
          return;
        }
        // フィクスチャ専用の入力。Claude のペインを working にし、transcript の進行行を
        // 時間差で追記する（docs/e2e.md、docs/adr/claude-integration.md）。
        if (!text.includes(ATTACHED_FILES_OPEN) && text.trim() === "/activity") {
          send(socket, { id, result: { type: "ok" } });
          await startClaudeActivity(paneId);
          return;
        }
        const rewind = text.includes(ATTACHED_FILES_OPEN)
          ? null
          : /^\/hwc-rewind (\S+) (\S+)$/.exec(text.trim());
        if (rewind !== null) {
          send(socket, { id, result: { type: "ok" } });
          await appendRewindMarker(paneId, rewind[1]!, rewind[2]!);
          broadcast("pane.updated", { pane_id: paneId });
          return;
        }
        const compact =
          !text.includes(ATTACHED_FILES_OPEN) && /^\/compact(?: |$)/.test(text.trim());
        if (compact) {
          send(socket, { id, result: { type: "ok" } });
          later(async () => {
            try {
              await appendCompaction(paneId);
            } catch {
              // 追記に失敗しても idle に戻す。E2E の状態を止めない。
            } finally {
              // 実 Herdr の pi 拡張は手動 compaction を working として報告しない。
              // ここでも working にせず、hwc のローカルな圧縮中表示を確かめる。
              setAgentStatus(paneId, "idle");
            }
          }, 1200);
          return;
        }
        // 実 Pi の /reload はセッションに何も書かず、agent_status も変えない。
        // hwc が「送信中」を畳むことを確かめるため、ここでも working にしない。
        if (!text.includes(ATTACHED_FILES_OPEN) && text.trim() === "/reload") {
          send(socket, { id, result: { type: "ok" } });
          return;
        }
        // フィクスチャ専用の入力。1h キャッシュの表示を、1 時間待たずに確かめるための
        // 完了応答を書く（docs/e2e.md）。
        if (!text.includes(ATTACHED_FILES_OPEN) && (await claude.cacheTurn(paneId, text))) {
          send(socket, { id, result: { type: "ok" } });
          broadcast("pane.updated", { pane_id: paneId });
          return;
        }
        // フィクスチャ専用の `/new`。Claude のペインを、会話の無い新しいセッションへ切り替える。
        if (
          !text.includes(ATTACHED_FILES_OPEN) &&
          text.trim() === "/new" &&
          (await claude.startNewSession(paneId))
        ) {
          send(socket, { id, result: { type: "ok" } });
          broadcast("pane.updated", { pane_id: paneId });
          return;
        }
        // Claude のローカルコマンド（`/model`・`/effort`）は発言にならず、結果だけを書く。
        if (await claude.runLocalCommand(paneId, text)) {
          send(socket, { id, result: { type: "ok" } });
          return;
        }
        // Claude は発言を transcript へ書き、応答待ちの hook の記録を消す。
        if (await claude.appendUser(paneId, text)) {
          send(socket, { id, result: { type: "ok" } });
          broadcast("pane.updated", { pane_id: paneId });
          return;
        }
        // 実 Codex は最初のターンで thread を書く。ここでセッションが付き、次の取り直しで
        // 会話ビューに切り替わる（docs/adr/codex-integration.md）。`/clear` の後は、BFF の待ちが
        // 解けるまで Herdr が旧 thread を返す（docs/adr/agent-input.md）。
        if (startNewCodexSession(paneId, text)) {
          send(socket, { id, result: { type: "ok" } });
          broadcast("pane.updated", { pane_id: paneId });
          return;
        }
        await startCodexThread(paneId);
        await appendUserEntry(paneId, text);
        send(socket, { id, result: { type: "ok" } });
        broadcast("pane.updated", { pane_id: paneId });
        await startPiActivity(paneId);
        return;
      }
      case "pane.send_keys": {
        const paneId = typeof params.pane_id === "string" ? params.pane_id : "";
        const target = findPane(paneId);
        if (target === null) {
          send(socket, { id, error: { code: "pane_not_found", message: paneId } });
          return;
        }
        const keys = Array.isArray(params.keys)
          ? params.keys.filter((key): key is string => typeof key === "string")
          : [];
        if (await agy.keys(paneId, keys)) {
          send(socket, { id, result: { type: "ok" } });
          return;
        }
        if (await agyPermission.keys(paneId, keys)) {
          send(socket, { id, result: { type: "ok" } });
          return;
        }
        if (await codexPermission.keys(paneId, keys)) {
          send(socket, { id, result: { type: "ok" } });
          return;
        }
        if (await codexLive.keys(paneId, keys)) {
          send(socket, { id, result: { type: "ok" } });
          return;
        }
        if (
          keys.length === 1 &&
          keys[0] === "enter" &&
          outputs.get(paneId)?.includes("› 1. Trust and continue")
        ) {
          // 信頼の確定は最初のターンではない。実 Codex と同じく、会話 ID は最初の本文送信で付く。
          outputs.set(paneId, "Codex is ready.\n");
          revisions.set(paneId, (revisions.get(paneId) ?? 0) + 1);
          setAgentStatus(paneId, "idle");
        }
        if (
          keys.length === 1 &&
          keys[0] === "enter" &&
          outputs.get(paneId)?.includes("Trust project folder?")
        ) {
          outputs.set(paneId, "› Ask pi to do anything\n");
          revisions.set(paneId, (revisions.get(paneId) ?? 0) + 1);
          setAgentStatus(paneId, "idle");
        }
        // Claude の信頼確認はカーソルが「No, exit」から始まる。↓ で Yes へ移り、その画面での
        // Enter だけが信頼になる。
        if (
          keys.length === 1 &&
          keys[0] === "down" &&
          outputs.get(paneId) === CLAUDE_TRUST_SCREEN
        ) {
          outputs.set(paneId, CLAUDE_TRUST_FOCUSED_SCREEN);
          revisions.set(paneId, (revisions.get(paneId) ?? 0) + 1);
        }
        if (
          keys.length === 1 &&
          keys[0] === "enter" &&
          outputs.get(paneId) === CLAUDE_TRUST_FOCUSED_SCREEN
        ) {
          outputs.set(paneId, "❯ \n");
          revisions.set(paneId, (revisions.get(paneId) ?? 0) + 1);
          setAgentStatus(paneId, "idle");
        }
        if (
          keys.length === 1 &&
          keys[0] === "enter" &&
          outputs.get(paneId)?.includes("> Yes, I trust this folder")
        ) {
          outputs.set(paneId, "> \n");
          revisions.set(paneId, (revisions.get(paneId) ?? 0) + 1);
          setAgentStatus(paneId, "idle");
        }
        // 停止ボタンは Esc だけを送る。実 Herdr と同じく、実行中のエージェントは
        // idle に戻ったものとして次のスナップショットを作る。
        if (keys.some((key) => key === "esc" || key === "escape")) {
          await pi.appendAbort(paneId);
          // Esc は TUI のダイアログを閉じる。mypi も pending と answer を消す。
          await pi.cancelAsk(paneId);
          await claude.dismissQuestion(paneId);
          activityEpochs.set(paneId, (activityEpochs.get(paneId) ?? 0) + 1);
          void clearPiActivity(paneId);
          target.agent_status = "idle";
          const tab = snapshot.tabs?.find((item) => item.tab_id === target.tab_id);
          if (tab) tab.agent_status = "idle";
          const workspace = snapshot.workspaces?.find(
            (item) => item.workspace_id === target.workspace_id,
          );
          if (workspace) workspace.agent_status = "idle";
        }
        // シェルの C-c は前景プロセスを止める。端末にも送ったキーを残す。
        if (keys.some((key) => key === "C-c")) {
          stopListener(paneId);
          foreground.delete(paneId);
          outputs.set(paneId, `${outputs.get(paneId) ?? ""}^C\n`);
          revisions.set(paneId, (revisions.get(paneId) ?? 0) + 1);
        }
        send(socket, { id, result: { type: "ok" } });
        broadcast("pane.updated", { pane_id: paneId });
        return;
      }
      case "agent.focus": {
        const paneId = typeof params.target === "string" ? params.target : "";
        const target = findPane(paneId);
        if (target === null || !focus(paneId)) {
          send(socket, { id, error: { code: "pane_not_found", message: paneId } });
          return;
        }
        send(socket, { id, result: { type: "ok" } });
        broadcast("pane.focused", { pane_id: paneId });
        // 実 Herdr は focus したペインの seen を進める。hwc が既読に使うのはこの 1 点で、
        // done だけが idle に戻る（working / blocked はそのまま）。
        if (target.agent_status === "done") {
          target.agent_status = "idle";
          refreshAggregates(target);
          broadcast("pane.updated", { pane_id: paneId });
        }
        return;
      }
      // 起動の完了判定を進める照会。架空 Herdr の起動は agent.start の応答で完了している。
      case "agent.get": {
        const target = typeof params.target === "string" ? params.target : "";
        const agent = snapshot.agents?.find((item) => item.pane_id === target);
        send(
          socket,
          agent === undefined
            ? { id, error: { code: "agent_not_found", message: target } }
            : { id, result: { type: "agent_info", agent } },
        );
        return;
      }
      case "pane.get": {
        const paneId = typeof params.pane_id === "string" ? params.pane_id : "";
        const pane = findPane(paneId);
        send(
          socket,
          pane === null
            ? { id, error: { code: "pane_not_found", message: paneId } }
            : { id, result: { type: "pane_info", pane } },
        );
        return;
      }
      case "tab.create": {
        const workspaceId = typeof params.workspace_id === "string" ? params.workspace_id : "";
        const created = createTab(workspaceId);
        if (created === null) {
          send(socket, { id, error: { code: "workspace_not_found", message: workspaceId } });
          return;
        }
        send(socket, {
          id,
          result: { type: "tab_created", tab: created.tab, root_pane: created.rootPane },
        });
        broadcast("tab.created", { tab_id: created.tab.tab_id });
        broadcast("pane.created", { pane_id: created.rootPane.pane_id });
        return;
      }
      case "pane.rename": {
        const paneId = typeof params.pane_id === "string" ? params.pane_id : "";
        const pane = findPane(paneId);
        if (pane === null) {
          send(socket, { id, error: { code: "pane_not_found", message: paneId } });
          return;
        }
        pane.label = typeof params.label === "string" ? params.label : null;
        send(socket, { id, result: { type: "ok" } });
        broadcast("pane.updated", { pane_id: paneId });
        return;
      }
      case "agent.start": {
        const paneId = typeof params.pane_id === "string" ? params.pane_id : "";
        const pane = findPane(paneId);
        if (pane === null) {
          send(socket, { id, error: { code: "pane_not_found", message: paneId } });
          return;
        }
        const kind = params.kind;
        if (!isAgentKind(kind)) {
          send(socket, { id, error: { code: "invalid_params", message: "kind" } });
          return;
        }
        const name = typeof params.name === "string" ? params.name : kind;
        const args = Array.isArray(params.args)
          ? params.args.filter((arg): arg is string => typeof arg === "string")
          : [];
        // 実 Herdr（0.9.5）は、改行やタブなどの制御文字を含む引数を断る。
        if (args.some((arg) => /\p{Cc}/u.test(arg))) {
          send(socket, { id, error: { code: "invalid_agent_argument", message: kind } });
          return;
        }
        // 起動失敗の分岐を画面で確かめるための架空モデル（docs/e2e.md）。
        // Pi は provider/id、Codex は id だけを渡す。どちらでも同じモデルとして扱う。
        if (args.some((arg) => arg.endsWith(START_FAILS_MODEL_ID))) {
          send(socket, { id, error: { code: "agent_spawn_failed", message: kind } });
          return;
        }
        // 初回の確認画面で止まるエージェントを模す。最初の agent.prompt だけを
        // agent_blocked で断る（docs/e2e.md の引継ぎ）。
        if (args.some((arg) => arg.endsWith(HANDOFF_FAILS_MODEL_ID))) {
          ctx.handoffBlocked.add(paneId);
        }
        outputs.set(paneId, `$ ${kind}${args.length === 0 ? "" : ` ${args.join(" ")}`}\n`);
        const modelIndex = args.indexOf("--model");
        const model =
          modelIndex < 0 ? DEFAULT_PI_MODEL.id : (args[modelIndex + 1] ?? DEFAULT_PI_MODEL.id);
        if (kind === "pi") {
          const thinkingIndex = args.indexOf("--thinking");
          const effort = thinkingIndex < 0 ? DEFAULT_PI_EFFORT : args[thinkingIndex + 1];
          const directory = join(root, "agent", "sessions", paneId.replaceAll(":", "_"));
          const path = join(directory, "session.jsonl");
          const selected =
            STARTUP_MODELS.find((item) => `${item.provider}/${item.id}` === model) ??
            DEFAULT_PI_MODEL;
          pendingPiSessions.set(paneId, {
            path,
            cwd: pane.cwd ?? null,
            provider: selected.provider,
            modelId: selected.id,
            effort,
          });
          pane.agent_session = { agent: "pi", source: "herdr:pi", kind: "path", value: path };
        }
        if (kind === "codex") {
          const config = args.find((arg) => arg.startsWith("model_reasoning_effort="));
          const effort = config
            ? (JSON.parse(config.slice("model_reasoning_effort=".length)) as string)
            : "high";
          // 実 Codex は起動時に会話 ID を報告せず、最初のターンで thread を作る。
          // 起動時は指定だけを預かり、`pane.send_input` が来てから書く。
          pendingCodexThreads.set(paneId, { model, effort });
          // 実 Codex はこの指定で承認をレビュアーに回し、通ったコマンドが履歴に残る。
          if (args.includes("--approve-for-me")) ctx.autoReviewPanes.add(paneId);
        }
        if (kind === "opencode" && args[0] === "--session" && args[1]) {
          pane.agent_session = {
            agent: "opencode",
            source: "herdr:opencode",
            kind: "id",
            value: args[1],
          };
        }
        // 起動待ちのスピナーを画面で確かめられるよう、少しだけ待つ。実 Herdr では
        // エージェントの TUI が準備できるまで待つ時間に相当する。
        await new Promise((resolve) => setTimeout(resolve, 400));
        snapshot.agents = [
          ...(snapshot.agents ?? []).filter((agent) => agent.pane_id !== paneId),
          {
            pane_id: paneId,
            workspace_id: pane.workspace_id,
            cwd: pane.cwd ?? null,
            agent: kind,
            name,
            terminal_title_stripped: name,
          },
        ];
        pane.agent_status = "idle";
        const tab = snapshot.tabs?.find((item) => item.tab_id === pane.tab_id);
        if (tab) tab.agent_status = "idle";
        const workspace = snapshot.workspaces?.find(
          (item) => item.workspace_id === pane.workspace_id,
        );
        if (workspace) workspace.agent_status = "idle";
        send(socket, {
          id,
          result: {
            type: "agent_started",
            agent: { pane_id: paneId, agent: kind, name },
            argv: [kind, ...args],
          },
        });
        broadcast("pane.updated", { pane_id: paneId });
        return;
      }
      case "workspace.close": {
        const workspaceId = typeof params.workspace_id === "string" ? params.workspace_id : "";
        if (!removeWorkspace(workspaceId)) {
          send(socket, { id, error: { code: "workspace_not_found", message: workspaceId } });
          return;
        }
        // ファイルは消さず、スペースだけを閉じる。実 Herdr と同じくグループは閉じない。
        send(socket, {
          id,
          result: { type: "workspace_closed", workspace_id: workspaceId },
        });
        broadcast("workspace.closed", { workspace_id: workspaceId });
        return;
      }
      case "workspace.move_block": {
        const ids = params.workspace_ids;
        const before = params.before_workspace_id;
        if (
          !Array.isArray(ids) ||
          !ids.every((id) => typeof id === "string") ||
          (before !== undefined && before !== null && typeof before !== "string")
        ) {
          send(socket, { id, error: { code: "invalid_params", message: "workspace_ids" } });
          return;
        }
        const ordered = moveWorkspaceBlock(
          ids as string[],
          typeof before === "string" ? before : null,
        );
        if (ordered === null) {
          send(socket, { id, error: { code: "invalid_params", message: "workspace block" } });
          return;
        }
        send(socket, { id, result: { type: "workspace_list", workspaces: ordered } });
        broadcast("workspace.reordered", {
          workspace_ids: ids,
          before_workspace_id: typeof before === "string" ? before : null,
          workspaces: ordered,
        });
        return;
      }
      case "worktree.create": {
        const workspaceId = typeof params.workspace_id === "string" ? params.workspace_id : "";
        const workspace = (snapshot.workspaces ?? []).find(
          (item) => item.workspace_id === workspaceId,
        );
        if (workspace === undefined) {
          send(socket, { id, error: { code: "workspace_not_found", message: workspaceId } });
          return;
        }
        if (workspace.worktree?.is_linked_worktree === true) {
          send(socket, { id, error: { code: "linked_worktree_source", message: workspaceId } });
          return;
        }
        const created = await createWorktree(workspaceId);
        if (created === null) {
          send(socket, { id, error: { code: "not_git_worktree", message: workspaceId } });
          return;
        }
        // 端点の指定（branch / path / base）は受けない。hwc は focus だけを送る。
        send(socket, {
          id,
          result: {
            type: "worktree_created",
            workspace: created.workspace,
            tab: created.tab,
            root_pane: created.rootPane,
            worktree: created.workspace.worktree,
          },
        });
        broadcast("workspace.created", { workspace_id: created.workspace.workspace_id });
        broadcast("pane.created", { pane_id: created.rootPane.pane_id });
        return;
      }
      case "workspace.create": {
        const cwd = typeof params.cwd === "string" ? params.cwd : "";
        const label = typeof params.label === "string" ? params.label : basename(cwd);
        if (!isAbsolute(cwd)) {
          send(socket, { id, error: { code: "invalid_params", message: "cwd must be absolute" } });
          return;
        }
        const created = createWorkspace(cwd, label);
        send(socket, {
          id,
          result: {
            type: "workspace_created",
            workspace: created.workspace,
            tab: created.tab,
            root_pane: created.rootPane,
          },
        });
        broadcast("workspace.created", { workspace_id: created.workspace.workspace_id });
        broadcast("pane.created", { pane_id: created.rootPane.pane_id });
        return;
      }
      case "worktree.remove": {
        const workspaceId = typeof params.workspace_id === "string" ? params.workspace_id : "";
        const workspace = (snapshot.workspaces ?? []).find(
          (item) => item.workspace_id === workspaceId,
        );
        if (workspace === undefined) {
          send(socket, { id, error: { code: "workspace_not_found", message: workspaceId } });
          return;
        }
        if (workspace.worktree?.is_linked_worktree !== true) {
          send(socket, { id, error: { code: "not_linked_worktree", message: workspaceId } });
          return;
        }
        removeWorktree(workspaceId);
        send(socket, {
          id,
          result: {
            type: "worktree_removed",
            workspace_id: workspaceId,
            forced: params.force === true,
          },
        });
        broadcast("workspace.closed", { workspace_id: workspaceId });
        return;
      }
      case "pane.close": {
        const paneId = typeof params.pane_id === "string" ? params.pane_id : "";
        if (!closePane(paneId)) {
          send(socket, { id, error: { code: "pane_not_found", message: paneId } });
          return;
        }
        send(socket, { id, result: { type: "ok" } });
        broadcast("pane.closed", { pane_id: paneId });
        return;
      }
      default:
        send(socket, {
          id,
          error: { code: "invalid_params", message: `unknown method: ${String(message.method)}` },
        });
    }
  };

  return handle;
}

import { useState } from "preact/hooks";
import type { ChatAttachment } from "../../../server/chat/contract";
import type { PaneState } from "../../../server/herdr/state";
import { attachmentStore } from "../../attachment-store";
import { SEND_FAILED_NOTICE, SHELL_BUSY_NOTICE, STOP_FAILED_NOTICE } from "../../attachments";
import { latestUserAt, newSessionReset, type AgentInfo, type NewSessionReset } from "../../chat";
import {
  commandAvailable,
  commandBlockReasonFor,
  commandLabel,
  COMMAND_BLOCK_NOTES,
  COMPACTED_NOTICE,
  isCompactCommand,
  startsNewSession,
  supportsCommand,
  type CommandId,
} from "../../commands";
import { editFailureNotice } from "../../edit";
import { modelSwitchBlockReason } from "../../model-switch";
import type { ComposerActions, ComposerView } from "../../pane/pane-composer";
import { composerSend, type ComposerSend } from "../../pane/composer-send";
import { editMessage } from "../../requests/chat";
import type { DetailChat } from "./use-detail-chat";
import type { DetailComposer } from "./use-detail-composer";

// 送信・停止・メニューの通信。会話・入力欄・出力の 3 つのセクションにまたがるので、
// セクションへ配る直前にここで 1 本にまとめる。
type DetailActionsOptions = {
  pane: PaneState;
  chat: DetailChat;
  composer: DetailComposer;
  shell: boolean;
  sending: boolean;
  inputDisabled: boolean;
  launchBlocked: boolean;
  launching: boolean;
  compact: boolean;
  running: boolean;
  // 送信が通ったとき、出力を最新へ戻す。
  pinLatest: () => void;
  info: AgentInfo | null;
  infoLoading: boolean;
  onSubmit: (text: string, attachments: string[]) => Promise<boolean>;
  onStop: () => Promise<boolean>;
  onStartAgent: () => void;
  onHandoff: () => void;
  onRetryLaunch: () => void;
  onUseShell: () => void;
  onOpenImage: (url: string, name: string) => void;
  // /new の待ちの開始と取り下げ。
  setSessionReset: (reset: NewSessionReset | null) => void;
};

export type DetailActions = {
  submit: () => void;
  // 圧縮の進捗行から送る。ローカルの開始記録もここで畳む。
  cancelCompaction: () => void;
  startAgent: () => void;
  switchOpen: boolean;
  closeSwitch: () => void;
  newSessionAvailable: boolean;
  confirmNewSession: () => void;
  cancelNewSession: () => void;
  composerView: ComposerView;
  composerActions: ComposerActions;
};

export function useDetailActions(options: DetailActionsOptions): DetailActions {
  const { pane, chat, composer: section, shell, inputDisabled, compact, running } = options;
  const {
    composer,
    height,
    attachments,
    templates,
    editTarget,
    compactDone,
    candidates,
    suggestions,
    suggested,
    canSubmit,
    stop,
    busy,
    sendingAny,
    stopping,
    setStopping,
    placeholder,
    templateBlock,
    launchNote,
    compactionRun,
    markCompaction,
    clearCompaction,
    resetCompaction,
    removeAttachment,
    meter,
    cache,
  } = section;
  const {
    serverSnapshot,
    snapshot,
    replying,
    refreshChat,
    addEcho: echoPending,
    resetEcho: resetPending,
  } = chat;
  const { sending, launchBlocked, launching, pinLatest, setSessionReset } = options;
  const [switchOpen, setSwitchOpen] = useState(false);

  const submitInput = async (text: string, names: string[]): Promise<boolean> => {
    const newSession = startsNewSession(pane, serverSnapshot, text, names);
    if (newSession) setSessionReset(newSessionReset(serverSnapshot, Date.now()));
    const sent = await options.onSubmit(text, names);
    if (newSession) {
      if (sent) {
        resetPending();
        resetCompaction();
      } else setSessionReset(null);
      refreshChat();
    }
    return sent;
  };

  // 入力欄・チップ・メニューからの送信は、この 1 本を通す。前の失敗を消して入力を
  // 閉じ、送り、送れたら最新へ戻してから、起点ごとの後片付けを呼ぶ。違うのは
  // 「何を送るか」と「送ったあとの状態」だけ。
  const deliver = async (send: ComposerSend, sent: (at: number) => void) => {
    composer.beginSend();
    if (!(await submitInput(send.text, send.names))) {
      composer.setNotice(SEND_FAILED_NOTICE);
      return;
    }
    // 猶予は送信が通った時点から測る。POST が遅いときに、届く前の echo を畳まない。
    const at = Date.now();
    // 送れたときだけ最新へ戻す。失敗したら読み返していた位置を保つ。
    pinLatest();
    sent(at);
  };

  const sendEdit = async () => {
    if (composer.edit === null || composer.edit.sending || inputDisabled || launchBlocked) return;
    if (composer.edit.text.trim() === "") return;
    if (pane.agentStatus === "working") {
      composer.setNotice("実行中は編集できません");
      return;
    }
    const pendingEdit = { ...composer.edit, sending: true };
    composer.beginSend();
    composer.setEdit(pendingEdit);
    const result = await editMessage(
      pane.id,
      pendingEdit.messageId,
      pendingEdit.requestId,
      pendingEdit.text,
    );
    if (result.ok) {
      composer.setEdit(null);
      pinLatest();
      refreshChat();
      return;
    }
    composer.setEditSending(false);
    composer.setNotice(editFailureNotice(result.error, result.rewound));
    if (result.rewound) refreshChat();
  };

  const sendText = async () => {
    if (composer.edit !== null) {
      void sendEdit();
      return;
    }
    if (!canSubmit) return;
    const send = composerSend({ kind: "draft", draft: composer.draft, attachments });
    // 控えのチップは手元の File のサイズで描く。次のスナップショットで実バイト数に置き換わる。
    const echoed: ChatAttachment[] = attachments.flatMap((item) =>
      item.name === null ? [] : [{ name: item.name, size: item.size }],
    );
    // 添付があると BFF が注記を後ろに付けるので、pi では /compact でもコマンドにならない。
    const compactCommand = attachments.length === 0 && isCompactCommand(send.text);
    const newCommand = startsNewSession(pane, serverSnapshot, send.text, send.names);
    if (compactCommand && compactDone) {
      composer.setNotice(COMPACTED_NOTICE);
      return;
    }
    const baselineAt = snapshot?.compaction?.at ?? null;
    const from = latestUserAt(snapshot?.messages ?? []);
    const waiting = replying;
    const after = snapshot?.messages.length ?? 0;
    // 送れたときだけ空にする。失敗したら本文も添付も残す。
    await deliver(send, (at) => {
      composer.clearDraft();
      attachmentStore.clear(pane.id);
      // シェルペインには会話が無い。控えを積むと、同じペインで後から起動した
      // エージェントの会話に、シェルで打ったコマンドが並ぶ。送信は端末にだけ届ける。
      if (!shell) {
        // /compact は user メッセージを残さない。送信カードを積むと最大 60 秒残るので、
        // 代わりに圧縮中の行を出す。
        if (compactCommand) {
          markCompaction(baselineAt, send.text);
        } else if (!newCommand) {
          echoPending({ text: send.text, at, from, waiting, after, attachments: echoed });
        }
      }
    });
  };

  const stopWorking = async () => {
    if (stopping || !stop) return;
    setStopping(true);
    composer.setNotice(null);
    if (!(await options.onStop())) composer.setNotice(STOP_FAILED_NOTICE);
    setStopping(false);
  };

  // 手動 compaction は Herdr の working にならないため、失敗しても agent_status から
  // 判別できない。10 分の上限だけに頼らず、進捗行から Esc を送ってローカルの開始記録を
  // 畳めるようにする。
  const cancelCompaction = async () => {
    if (stopping) return;
    setStopping(true);
    composer.setNotice(null);
    if (await options.onStop()) {
      clearCompaction();
    } else composer.setNotice(STOP_FAILED_NOTICE);
    setStopping(false);
  };

  // /new は user 発話を残さないので、送信中バブルを積むと最大 60 秒残る。
  // compact は draft を指示として後ろに付ける。送れたときだけ両方空にする。
  const sendCommand = async (id: CommandId) => {
    if (composer.edit !== null) return;
    if (inputDisabled || launchBlocked || sending || replying || compactionRun !== null) return;
    if (id === "compact" && compactDone) {
      composer.setNotice(COMPACTED_NOTICE);
      return;
    }
    const send = composerSend({ kind: "chip", id, draft: composer.draft });
    const baselineAt = snapshot?.compaction?.at ?? null;
    await deliver(send, () => {
      composer.setChip(null);
      composer.setDraft("");
      if (id === "compact") markCompaction(baselineAt, send.text);
    });
  };

  // メニューからはコマンド文字列だけを送る。書きかけの draft・添付は次の
  // メッセージのために残す（チップのように draft を指示には使わない）。
  const menuCommandAvailable = (id: CommandId): boolean =>
    composer.edit === null &&
    !inputDisabled &&
    !launchBlocked &&
    !sending &&
    compactionRun === null &&
    commandAvailable(id, pane, snapshot);

  const runMenuCommand = async (id: CommandId) => {
    if (composer.edit !== null || !menuCommandAvailable(id)) return;
    const send = composerSend({ kind: "menu", id });
    const baselineAt = snapshot?.compaction?.at ?? null;
    await deliver(send, () => {
      composer.setChip(null);
      if (id === "compact") markCompaction(baselineAt, send.text);
    });
  };

  const menuCommandHint = (id: CommandId): string => {
    if (sending) return "送信中は使えません";
    if (compactionRun !== null) return "圧縮中は使えません";
    if (pane.agentStatus === "working") return "実行中は使えません";
    const reason = commandBlockReasonFor(id, snapshot);
    if (reason !== null) return COMMAND_BLOCK_NOTES[reason];
    return id === "new" ? "このペインで会話を始め直す" : "履歴を要約して縮める";
  };

  // モデルと effort の切り替えは、メニューの項目から開くダイアログで行う。コマンド文字列を
  // 入力欄から送る /new・/compact とは違い、選んだ内容を BFF へ渡す。
  const modelSwitchReason =
    pane.agent === "claude" &&
    (composer.edit !== null ||
      inputDisabled ||
      launchBlocked ||
      sending ||
      replying ||
      compactionRun !== null)
      ? "操作中は使えません"
      : modelSwitchBlockReason(pane);
  const modelSwitch =
    pane.agent === "claude"
      ? {
          label: "モデルとエフォートを変更",
          available: modelSwitchReason === null,
          hint: modelSwitchReason ?? "会話を保ったまま、次の応答から切り替える",
          run: () => {
            if (modelSwitchReason === null) setSwitchOpen(true);
          },
        }
      : null;

  // 会話ビューの要件は引継ぎ元だけに課す。Codex と Antigravity の新しいペインは、最初の送信まで
  // 会話 ID が無い。無効化は案内で、送る直前の照合は BFF が行う。
  const handoffWorking = pane.agentStatus === "working";
  const handoff =
    pane.agent !== null && pane.chat
      ? {
          label: "別のエージェントで続ける",
          available: !handoffWorking,
          hint: handoffWorking
            ? "実行中は使えません"
            : "新しいペインに、会話の抜粋と作業ツリーの状態を渡す",
          run: () => {
            if (!handoffWorking) options.onHandoff();
          },
        }
      : null;

  const newSessionCommand = supportsCommand("new", pane)
    ? {
        label: commandLabel("new"),
        available: menuCommandAvailable("new"),
        hint: menuCommandHint("new"),
        run: () => {
          if (menuCommandAvailable("new")) composer.setConfirmNew(true);
        },
      }
    : null;
  const compactCommand = supportsCommand("compact", pane)
    ? {
        label: commandLabel("compact"),
        available: menuCommandAvailable("compact"),
        hint: menuCommandHint("compact"),
        run: () => void runMenuCommand("compact"),
      }
    : null;
  const composerCommands =
    newSessionCommand === null && compactCommand === null && modelSwitch === null
      ? null
      : { newSession: newSessionCommand, compact: compactCommand, modelSwitch };

  const submit = () => {
    if (!canSubmit) return;
    if (composer.edit !== null) {
      void sendEdit();
      return;
    }
    // 添付中は候補にもチップにも流さない。
    if (attachments.length === 0) {
      if (composer.activeChip !== null) {
        void sendCommand(composer.activeChip);
        return;
      }
      const first = candidates[0];
      if (first !== undefined) {
        composer.pick(first);
        return;
      }
    }
    void sendText();
  };

  // 前景でコマンドが動いていると Herdr は起動を受け付けない。先に止めてもらう。
  const startAgent = () => {
    if (running) {
      composer.setNotice(SHELL_BUSY_NOTICE);
      return;
    }
    options.onStartAgent();
  };

  const composerView: ComposerView = {
    compact,
    expanded: height.expanded,
    shell,
    inputDisabled,
    launchBlocked,
    launchNote,
    launching,
    editTarget,
    candidates,
    commands: composerCommands,
    handoff,
    mentions: { query: composer.mention?.query ?? null, suggestions, suggested },
    attachments,
    templateCount: templates === null ? null : templates.length,
    templateBlock,
    info: options.info,
    infoLoading: options.infoLoading,
    meter,
    cache,
    context: snapshot?.context ?? null,
    usage: snapshot?.usage,
    canSubmit,
    stop,
    busy,
    sendingAny,
    stopping,
    placeholder,
  };
  const composerActions: ComposerActions = {
    submit,
    stopWorking,
    startAgent,
    toggleExpanded: height.toggle,
    retryLaunch: options.onRetryLaunch,
    useShell: options.onUseShell,
    openImage: options.onOpenImage,
    removeAttachment,
  };

  return {
    submit,
    cancelCompaction: () => void cancelCompaction(),
    startAgent,
    switchOpen,
    closeSwitch: () => setSwitchOpen(false),
    newSessionAvailable: menuCommandAvailable("new"),
    confirmNewSession: () => {
      composer.setConfirmNew(false);
      void runMenuCommand("new");
    },
    cancelNewSession: () => composer.setConfirmNew(false),
    composerView,
    composerActions,
  };
}

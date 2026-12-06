import type { ChatAttachment } from "../../../server/chat/contract";
import type { PaneState } from "../../../server/herdr/state";
import { attachmentStore } from "../../attachment-store";
import { SEND_FAILED_NOTICE, STOP_FAILED_NOTICE } from "../../attachments";
import { latestUserAt, newSessionReset, type NewSessionReset } from "../../chat";
import {
  COMPACTED_NOTICE,
  isCompactCommand,
  startsNewSession,
  type CommandId,
} from "../../commands";
import { editFailureNotice } from "../../edit";
import { composerSend, type ComposerSend } from "../../pane/composer-send";
import { editMessage } from "../../requests/chat";
import type { DetailChat } from "./use-detail-chat";
import type { DetailComposer } from "./use-detail-composer";

// 送信・編集・停止・圧縮。会話と入力欄に閉じた操作なので、メニューや引継ぎとは分ける。
type DetailSendOptions = {
  pane: PaneState;
  chat: DetailChat;
  composer: DetailComposer;
  shell: boolean;
  inputDisabled: boolean;
  launchBlocked: boolean;
  sending: boolean;
  // 送信が通ったとき、出力を最新へ戻す。
  pinLatest: () => void;
  onSubmit: (text: string, attachments: string[]) => Promise<boolean>;
  onStop: () => Promise<boolean>;
  // /new の待ちの開始と取り下げ。
  setSessionReset: (reset: NewSessionReset | null) => void;
};

export type DetailSend = {
  // 圧縮の進捗行から送る。ローカルの開始記録もここで畳む。
  cancelCompaction: () => void;
  submit: () => void;
  stopWorking: () => void;
  sendMenuCommand: (id: CommandId) => void;
};

export function useDetailSend(options: DetailSendOptions): DetailSend {
  const { pane, chat, composer: section, shell, inputDisabled, launchBlocked, sending } = options;
  const { pinLatest, setSessionReset } = options;
  const {
    composer,
    attachments,
    compactDone,
    candidates,
    canSubmit,
    stop,
    stopping,
    setStopping,
    markCompaction,
    clearCompaction,
    resetCompaction,
    compactionRun,
  } = section;
  const {
    serverSnapshot,
    snapshot,
    replying,
    refreshChat,
    addEcho: echoPending,
    resetEcho: resetPending,
  } = chat;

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

  // 送信の合流（deliver）は 1 本に保つ。コマンドは user 発話を残さない /new を含むので、
  // 送信中バブルは積まない（最大 60 秒残る）。入口ごとに違うのはガードと後片付けだけ。
  const sendCommand = async (id: CommandId, send: ComposerSend, onSent?: () => void) => {
    const baselineAt = snapshot?.compaction?.at ?? null;
    await deliver(send, () => {
      composer.setChip(null);
      onSent?.();
      if (id === "compact") markCompaction(baselineAt, send.text);
    });
  };

  // チップは書きかけの draft を compact の指示として後ろに付けるので、送れたら draft も
  // 空にする。それ以外のガードは入力欄からの送信と同じだけ掛ける。
  const sendChipCommand = async (id: CommandId) => {
    if (composer.edit !== null) return;
    if (inputDisabled || launchBlocked || sending || replying || compactionRun !== null) return;
    if (id === "compact" && compactDone) {
      composer.setNotice(COMPACTED_NOTICE);
      return;
    }
    await sendCommand(id, composerSend({ kind: "chip", id, draft: composer.draft }), () =>
      composer.setDraft(""),
    );
  };

  // メニューはコマンド文字列だけを送る。書きかけの draft・添付は次のメッセージのために
  // 残す。押せるかの判断は、メニューを組み立てる側が持つ。
  const sendMenuCommand = async (id: CommandId) => {
    if (composer.edit !== null) return;
    await sendCommand(id, composerSend({ kind: "menu", id }));
  };

  const submit = () => {
    if (!canSubmit) return;
    if (composer.edit !== null) {
      void sendEdit();
      return;
    }
    // 添付中は候補にもチップにも流さない。
    if (attachments.length === 0) {
      if (composer.activeChip !== null) {
        void sendChipCommand(composer.activeChip);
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

  return {
    cancelCompaction: () => void cancelCompaction(),
    submit,
    stopWorking: () => void stopWorking(),
    sendMenuCommand: (id) => void sendMenuCommand(id),
  };
}

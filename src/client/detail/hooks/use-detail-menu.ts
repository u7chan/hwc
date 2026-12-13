import { useState } from "preact/hooks";
import type { PaneState } from "../../../server/herdr/state";
import { SHELL_BUSY_NOTICE } from "../../attachments";
import type { ComposerCommand, ComposerCommands } from "../../ComposerAdd";
import {
  commandAvailable,
  commandBlockReasonFor,
  commandLabel,
  COMMAND_BLOCK_NOTES,
  supportsCommand,
  type CommandId,
} from "../../commands";
import { effortSwitchBlockReason } from "../../effort-switch";
import { modelSwitchBlockReason } from "../../model-switch";
import { supportsEffortSwitch } from "../../../shared/effort-switch";
import type { DetailChat } from "./use-detail-chat";
import type { DetailComposer } from "./use-detail-composer";

// 見出しのメニュー・モデル切替・引継ぎ・ダイアログの開閉。ペインそのものの操作なので、
// 会話と入力欄の送信とは分ける。
type DetailMenuOptions = {
  pane: PaneState;
  chat: DetailChat;
  composer: DetailComposer;
  sending: boolean;
  inputDisabled: boolean;
  launchBlocked: boolean;
  running: boolean;
  onStartAgent: () => void;
  onHandoff: () => void;
  // コマンドの送信は送信・編集・停止の hook が持つ。
  sendMenuCommand: (id: CommandId) => void;
};

export type DetailMenu = {
  switchOpen: boolean;
  closeSwitch: () => void;
  newSessionAvailable: boolean;
  confirmNewSession: () => void;
  cancelNewSession: () => void;
  composerCommands: ComposerCommands | null;
  handoff: ComposerCommand | null;
  startAgent: () => void;
};

export function useDetailMenu(options: DetailMenuOptions): DetailMenu {
  const { pane, chat, composer: section, sending, inputDisabled, launchBlocked, running } = options;
  const { composer, compactionRun } = section;
  const { snapshot, replying } = chat;
  const [switchOpen, setSwitchOpen] = useState(false);

  const menuCommandAvailable = (id: CommandId): boolean =>
    composer.edit === null &&
    !inputDisabled &&
    !launchBlocked &&
    !sending &&
    compactionRun === null &&
    commandAvailable(id, pane, snapshot);

  const menuCommandHint = (id: CommandId): string => {
    if (sending) return "送信中は使えません";
    if (compactionRun !== null) return "圧縮中は使えません";
    if (pane.agentStatus === "working") return "実行中は使えません";
    const reason = commandBlockReasonFor(id, snapshot);
    if (reason !== null) return COMMAND_BLOCK_NOTES[reason];
    return id === "new" ? "このペインで会話を始め直す" : "履歴を要約して縮める";
  };

  const runMenuCommand = (id: CommandId) => {
    if (!menuCommandAvailable(id)) return;
    options.sendMenuCommand(id);
  };

  // モデルと effort の切り替えは、メニューの項目から開くダイアログで行う。コマンド文字列を
  // 入力欄から送る /new・/compact とは違い、選んだ内容を BFF へ渡す。pi と OpenCode は、
  // モデルは変えずに effort だけを切り替える。
  const effortOnly = supportsEffortSwitch(pane.agent);
  const switchable = (pane.agent === "claude" && snapshot?.endpointSession !== true) || effortOnly;
  const modelSwitchReason =
    switchable &&
    (composer.edit !== null ||
      inputDisabled ||
      launchBlocked ||
      sending ||
      replying ||
      compactionRun !== null)
      ? "操作中は使えません"
      : effortOnly
        ? effortSwitchBlockReason(pane)
        : modelSwitchBlockReason(pane);
  const modelSwitch = switchable
    ? {
        label: effortOnly ? "エフォートを変更" : "モデルとエフォートを変更",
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
        run: () => runMenuCommand("compact"),
      }
    : null;
  const composerCommands =
    newSessionCommand === null && compactCommand === null && modelSwitch === null
      ? null
      : { newSession: newSessionCommand, compact: compactCommand, modelSwitch };

  // 前景でコマンドが動いていると Herdr は起動を受け付けない。先に止めてもらう。
  const startAgent = () => {
    if (running) {
      composer.setNotice(SHELL_BUSY_NOTICE);
      return;
    }
    options.onStartAgent();
  };

  return {
    switchOpen,
    closeSwitch: () => setSwitchOpen(false),
    newSessionAvailable: menuCommandAvailable("new"),
    confirmNewSession: () => {
      composer.setConfirmNew(false);
      runMenuCommand("new");
    },
    cancelNewSession: () => composer.setConfirmNew(false),
    composerCommands,
    handoff,
    startAgent,
  };
}

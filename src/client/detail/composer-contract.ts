import type { AgentInfo } from "../chat";
import type { ComposerActions, ComposerView } from "../pane/pane-composer";
import type { DetailChat } from "./hooks/use-detail-chat";
import type { DetailComposer } from "./hooks/use-detail-composer";
import type { DetailMenu } from "./hooks/use-detail-menu";
import type { DetailSend } from "./hooks/use-detail-send";

type ComposerContractOptions = {
  compact: boolean;
  shell: boolean;
  launching: boolean;
  launchBlocked: boolean;
  // 起動を頼んだペインの指定。会話にモデルが載るまでの補いに使う。
  launchInfo: AgentInfo | null;
  chat: DetailChat;
  composer: DetailComposer;
  menu: DetailMenu;
  send: DetailSend;
  onRetryLaunch: () => void;
  onUseShell: () => void;
  onOpenImage: (url: string, name: string) => void;
};

export type ComposerContract = {
  view: ComposerView;
  actions: ComposerActions;
  // 入力欄と切替ダイアログで共有する、今のモデルと effort。
  info: AgentInfo | null;
};

// 会話にモデルが載る前の表示。起動の指定・既定モデル・起動の報告の順で補う。
export function composerInfo(
  chat: Pick<DetailChat, "snapshotInfo" | "defaultInfo" | "launchModelInfo" | "autoReview">,
  launchInfo: AgentInfo | null,
): AgentInfo | null {
  const info = chat.snapshotInfo ?? launchInfo ?? chat.defaultInfo ?? chat.launchModelInfo;
  // 承認の自動レビューは起動の指定なので、モデルが載った後も同じ値で重ねる。
  return info === null ? null : { ...info, autoReview: chat.autoReview };
}

// 入力欄とモデル切替へ配る値を 1 か所で組み立てる。セクションの props を増やさないよう、
// 組み立ては PaneDetail ではなくここに閉じる。
export function composerContract(options: ComposerContractOptions): ComposerContract {
  const { compact, shell, launching, launchBlocked, chat, composer, menu, send } = options;
  const info = composerInfo(chat, options.launchInfo);
  return {
    view: {
      compact,
      expanded: composer.height.expanded,
      shell,
      inputDisabled: chat.inputDisabled,
      launchBlocked,
      launchNote: composer.launchNote,
      launching,
      editTarget: composer.editTarget,
      candidates: composer.candidates,
      commands: menu.composerCommands,
      handoff: menu.handoff,
      mentions: {
        query: composer.composer.mention?.query ?? null,
        suggestions: composer.suggestions,
        suggested: composer.suggested,
      },
      attachments: composer.attachments,
      templateCount: composer.templates === null ? null : composer.templates.length,
      templateBlock: composer.templateBlock,
      info,
      infoLoading: info === null && chat.defaultInfoLoading,
      meter: composer.meter,
      cache: composer.cache,
      context: chat.snapshot?.context ?? null,
      usage: chat.snapshot?.usage,
      canSubmit: composer.canSubmit,
      stop: composer.stop,
      busy: composer.busy,
      sendingAny: composer.sendingAny,
      stopping: composer.stopping,
      placeholder: composer.placeholder,
    },
    actions: {
      submit: send.submit,
      stopWorking: send.stopWorking,
      startAgent: menu.startAgent,
      toggleExpanded: composer.height.toggle,
      retryLaunch: options.onRetryLaunch,
      useShell: options.onUseShell,
      openImage: options.onOpenImage,
      removeAttachment: composer.removeAttachment,
    },
    info,
  };
}

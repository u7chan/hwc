import type { ChatPending } from "../../server/chat/contract";
import type { PaneState } from "../../server/herdr/state";
import type { ConfirmationView } from "../confirmation";
import { StatusMark } from "../icons";
import { waitingAgentName } from "../input";
import { PaneComposer, type ComposerActions, type ComposerView } from "../pane/pane-composer";
import type { Composer } from "../pane/use-composer";
import type { PaneContext } from "../select-tabs";

// 入力欄のセクション。引継ぎの知らせ・送信の失敗・閲覧のみの案内も、入力欄と同じ列に出す。
export function ComposerSection(props: {
  composer: Composer;
  view: ComposerView;
  actions: ComposerActions;
  pane: PaneState;
  context: PaneContext;
  // 確認・端末へ倒している間か。入力欄を閉じる。
  readOnly: boolean;
  // 画面を占めている確認の種類。閲覧のみの案内を出すかを決める。
  confirmationView: ConfirmationView;
  inputDisabled: boolean;
  pendingView: ChatPending | null;
  terminalShown: boolean;
  handoffNotice: string | null;
  canRetryHandoff: boolean;
  onRetryHandoff: () => void;
  onDismissHandoffNotice: () => void;
}) {
  const { pane, composer } = props;
  return (
    <>
      {props.handoffNotice === null ? null : (
        <div class="hwc-send-notice hwc-send-notice-actions" role="alert">
          <span class="hwc-send-notice-mark">
            <StatusMark tone="attention" size={12} />
          </span>
          <span class="hwc-send-notice-text">{props.handoffNotice}</span>
          <span class="hwc-launch-actions">
            {props.canRetryHandoff ? (
              <button type="button" class="hwc-launch-action" onClick={props.onRetryHandoff}>
                もう一度送る
              </button>
            ) : null}
            <button type="button" class="hwc-launch-action" onClick={props.onDismissHandoffNotice}>
              閉じる
            </button>
          </span>
        </div>
      )}

      {composer.notice === null ? null : (
        <p class="hwc-send-notice" role="status">
          <span class="hwc-send-notice-mark">
            <StatusMark tone="attention" size={12} />
          </span>
          {composer.notice}
        </p>
      )}

      {props.readOnly ? (
        props.confirmationView === "terminal" ? (
          <p class="hwc-terminal-note" role="status">
            この画面は閲覧のみです。操作は Herdr のターミナルで行ってください。
          </p>
        ) : null
      ) : props.inputDisabled ? (
        // 質問・承認の待ちは TUI のダイアログが入力を受け取る。入力欄ごと閉じる。質問は
        // カードから答えられる。承認と、待ちが読めないときは端末で行う
        // （docs/adr/claude-integration.md / docs/adr/pi-integration.md）。引継ぎは元の
        // ペインへ入力しないので、入口だけは残す。
        <div class="hwc-terminal-note">
          <p class="hwc-terminal-note-text" role="status">
            {props.pendingView?.kind === "question" && !props.terminalShown
              ? `${waitingAgentName(pane.agent)} の質問です。カードから答えると、入力欄が戻ります。`
              : pane.agent === "pi"
                ? "pi の応答待ちです。回答は Herdr のターミナルで行ってください。"
                : pane.agent === "agy"
                  ? "Antigravity の質問です。回答は Herdr のターミナルで行ってください。"
                  : pane.agent === "opencode"
                    ? "OpenCode の応答待ちです。承認と、カードに出ない質問への回答は Herdr のターミナルで行ってください。"
                    : "Claude の応答待ちです。承認と、カードに出ない質問への回答は Herdr のターミナルで行ってください。"}
          </p>
          {props.view.handoff?.available ? (
            <button type="button" class="hwc-launch-action" onClick={props.view.handoff.run}>
              {props.view.handoff.label}
            </button>
          ) : null}
        </div>
      ) : (
        <PaneComposer
          composer={composer}
          target={{ pane, context: props.context }}
          view={props.view}
          actions={props.actions}
        />
      )}
    </>
  );
}

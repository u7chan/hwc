import { useEffect, useRef } from "preact/hooks";
import { AGENT_LABELS } from "../shared/agents";
import type { FolderTrustInteraction } from "../shared/confirmation";
import type { ConfirmationAttempt } from "./confirmation";
import { StatusMark } from "./icons";
import { Spinner } from "./Spinner";

const DISCLOSURE = {
  codex:
    "Codex は権限設定の範囲で、このフォルダのファイルを読み取り・編集・実行できます。" +
    "フォルダ内の設定や hooks は、モデルへの依頼がなくてもコードを自動実行する場合があります。" +
    "信頼できるファイルであることを確認してください。この判断は Codex に保存されます。",
  pi:
    "Pi は .pi の設定・スキル・拡張を読み込み、不足しているプロジェクトのパッケージを導入し、拡張を実行します。" +
    "フォルダ内の設定や拡張は、モデルへの依頼がなくてもコードを実行する場合があります。" +
    "信頼できるファイルであることを確認してください。この判断は Pi に保存されます。",
  agy:
    "Antigravity CLI は、このフォルダのファイルを読み取り・編集・実行するための権限を必要としています。" +
    "信頼できるファイルであることを確認してください。この判断は Antigravity CLI に保存されます。",
  claude:
    "Claude Code は、このフォルダのファイルを読み取り・編集・実行できます。" +
    "ワークツリーなどリポジトリの中で起動したときは、表示したリポジトリ全体（後から加わるものを含む）が対象になります。" +
    "信頼できるファイルであることを確認してください。" +
    "この判断は Claude Code に保存されます（ホームフォルダはこのセッションに限ります）。",
};

export function PaneConfirmation(props: {
  confirmation: FolderTrustInteraction;
  attempt: ConfirmationAttempt | null;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  const attempt = props.attempt ?? "idle";
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const sending = attempt === "sending";
  const waiting = attempt === "waiting" || props.confirmation.submitted;
  // "changed" は画面が変わってキーを送っていない。押し直せるよう、無効にしない。
  const blocked = sending || waiting || attempt === "failed";
  const retryable = attempt === "idle" || attempt === "changed";
  const agent = props.confirmation.agent;

  return (
    <section class="hwc-confirmation" aria-label={`${AGENT_LABELS[agent]} のフォルダ信頼確認`}>
      <p class="hwc-confirmation-eyebrow">
        <StatusMark tone="attention" size={14} />
        確認が必要です
      </p>
      <h2 class="hwc-confirmation-title" ref={heading} tabIndex={-1}>
        このフォルダを信頼して続行しますか？
      </h2>
      <p class="hwc-confirmation-path">{props.confirmation.directory}</p>
      <p class="hwc-confirmation-text">{DISCLOSURE[agent]}</p>
      <div class="hwc-confirmation-actions">
        <button type="button" class="hwc-dialog-button hwc-dialog-cancel" onClick={props.onDismiss}>
          ターミナルで操作
        </button>
        <button
          type="button"
          class="hwc-dialog-button hwc-dialog-primary"
          disabled={blocked}
          onClick={props.onConfirm}
        >
          {sending ? <Spinner /> : null}
          信頼して続行
        </button>
      </div>
      {attempt === "failed" ? (
        <p class="hwc-confirmation-text" role="status">
          回答結果を確認できません。再送せず、ターミナルで確認してください。
        </p>
      ) : attempt === "changed" ? (
        <p class="hwc-confirmation-text" role="status">
          確認画面が変わったため、回答は送っていません。もう一度お試しください。
        </p>
      ) : sending ? (
        <p class="hwc-confirmation-text" role="status">
          回答を送信しています…
        </p>
      ) : waiting ? (
        <p class="hwc-confirmation-text" role="status">
          確認画面が閉じるのを待っています…
        </p>
      ) : null}
      <p class="hwc-confirmation-note">
        {retryable && !props.confirmation.submitted
          ? "「ターミナルで操作」は回答を保留します。拒否・キャンセルのキーは送りません。"
          : "ターミナルへ切り替えても、送信を始めた回答は取り消しません。"}
      </p>
    </section>
  );
}

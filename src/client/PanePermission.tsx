import { useEffect, useRef } from "preact/hooks";
import { AGENT_LABELS } from "../shared/agents";
import type { PermissionDecision, PermissionInteraction } from "../shared/confirmation";
import type { ConfirmationAttempt } from "./confirmation";
import { StatusMark } from "./icons";
import { Spinner } from "./Spinner";

// ツール実行の承認（docs/adr/antigravity-integration.md / docs/adr/agent-input.md）。
// 送るキーは BFF が決める（承認は Enter、拒否は Esc）。ここは操作の意味だけを渡す。
export function PanePermission(props: {
  permission: PermissionInteraction;
  attempt: ConfirmationAttempt | null;
  onDecide: (decision: PermissionDecision) => void;
  onDismiss: () => void;
}) {
  const attempt = props.attempt ?? "idle";
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const busy = attempt !== "idle" || props.permission.submitted;

  return (
    <section class="hwc-confirmation hwc-permission" aria-label={`${AGENT_LABELS.agy} の承認待ち`}>
      <p class="hwc-confirmation-eyebrow">
        <StatusMark tone="attention" size={14} />
        承認が必要です
      </p>
      <h2 class="hwc-confirmation-title" ref={heading} tabIndex={-1}>
        このコマンドを実行しますか？
      </h2>
      <pre class="hwc-permission-command">{props.permission.command}</pre>
      <p class="hwc-confirmation-text">
        承認すると、このコマンドがすぐに実行されます。内容を確かめてから押してください。「この会話では常に許可」はここからは選べません。
      </p>
      <div class="hwc-confirmation-actions">
        <button type="button" class="hwc-dialog-button hwc-dialog-cancel" onClick={props.onDismiss}>
          ターミナルで操作
        </button>
        <button
          type="button"
          class="hwc-dialog-button hwc-dialog-confirm"
          disabled={busy}
          onClick={() => props.onDecide("reject")}
        >
          拒否
        </button>
        <button
          type="button"
          class="hwc-dialog-button hwc-dialog-primary"
          disabled={busy}
          onClick={() => props.onDecide("approve")}
        >
          {attempt === "sending" ? <Spinner /> : null}
          承認
        </button>
      </div>
      {attempt === "failed" ? (
        <p class="hwc-confirmation-text" role="status">
          回答結果を確認できません。再送せず、ターミナルで確認してください。
        </p>
      ) : attempt === "sending" || attempt === "waiting" ? (
        <p class="hwc-confirmation-text" role="status">
          {attempt === "sending" ? "回答を送信しています…" : "確認画面が閉じるのを待っています…"}
        </p>
      ) : null}
      <p class="hwc-confirmation-note">
        拒否は Esc を送ります。どちらも押せるのは 1 回だけで、送ったあとは取り消せません。
      </p>
    </section>
  );
}

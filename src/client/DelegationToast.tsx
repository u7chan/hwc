import { useEffect, useRef } from "preact/hooks";
import type { DelegationOutside } from "./delegation";
import { AgentGlyphIcon, CloseIcon } from "./icons";
import { agentGlyph, paneDisplayName, shortenPaneName, shortenSpaceName } from "./labels";

// 目で追える長さに留める。読み終わる前に消えるより、少し長く残す。
const TOAST_MS = 6000;

type DelegationToastProps = {
  notice: DelegationOutside;
  onOpen: () => void;
  onDismiss: () => void;
};

// 自動分割しなかった新しいエージェントを、画面の右上に 1 枚だけ出す。押すとそのペインを
// 開く。グループ名を添えて、いま見ている場所とは別の場所で起きたことが分かるようにする。
export function DelegationToast(props: DelegationToastProps) {
  // 通知が差し替わったときだけ数え直す。再描画のたびに onDismiss が変わっても、
  // 表示時間は延びない。
  const dismiss = useRef(props.onDismiss);
  dismiss.current = props.onDismiss;
  useEffect(() => {
    const timer = window.setTimeout(() => dismiss.current(), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [props.notice]);

  const name = paneDisplayName(props.notice.pane);
  const group = shortenSpaceName(props.notice.workspace);
  return (
    <div class="hwc-toast">
      <button
        type="button"
        class="hwc-toast-open"
        aria-label={`${group} で ${name} が起動しました。開く`}
        onClick={props.onOpen}
      >
        <span class="hwc-toast-mark" data-agent={agentGlyph(props.notice.pane.agent)}>
          <AgentGlyphIcon agent={props.notice.pane.agent} size={16} />
        </span>
        <span class="hwc-toast-text" role="status">
          <span class="hwc-toast-title">{shortenPaneName(name, props.notice.workspace)}</span>
          <span class="hwc-toast-detail">{group} で起動</span>
        </span>
      </button>
      <button
        type="button"
        class="hwc-toast-close"
        aria-label="知らせを閉じる"
        onClick={props.onDismiss}
      >
        <CloseIcon size={14} />
      </button>
    </div>
  );
}

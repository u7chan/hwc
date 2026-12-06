import type { AgentStatus } from "../server/herdr/state";
import { StatusMark } from "./icons";
import { AttentionMark, WorkingMark } from "./Spinner";
import { statusLabel, statusTone } from "./labels";

// 動きを減らす設定では止める。要対応だけは静止した記号で示す。
const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ターンは終わっていて入力も受け付けるが、CLI の中で背景タスクが走っている（docs/agent-support.md）。
// Herdr の状態は変えないまま、一覧と見出しの見た目だけを実行中に寄せる。
export const BACKGROUND_LABEL = "背景で実行中";

function backgroundRunning(status: AgentStatus, background: number): boolean {
  return status === "done" && background > 0;
}

type StatusProps = {
  status: AgentStatus;
  // 実行中の背景タスク数。0 なら何も出さない。
  background?: number;
};

export function StatusIcon({ status, background = 0 }: StatusProps) {
  const running = backgroundRunning(status, background);
  const tone = running ? "active" : statusTone(status);
  const animated = !reducedMotion();
  return (
    <span
      class={`hwc-status hwc-status--${tone}`}
      role="img"
      aria-label={running ? BACKGROUND_LABEL : statusLabel(status)}
    >
      {animated && tone === "active" ? (
        <WorkingMark size={18} />
      ) : animated && tone === "attention" ? (
        <AttentionMark size={18} />
      ) : (
        <StatusMark tone={tone} size={18} />
      )}
    </span>
  );
}

export function StatusLabel({ status, background = 0 }: StatusProps) {
  const running = backgroundRunning(status, background);
  return (
    <span class="hwc-status-label">
      <StatusIcon status={status} background={background} key={status} />
      <span class="hwc-status-text">{running ? BACKGROUND_LABEL : statusLabel(status)}</span>
    </span>
  );
}

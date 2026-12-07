import {
  executionStatusLabel,
  executionStatusTone,
  executionSummary,
  type ExecutionGroup,
} from "../executions";
import { ChevronRightIcon } from "../icons";
import { formatClock } from "../time";

// エージェントが実行したコマンドの塊。既定は畳み、件数と失敗・拒否だけを 1 行で出す。
// 承認の判断は CLI の履歴に残らないので、ここには出さない（docs/adr/codex-integration.md）。
export function ExecutionLog(props: { group: ExecutionGroup; autoReview: boolean }) {
  return (
    <details class="hwc-exec">
      <summary class="hwc-exec-head">
        <span class="hwc-exec-count">{executionSummary(props.group.executions)}</span>
        {props.autoReview ? <span class="hwc-exec-auto">[Auto]</span> : null}
        <span class="hwc-exec-icon">
          <ChevronRightIcon size={16} />
        </span>
      </summary>
      <ol class="hwc-exec-list">
        {props.group.executions.map((execution) => (
          <li class="hwc-exec-item" key={execution.id} data-tone={executionStatusTone(execution)}>
            <span class="hwc-exec-status">{executionStatusLabel(execution)}</span>
            <span class="hwc-exec-time">{formatClock(execution.at)}</span>
            <code class="hwc-exec-command">{execution.command}</code>
            {execution.cwd === null ? null : <span class="hwc-exec-cwd">{execution.cwd}</span>}
          </li>
        ))}
      </ol>
    </details>
  );
}

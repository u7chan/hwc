import { AgentGlyphIcon } from "./icons";
import { Sheet } from "./Sheet";
import {
  usageName,
  windowFill,
  windowLabel,
  windowLevel,
  windowNote,
  windowTip,
  type ProviderUsage,
  type UsageAgent,
  type UsageWindow,
} from "./usage";

const FIVE_HOUR = "5 時間";
const WEEK = "週";

function windowsOf(usage: ProviderUsage): [UsageWindow | null, UsageWindow | null] {
  return usage.failed ? [null, null] : [usage.fiveHour, usage.week];
}

function UsageMark(props: { agent: UsageAgent; size: number; failed: boolean }) {
  return (
    <span
      class="hwc-usage-mark"
      data-agent={props.agent}
      data-failed={props.failed ? "true" : undefined}
    >
      <AgentGlyphIcon agent={props.agent} size={props.size} />
    </span>
  );
}

function UsageBar(props: { value: UsageWindow | null; tip?: string }) {
  const { value } = props;
  return (
    <span
      class="hwc-usage-bar"
      data-level={value === null ? "failed" : windowLevel(value)}
      style={{ "--hwc-usage-fill": `${value === null ? 0 : windowFill(value)}%` }}
      title={props.tip}
    >
      <i />
    </span>
  );
}

function UsageValue(props: { value: UsageWindow | null; label?: string; tip?: string }) {
  const { value } = props;
  const text = value === null ? { value: "—", unit: "" } : windowLabel(value);
  return (
    <span
      class="hwc-usage-value"
      data-level={value === null ? "failed" : windowLevel(value)}
      title={props.tip}
    >
      {props.label === undefined ? null : <span class="hwc-visually-hidden">{props.label} </span>}
      {text.value}
      {text.unit === "" ? null : <small>{text.unit}</small>}
    </span>
  );
}

// 足元の 1 行。数値は出さず、上の棒が 5 時間、下の棒が週。
export function UsageItems(props: { providers: ProviderUsage[] }) {
  return (
    <span class="hwc-usage-items">
      {props.providers.map((usage) => {
        const [fiveHour, week] = windowsOf(usage);
        return (
          <span key={usage.agent} class="hwc-usage-item">
            <UsageMark agent={usage.agent} size={16} failed={usage.failed} />
            <span class="hwc-usage-mini">
              <UsageBar value={fiveHour} />
              <UsageBar value={week} />
            </span>
          </span>
        );
      })}
    </span>
  );
}

// 広い画面で足元を広げたときの行。リセットまでの時間は吹き出しだけに出す。
export function UsageRows(props: { providers: ProviderUsage[]; now: number }) {
  return (
    <div class="hwc-usage-rows" role="group" aria-label="Usage">
      <div class="hwc-usage-head" aria-hidden="true">
        <span>{FIVE_HOUR}</span>
        <span>{WEEK}</span>
      </div>
      {props.providers.map((usage) => {
        const [fiveHour, week] = windowsOf(usage);
        const fiveHourTip = windowTip(FIVE_HOUR, fiveHour, props.now);
        const weekTip = windowTip(WEEK, week, props.now);
        return (
          <div
            key={usage.agent}
            class="hwc-usage-row"
            role="group"
            aria-label={usageName(usage.agent)}
          >
            <UsageMark agent={usage.agent} size={16} failed={usage.failed} />
            <UsageBar value={fiveHour} tip={fiveHourTip} />
            <UsageValue value={fiveHour} label={FIVE_HOUR} tip={fiveHourTip} />
            <UsageBar value={week} tip={weekTip} />
            <UsageValue value={week} label={WEEK} tip={weekTip} />
          </div>
        );
      })}
    </div>
  );
}

function UsageColumn(props: { label: string; value: UsageWindow | null; now: number }) {
  return (
    <div class="hwc-usage-column">
      <div class="hwc-usage-column-top">
        <span>{props.label}</span>
        <UsageValue value={props.value} />
      </div>
      <UsageBar value={props.value} />
      <div class="hwc-usage-note">{windowNote(props.value, props.now)}</div>
    </div>
  );
}

// 狭い画面で足元をタップしたときのシート。リセットまでの時間を常に出す。
export function UsageSheet(props: {
  providers: ProviderUsage[];
  now: number;
  onClose: () => void;
  returnFocus: () => void;
}) {
  return (
    <Sheet label="Usage" onClose={props.onClose} returnFocus={props.returnFocus}>
      <div class="hwc-sheet-head">Usage</div>
      <div class="hwc-usage-cards">
        {props.providers.map((usage) => {
          const [fiveHour, week] = windowsOf(usage);
          return (
            <section key={usage.agent} class="hwc-usage-card" aria-label={usageName(usage.agent)}>
              <h3 class="hwc-usage-card-name">
                <UsageMark agent={usage.agent} size={18} failed={usage.failed} />
                {usageName(usage.agent)}
                {usage.failed ? <span class="hwc-usage-card-error">取得に失敗</span> : null}
              </h3>
              <div class="hwc-usage-card-columns">
                <UsageColumn label={FIVE_HOUR} value={fiveHour} now={props.now} />
                <UsageColumn label={WEEK} value={week} now={props.now} />
              </div>
            </section>
          );
        })}
      </div>
    </Sheet>
  );
}

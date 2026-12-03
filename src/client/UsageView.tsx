import { AgentGlyphIcon } from "./icons";
import { Sheet } from "./Sheet";
import type { UsageAgent } from "../shared/usage-providers";
import type { ProviderUsage, UsageWindow } from "../shared/usage";
import {
  fetchedText,
  oldestFetch,
  usageDim,
  usageName,
  usageWindows,
  windowFill,
  windowLabel,
  windowLevel,
  windowNote,
  windowTip,
} from "./usage";

const FIVE_HOUR = "5 時間";
const WEEK = "週";

export function UsageMark(props: { agent: UsageAgent; size: number; failed: boolean }) {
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

// 値の無いプロバイダーは薄いアイコンと「—」。値のある失敗は、前回の値を薄く出す（usageDim）。
const noValue = (usage: ProviderUsage) => usage.reading === null;

export function UsageItems(props: { providers: ProviderUsage[]; now: number }) {
  return (
    <span class="hwc-usage-items">
      {props.providers.map((usage) => {
        const [fiveHour, week] = usageWindows(usage, props.now);
        return (
          <span
            key={usage.agent}
            class="hwc-usage-item"
            data-dim={usageDim(usage, props.now) ? "true" : undefined}
          >
            <UsageMark agent={usage.agent} size={16} failed={noValue(usage)} />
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

export function UsageRows(props: { providers: ProviderUsage[]; now: number }) {
  return (
    <div class="hwc-usage-rows" role="group" aria-label="Usage">
      <div class="hwc-usage-head" aria-hidden="true">
        <span>{FIVE_HOUR}</span>
        <span>{WEEK}</span>
      </div>
      {props.providers.map((usage) => {
        const [fiveHour, week] = usageWindows(usage, props.now);
        const fiveHourTip = windowTip(FIVE_HOUR, fiveHour, props.now);
        const weekTip = windowTip(WEEK, week, props.now);
        return (
          <div
            key={usage.agent}
            class="hwc-usage-row"
            role="group"
            aria-label={usageName(usage.agent)}
            data-dim={usageDim(usage, props.now) ? "true" : undefined}
          >
            <UsageMark agent={usage.agent} size={16} failed={noValue(usage)} />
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

// 取得時刻と手動の更新。更新は取得の依頼を送るだけで、間隔内なら BFF が何もしない。
export function UsageFooter(props: {
  providers: ProviderUsage[];
  now: number;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  return (
    <div class="hwc-usage-foot">
      <span class="hwc-usage-fetched">{fetchedText(oldestFetch(props.providers), props.now)}</span>
      <button
        type="button"
        class="hwc-usage-refresh"
        disabled={props.refreshing}
        onClick={props.onRefresh}
      >
        更新
      </button>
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

export function UsageSheet(props: {
  providers: ProviderUsage[];
  now: number;
  refreshing: boolean;
  onRefresh: () => void;
  onClose: () => void;
  returnFocus: () => void;
}) {
  return (
    <Sheet label="Usage" onClose={props.onClose} returnFocus={props.returnFocus}>
      <div class="hwc-sheet-head">Usage</div>
      <div class="hwc-usage-cards">
        {props.providers.map((usage) => {
          const [fiveHour, week] = usageWindows(usage, props.now);
          return (
            <section key={usage.agent} class="hwc-usage-card" aria-label={usageName(usage.agent)}>
              <h3 class="hwc-usage-card-name">
                <UsageMark agent={usage.agent} size={18} failed={noValue(usage)} />
                {usageName(usage.agent)}
                {usage.failed ? <span class="hwc-usage-card-error">取得に失敗</span> : null}
              </h3>
              <div
                class="hwc-usage-card-columns"
                data-dim={usageDim(usage, props.now) ? "true" : undefined}
              >
                <UsageColumn label={FIVE_HOUR} value={fiveHour} now={props.now} />
                <UsageColumn label={WEEK} value={week} now={props.now} />
              </div>
            </section>
          );
        })}
      </div>
      <UsageFooter
        providers={props.providers}
        now={props.now}
        refreshing={props.refreshing}
        onRefresh={props.onRefresh}
      />
    </Sheet>
  );
}

import { Fragment } from "preact";
import { AgentGlyphIcon, WarningIcon } from "./icons";
import { Sheet } from "./Sheet";
import { Spinner } from "./Spinner";
import type { UsageAgent } from "../shared/usage-providers";
import type { ProviderUsage, UsageWindow } from "../shared/usage";
import type { UsageDirection } from "./usage-direction";
import {
  fetchedText,
  oldestFetch,
  usageStop,
  usageDim,
  usageMonth,
  usageName,
  usageWindows,
  windowFill,
  windowLabel,
  windowLevel,
  windowHeading,
  windowNote,
  windowTip,
  type UsageBlocker,
} from "./usage";

const FIVE_HOUR = "5 時間";
const WEEK = "週";
const MONTH = "月";

const BLOCKER_LABEL: Record<UsageBlocker, string> = { month: MONTH, week: WEEK };

// 取得に失敗した旨。足元の 1 行は図だけなので、文字で言える場所（シート・設定）で使う。
export function UsageError() {
  return (
    <span class="hwc-usage-error">
      <WarningIcon size={14} />
      取得に失敗
    </span>
  );
}

// failed は値が無くて薄くする印、warn は最新の試行の失敗。前回の値が残っていても warn は出す。
export function UsageMark(props: {
  agent: UsageAgent;
  size: number;
  failed: boolean;
  warn?: boolean;
}) {
  return (
    <span
      class="hwc-usage-mark"
      data-agent={props.agent}
      data-failed={props.failed ? "true" : undefined}
    >
      <span class="hwc-usage-glyph">
        <AgentGlyphIcon agent={props.agent} size={props.size} />
      </span>
      {props.warn ? (
        <span class="hwc-usage-warn" role="img" aria-label="取得に失敗" title="取得に失敗">
          <WarningIcon size={12} />
        </span>
      ) : null}
    </span>
  );
}

function UsageBar(props: {
  value: UsageWindow | null;
  direction: UsageDirection;
  blocked?: boolean;
  tip?: string;
}) {
  const { value } = props;
  return (
    <span
      class="hwc-usage-bar"
      data-level={value === null ? "failed" : windowLevel(value)}
      data-blocked={props.blocked ? "true" : undefined}
      style={{ "--hwc-usage-fill": `${value === null ? 0 : windowFill(value, props.direction)}%` }}
      title={props.tip}
    >
      <i />
    </span>
  );
}

function UsageValue(props: {
  value: UsageWindow | null;
  direction: UsageDirection;
  label?: string;
  tip?: string;
  blockedBy?: string;
}) {
  const { value } = props;
  const text = value === null ? { value: "—", unit: "" } : windowLabel(value, props.direction);
  return (
    <span
      class="hwc-usage-value"
      data-level={value === null ? "failed" : windowLevel(value)}
      title={props.tip}
    >
      {props.label === undefined ? null : <span class="hwc-visually-hidden">{props.label} </span>}
      {text.value}
      {text.unit === "" ? null : <small>{text.unit}</small>}
      {/* 色は自分の使用率のままなのだ、止まっていることを文字でも言う。 */}
      {props.blockedBy === undefined ? null : (
        <span class="hwc-visually-hidden">（{props.blockedBy}の上限で停止）</span>
      )}
    </span>
  );
}

// 値の無いプロバイダーは薄いアイコンと「—」。値のある失敗は、前回の値を薄く出す（usageDim）。
const noValue = (usage: ProviderUsage) => usage.reading === null;

export function UsageItems(props: {
  providers: ProviderUsage[];
  now: number;
  direction: UsageDirection;
}) {
  return (
    <span class="hwc-usage-items">
      {props.providers.map((usage) => {
        const [fiveHour, week] = usageWindows(usage, props.now);
        const month = usageMonth(usage, props.now);
        const stop = usageStop(usage, props.now);
        return (
          <span
            key={usage.agent}
            class="hwc-usage-item"
            data-dim={usageDim(usage, props.now) ? "true" : undefined}
          >
            <UsageMark agent={usage.agent} size={16} failed={noValue(usage)} warn={usage.failed} />
            <span class="hwc-usage-mini">
              <UsageBar
                value={fiveHour}
                direction={props.direction}
                blocked={stop.fiveHour !== null}
              />
              <UsageBar value={week} direction={props.direction} blocked={stop.week !== null} />
              {month === undefined ? null : <UsageBar value={month} direction={props.direction} />}
            </span>
          </span>
        );
      })}
    </span>
  );
}

export function UsageRows(props: {
  providers: ProviderUsage[];
  now: number;
  direction: UsageDirection;
}) {
  return (
    <div class="hwc-usage-rows" role="group" aria-label="利用枠">
      <div class="hwc-usage-head" aria-hidden="true">
        <span>{windowHeading(FIVE_HOUR, props.direction)}</span>
        <span>{windowHeading(WEEK, props.direction)}</span>
      </div>
      {props.providers.map((usage) => {
        const [fiveHour, week] = usageWindows(usage, props.now);
        const month = usageMonth(usage, props.now);
        const stop = usageStop(usage, props.now);
        const fiveHourStoppedBy = stop.fiveHour === null ? null : BLOCKER_LABEL[stop.fiveHour];
        const weekStoppedBy = stop.week === null ? null : BLOCKER_LABEL[stop.week];
        const fiveHourTip = windowTip(
          FIVE_HOUR,
          fiveHour,
          props.now,
          fiveHourStoppedBy ?? undefined,
        );
        const weekTip = windowTip(WEEK, week, props.now, weekStoppedBy ?? undefined);
        const monthTip = month === undefined ? undefined : windowTip(MONTH, month, props.now);
        const dim = usageDim(usage, props.now) ? "true" : undefined;
        return (
          <Fragment key={usage.agent}>
            <div
              class="hwc-usage-row"
              role="group"
              aria-label={usageName(usage.agent)}
              data-dim={dim}
            >
              <UsageMark
                agent={usage.agent}
                size={16}
                failed={noValue(usage)}
                warn={usage.failed}
              />
              <UsageBar
                value={fiveHour}
                direction={props.direction}
                blocked={stop.fiveHour !== null}
                tip={fiveHourTip}
              />
              <UsageValue
                value={fiveHour}
                direction={props.direction}
                label={windowHeading(FIVE_HOUR, props.direction)}
                tip={fiveHourTip}
                blockedBy={fiveHourStoppedBy ?? undefined}
              />
              <UsageBar
                value={week}
                direction={props.direction}
                blocked={stop.week !== null}
                tip={weekTip}
              />
              <UsageValue
                value={week}
                direction={props.direction}
                label={windowHeading(WEEK, props.direction)}
                tip={weekTip}
                blockedBy={weekStoppedBy ?? undefined}
              />
            </div>
            {month === undefined ? null : (
              <div
                class="hwc-usage-row hwc-usage-row-month"
                role="group"
                aria-label={`${usageName(usage.agent)} ${MONTH}`}
                data-dim={dim}
              >
                <UsageBar value={month} direction={props.direction} tip={monthTip} />
                <UsageValue
                  value={month}
                  direction={props.direction}
                  label={windowHeading(MONTH, props.direction)}
                  tip={monthTip}
                />
              </div>
            )}
          </Fragment>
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
      <span class="hwc-visually-hidden" role="status">
        {props.refreshing ? "利用枠を更新中" : ""}
      </span>
      <button
        type="button"
        class="hwc-usage-refresh"
        aria-disabled={props.refreshing ? "true" : undefined}
        onClick={() => {
          if (!props.refreshing) props.onRefresh();
        }}
      >
        {props.refreshing ? <Spinner size={14} /> : null}
        {props.refreshing ? "更新中…" : "更新"}
      </button>
    </div>
  );
}

function UsageColumn(props: {
  label: string;
  value: UsageWindow | null;
  direction: UsageDirection;
  now: number;
  blockedBy?: string;
}) {
  return (
    <div class="hwc-usage-column">
      <div class="hwc-usage-column-top">
        <span>{windowHeading(props.label, props.direction)}</span>
        <UsageValue value={props.value} direction={props.direction} />
      </div>
      <UsageBar
        value={props.value}
        direction={props.direction}
        blocked={props.blockedBy !== undefined}
      />
      <div class="hwc-usage-note">{windowNote(props.value, props.now, props.blockedBy)}</div>
    </div>
  );
}

export function UsageSheet(props: {
  open: boolean;
  onExited?: () => void;
  providers: ProviderUsage[];
  now: number;
  direction: UsageDirection;
  refreshing: boolean;
  onRefresh: () => void;
  onClose: () => void;
  returnFocus: () => void;
}) {
  return (
    <Sheet
      label="利用枠"
      open={props.open}
      onExited={props.onExited}
      onClose={props.onClose}
      returnFocus={props.returnFocus}
    >
      <div class="hwc-sheet-head">利用枠</div>
      <div class="hwc-usage-cards">
        {props.providers.map((usage) => {
          const [fiveHour, week] = usageWindows(usage, props.now);
          const month = usageMonth(usage, props.now);
          const stop = usageStop(usage, props.now);
          const fiveHourStoppedBy = stop.fiveHour === null ? null : BLOCKER_LABEL[stop.fiveHour];
          const weekStoppedBy = stop.week === null ? null : BLOCKER_LABEL[stop.week];
          return (
            <section key={usage.agent} class="hwc-usage-card" aria-label={usageName(usage.agent)}>
              <h3 class="hwc-usage-card-name">
                <UsageMark agent={usage.agent} size={18} failed={noValue(usage)} />
                {usageName(usage.agent)}
                {usage.failed ? <UsageError /> : null}
              </h3>
              <div
                class="hwc-usage-card-columns"
                data-dim={usageDim(usage, props.now) ? "true" : undefined}
              >
                <UsageColumn
                  label={FIVE_HOUR}
                  value={fiveHour}
                  direction={props.direction}
                  now={props.now}
                  blockedBy={fiveHourStoppedBy ?? undefined}
                />
                <UsageColumn
                  label={WEEK}
                  value={week}
                  direction={props.direction}
                  now={props.now}
                  blockedBy={weekStoppedBy ?? undefined}
                />
                {month === undefined ? null : (
                  <UsageColumn
                    label={MONTH}
                    value={month}
                    direction={props.direction}
                    now={props.now}
                  />
                )}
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

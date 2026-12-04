import { USAGE_AGENTS, type UsageAgent, type UsageProviders } from "../../shared/usage-providers";
import { Segmented } from "../Segmented";
import type { ProviderUsage } from "../../shared/usage";
import { UsageError, UsageMark } from "../UsageView";
import { usageName, usageSettingsLock } from "../usage";
import { USAGE_DIRECTIONS, type UsageDirection } from "../usage-direction";

type UsageSettingsProps = {
  providers: UsageProviders | null;
  readings: ProviderUsage[];
  direction: UsageDirection;
  onDirectionChange: (direction: UsageDirection) => void;
  live: boolean;
  saving: boolean;
  failed: boolean;
  onChange: (agent: UsageAgent, enabled: boolean) => Promise<void>;
};

// CLI の無いエージェントの画面は開けない。契約の有無は CLI の有無と別なので、専用の項目に置く。
export function UsageSettings(props: UsageSettingsProps) {
  const { providers } = props;
  const lock = usageSettingsLock(providers, props.live, props.saving);

  const toggle = (agent: UsageAgent, enabled: boolean) => {
    if (lock === null) void props.onChange(agent, enabled);
  };

  return (
    <section>
      <div class="hwc-setting-group">
        {USAGE_AGENTS.map((agent) => {
          const on = providers?.[agent] ?? false;
          const label = usageName(agent);
          const failed = props.readings.some((usage) => usage.agent === agent && usage.failed);
          return (
            <div class="hwc-setting-row" key={agent}>
              <span class="hwc-setting-label hwc-usage-setting-name">
                <UsageMark agent={agent} size={18} failed={false} />
                {label}
                {failed ? <UsageError /> : null}
              </span>
              <button
                type="button"
                role="switch"
                class="hwc-switch"
                aria-checked={on}
                aria-label={label}
                data-on={on}
                disabled={lock !== null}
                onClick={() => toggle(agent, !on)}
              >
                <span class="hwc-switch-knob" />
              </button>
            </div>
          );
        })}
      </div>
      {lock === "unread" ? (
        <p class="hwc-section-note" role="alert">
          設定を読み込めていません。
        </p>
      ) : lock === "offline" ? (
        <p class="hwc-section-note" role="alert">
          接続が切れている間は変更できません。
        </p>
      ) : props.failed ? (
        <p class="hwc-section-note" role="alert">
          設定を保存できませんでした。
        </p>
      ) : null}
      <p class="hwc-section-note">
        オフにしたプロバイダーは、足元の Usage から外れます。契約していないものを切ってください。
      </p>
      <p class="hwc-section-note">
        すべての端末で共通です。エージェントの CLI が入っているかとは関係なく選べます。
      </p>

      <p class="hwc-subtitle">数値の向き</p>
      <Segmented
        label="数値の向き"
        options={USAGE_DIRECTIONS}
        value={props.direction}
        onChange={props.onDirectionChange}
      />
      <p class="hwc-section-note">
        使った量か残りかを選びます。全プロバイダーに効き、残りにすると、広げた行リストとシートの列見出しに「残り」が付きます。この端末だけの設定です。
      </p>
    </section>
  );
}

import { useState } from "preact/hooks";
import { USAGE_AGENTS, type UsageAgent, type UsageProviders } from "../../shared/usage-providers";
import { UsageMark } from "../UsageView";
import { usageName, usageSettingsLock } from "../usage";

type UsageSettingsProps = {
  providers: UsageProviders | null;
  live: boolean;
  saving: boolean;
  onChange: (agent: UsageAgent, enabled: boolean) => Promise<boolean>;
};

// CLI の無いエージェントの画面は開けない。契約の有無は CLI の有無と別なので、専用の項目に置く。
export function UsageSettings(props: UsageSettingsProps) {
  const { providers } = props;
  const [failed, setFailed] = useState(false);
  const lock = usageSettingsLock(providers, props.live, props.saving);

  const toggle = async (agent: UsageAgent, enabled: boolean) => {
    if (lock !== null) return;
    setFailed(!(await props.onChange(agent, enabled)));
  };

  return (
    <section>
      <div class="hwc-setting-group">
        {USAGE_AGENTS.map((agent) => {
          const on = providers?.[agent] ?? false;
          const label = usageName(agent);
          return (
            <div class="hwc-setting-row" key={agent}>
              <span class="hwc-setting-label hwc-usage-setting-name">
                <UsageMark agent={agent} size={18} failed={false} />
                {label}
              </span>
              <button
                type="button"
                role="switch"
                class="hwc-switch"
                aria-checked={on}
                aria-label={label}
                data-on={on}
                disabled={lock !== null}
                onClick={() => void toggle(agent, !on)}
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
      ) : failed ? (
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
    </section>
  );
}

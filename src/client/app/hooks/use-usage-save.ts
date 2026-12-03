import { useState } from "preact/hooks";
import type { UsageAgent } from "../../../shared/usage-providers";
import { saveUsageProvider } from "../../requests/settings";

// 保存中かどうかは設定画面の外に持つ。画面の中に持つと、開き直したときに保存中でなくなり、
// 先の保存が済む前に次の保存が通る。
export function useUsageSave(): {
  saving: boolean;
  save: (agent: UsageAgent, enabled: boolean) => Promise<boolean>;
} {
  const [saving, setSaving] = useState(false);

  const save = async (agent: UsageAgent, enabled: boolean) => {
    setSaving(true);
    const saved = await saveUsageProvider(agent, enabled);
    setSaving(false);
    return saved;
  };

  return { saving, save };
}

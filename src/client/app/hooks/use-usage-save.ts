import { useState } from "preact/hooks";
import type { UsageAgent } from "../../../shared/usage-providers";
import { saveUsageProvider } from "../../requests/settings";

type SaveStatus = "idle" | "saving" | "failed";

// 保存の状態は設定画面の外に持つ。画面の中に持つと、保存中に開き直したときに保存中でなくなり、
// 先の保存が済む前に次の保存が通る。失敗も、開き直した画面ではなく閉じた画面に残って、通知が消える。
export function useUsageSave(): {
  saving: boolean;
  failed: boolean;
  // 保存に成功したかを返す。
  save: (agent: UsageAgent, enabled: boolean) => Promise<boolean>;
} {
  const [status, setStatus] = useState<SaveStatus>("idle");

  const save = async (agent: UsageAgent, enabled: boolean) => {
    setStatus("saving");
    const ok = await saveUsageProvider(agent, enabled);
    setStatus(ok ? "idle" : "failed");
    return ok;
  };

  return { saving: status === "saving", failed: status === "failed", save };
}

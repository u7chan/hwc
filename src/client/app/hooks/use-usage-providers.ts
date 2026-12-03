import { useEffect, useState } from "preact/hooks";
import type { UsageAgent, UsageProviders } from "../../../shared/usage-providers";
import { readUsageProviders, saveUsageProvider } from "../../requests/settings";

export type UseUsageProviders = {
  // 読めていない間は null。
  providers: UsageProviders | null;
  // 保存できたかを返す。保存できたときだけ、BFF が返した全体で置き換える。
  save: (agent: UsageAgent, enabled: boolean) => Promise<boolean>;
};

// 足元と設定画面が同じ値を見る。つながり直すたびに引き直し、最初に読めなかった分も取り戻す。
export function useUsageProviders(live: boolean): UseUsageProviders {
  const [providers, setProviders] = useState<UsageProviders | null>(null);

  useEffect(() => {
    if (!live) return;
    const controller = new AbortController();
    void readUsageProviders(controller.signal).then((read) => {
      if (!controller.signal.aborted && read !== null) setProviders(read);
    });
    return () => controller.abort();
  }, [live]);

  const save = async (agent: UsageAgent, enabled: boolean) => {
    const result = await saveUsageProvider(agent, enabled);
    if (!result.ok) return false;
    setProviders(result.providers);
    return true;
  };

  return { providers, save };
}

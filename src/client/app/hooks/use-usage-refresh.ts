import { useEffect, useRef, useState } from "preact/hooks";
import type { UsageRefreshMode } from "../../../shared/usage";
import { requestUsageRefresh } from "../../requests/settings";

// BFF は取得の受付だけ返すので、押したことが分かる最短の時間だけ回す。
const MIN_REFRESHING_MS = 600;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// 取得を頼む契機は client が決め、BFF は間隔を守って取るだけ（docs/adr/usage-sources.md）。
// ここで持つのは、接続したとき・画面が見える状態へ戻ったときの自動と、呼び出し側が頼む分。
export function useUsageRefresh(live: boolean): {
  refreshing: boolean;
  refresh: (mode: UsageRefreshMode) => Promise<void>;
} {
  const [refreshing, setRefreshing] = useState(false);
  const active = useRef(0);

  const refresh = async (mode: UsageRefreshMode) => {
    // 同じ tick の連打は aria-disabled の再描画より先に届く。手動だけを先に弾く。
    if (mode === "manual" && active.current > 0) return;
    active.current += 1;
    setRefreshing(true);
    await Promise.all([requestUsageRefresh(mode), wait(MIN_REFRESHING_MS)]);
    active.current -= 1;
    if (active.current === 0) setRefreshing(false);
  };

  useEffect(() => {
    if (live) void requestUsageRefresh("auto");
  }, [live]);

  useEffect(() => {
    if (!live) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void requestUsageRefresh("auto");
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [live]);

  return { refreshing, refresh };
}

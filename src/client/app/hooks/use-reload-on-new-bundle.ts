import { useEffect } from "preact/hooks";
import { assetUrls, isStale } from "../../bundle";
import { fetchServedAssets } from "../../requests/bundle";

// SSE が戻るたびに、配られている HTML と読み込んだ資産を比べ、替わっていれば読み直す。
// 本番のバンドルには HMR の再接続が無く、再起動のあとも古いバンドルのまま新しい BFF に繋がる。
export function useReloadOnNewBundle(live: boolean): void {
  useEffect(() => {
    if (!live) return;
    const controller = new AbortController();
    fetchServedAssets(controller.signal)
      .then((served) => {
        if (isStale(assetUrls(document), served)) location.reload();
      })
      .catch(() => {
        // 取れないときは何もしない。次に SSE が戻ったときに確かめる。
      });
    return () => controller.abort();
  }, [live]);
}

import { useEffect, useState } from "preact/hooks";
import { isStale } from "../../revision";
import { fetchRevision } from "../../requests/workspaces";

// どの版を見ているかを画面で確かめられるようにする。取れなくても表示だけ諦める。
// SSE が切れて戻るたびに取り直し、版が替わっていれば読み直す。本番のバンドルには HMR の
// 再接続が無く、再起動したあとも古いバンドルのまま新しい BFF に繋がり続けるため。
export function useRevision(live: boolean): string | null {
  const [loaded, setLoaded] = useState<string | null>(null);
  const [served, setServed] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchRevision(controller.signal)
      .then((revision) => {
        setServed(revision);
        setLoaded((first) => first ?? revision);
      })
      .catch(() => {
        // 取れないときは何もしない。次に SSE が戻ったときに取り直す。
      });
    return () => controller.abort();
  }, [live]);

  useEffect(() => {
    if (isStale(loaded, served)) location.reload();
  }, [loaded, served]);

  return loaded;
}

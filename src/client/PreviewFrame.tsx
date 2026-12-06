import { useEffect, useState } from "preact/hooks";
import type { PreviewWarning } from "../shared/message-files";
import { probePreviewWarning } from "./requests/panes-read";
import { previewUrl } from "./requests/panes-url";

const WARNING_TEXT =
  "この HTML はプレビューで配信できないスクリプトを読み込むため、中身が表示されないことがあります";

type PreviewFrameProps = {
  paneId: string;
  // 配信 URL に使うのは根の番号と相対パスだけ。ChatFile をそのまま渡せる形にする。
  file: { root: number; name: string };
  title: string;
  // 増やすと URL を作り直して読み直す。
  reload?: number;
};

// sandbox の指定はここだけで持つ。allow-same-origin を付けると、モックの script が親の
// document から sandbox を外せる（docs/adr/file-serving.md）。
export function PreviewFrame(props: PreviewFrameProps) {
  // 開いた URL と再読み込みの回数ごとに 1 件だけ持つ。遅れて返った結果で別のファイルの
  // 案内を出さないよう、今のキーと一致するものだけを描く。
  const [probe, setProbe] = useState<{ key: string; warning: PreviewWarning } | null>(null);
  const reload = props.reload ?? 0;
  const url = previewUrl(props.paneId, props.file);
  const key = `${reload}:${url}`;

  // 同じ URL を HEAD で確かめる。期限切れと失敗は案内を出さないだけにして、プレビューは動かす。
  useEffect(() => {
    let stale = false;
    void probePreviewWarning(props.paneId, props.file, AbortSignal.timeout(3_000)).then(
      (warning) => {
        if (stale || warning === null) return;
        setProbe({ key, warning });
      },
    );
    return () => {
      stale = true;
    };
  }, [key]);

  return (
    <>
      {probe !== null && probe.key === key ? (
        <p class="hwc-preview-warning">{WARNING_TEXT}</p>
      ) : null}
      <iframe
        class="hwc-preview-frame"
        title={props.title}
        src={reload === 0 ? url : `${url}?r=${reload}`}
        sandbox="allow-scripts"
        referrerpolicy="no-referrer"
      />
    </>
  );
}

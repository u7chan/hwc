import type { DiffView } from "./diff-text";

// 差分は左右に分けず、上から 1 本の流れで読む。スマホの幅では左右 2 欄にすると 1 行ずつが
// 切れて読めない。行番号と本文は、プレビューのコード表示と同じく、同じ文字寸法の 2 つの
// pre を並べる（行ごとに要素を作ると、数千行でスクロールが重くなる）。
export function FileDiffView(props: { view: DiffView; truncated: boolean }) {
  const { rows, additions, deletions } = props.view;
  return (
    <>
      <p class="hwc-diff-summary">
        <span>最後のコミットとの差分</span>{" "}
        <span class="hwc-diff-count" data-kind="add">
          +{additions}
        </span>{" "}
        <span class="hwc-diff-count" data-kind="del">
          −{deletions}
        </span>
      </p>
      {props.truncated ? (
        <p class="hwc-output-notice hwc-diff-notice">
          差分が大きいため、先頭の部分だけを表示しています。
        </p>
      ) : null}
      <div class="hwc-diff-scroll">
        <div class="hwc-diff-code">
          <pre class="hwc-diff-gutter" aria-hidden="true">
            {rows.map((row) => (
              <span class="hwc-diff-row" data-kind={row.kind}>
                {row.gutter}
              </span>
            ))}
          </pre>
          <pre class="hwc-diff-text">
            {rows.map((row) => (
              <span class="hwc-diff-row" data-kind={row.kind}>
                {row.text}
              </span>
            ))}
          </pre>
        </div>
      </div>
    </>
  );
}

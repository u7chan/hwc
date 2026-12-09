import type { ComponentChildren } from "preact";

export type SegmentedOption<T extends string> = {
  id: T;
  label: string;
  // ラベルの下に小さく添える補足（初期値・未導入など）。1 行に並べると狭い幅で溢れる。
  note?: string;
  icon?: ComponentChildren;
  disabled?: boolean;
};

// 選んだ面は、選ぶたびにボタンへ塗り直さず 1 枚のつまみとして滑らせる。押した位置と
// 選ばれた位置の対応を、切り替えの間も見せるため（一覧の「すべて / アクティブ」と同じ動き）。
export function Segmented<T extends string>(props: {
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  disabled?: boolean;
  // 省略すると 1 行のまま。5 つのときだけ 3 + 2 の 2 段に並べる（ほかの数は想定しない）。
  wrap?: boolean;
  onChange: (id: T) => void;
}) {
  // 値がどれにも当たらなければ先頭へ寄せる。つまみを列の外へ出さない。
  const current = Math.max(
    props.options.findIndex((option) => option.id === props.value),
    0,
  );

  return (
    <div
      class="hwc-segmented"
      role="radiogroup"
      aria-label={props.label}
      data-wrap={props.wrap ? "" : undefined}
      // つまみの幅は列数、位置は選ばれている列で決まる。どちらも描画のたびに変わるので、CSS へ渡す。
      style={{ "--hwc-segments": String(props.options.length), "--hwc-segment": String(current) }}
    >
      {!props.wrap && <span class="hwc-segmented-thumb" aria-hidden="true" />}
      {props.options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          class="hwc-segment"
          aria-checked={props.value === option.id}
          disabled={props.disabled || option.disabled}
          onClick={() => props.onChange(option.id)}
        >
          {option.icon}
          {/* 補足の無い列に空の 2 行目は置かない。選んだ面の中で上に寄って見える。 */}
          {option.note === undefined ? (
            option.label
          ) : (
            <span class="hwc-segment-text">
              <span>{option.label}</span>
              <span class="hwc-segment-note">{option.note}</span>
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

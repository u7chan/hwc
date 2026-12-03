import type { ComponentChildren } from "preact";

type ChoiceCardProps = {
  selected: boolean;
  onSelect: () => void;
  label: string;
  disabled?: boolean;
  // 選べない理由。渡すと、無効にして名前の下に理由を添える。
  unavailable?: string;
  children: ComponentChildren;
};

// 設定のテーマと作成ダイアログのエージェントで同じ見た目を使う。選択の印は枠と面で付け、
// 太字にしない。文字幅が変わると、狭い画面で折り返しと行の高さが動いてしまう。
export function ChoiceCard(props: ChoiceCardProps) {
  const label = (
    <span class="hwc-choice-label" title={props.label}>
      {props.label}
    </span>
  );

  return (
    <button
      type="button"
      role="radio"
      class="hwc-choice"
      aria-checked={props.selected}
      data-selected={props.selected}
      data-unavailable={props.unavailable === undefined ? undefined : "true"}
      disabled={props.disabled || props.unavailable !== undefined}
      onClick={props.onSelect}
    >
      <span class="hwc-choice-visual">{props.children}</span>
      {props.unavailable === undefined ? (
        label
      ) : (
        <span class="hwc-choice-text">
          {label}
          <span class="hwc-choice-note">{props.unavailable}</span>
        </span>
      )}
    </button>
  );
}

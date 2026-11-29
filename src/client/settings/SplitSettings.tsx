import { SPLIT_MOTIONS, type SplitPrefs } from "../split-prefs";
import { Segmented } from "../Segmented";

type SplitSettingsProps = {
  prefs: SplitPrefs;
  onChange: (next: SplitPrefs) => void;
};

// 端末ごとの見え方なので、選ぶとその場で保存する（docs/adr/state-storage.md）。読み直しも無い。
export function SplitSettings(props: SplitSettingsProps) {
  const set = (patch: Partial<SplitPrefs>) => props.onChange({ ...props.prefs, ...patch });
  const { autoSplit, motion, toast } = props.prefs;

  return (
    <section>
      <div class="hwc-setting-group">
        <div class="hwc-setting-row">
          <span class="hwc-setting-label">委譲で自動分割</span>
          <button
            type="button"
            role="switch"
            class="hwc-switch"
            aria-checked={autoSplit}
            aria-label="委譲で自動分割"
            data-on={autoSplit}
            onClick={() => set({ autoSplit: !autoSplit })}
          >
            <span class="hwc-switch-knob" />
          </button>
        </div>
        <div class="hwc-setting-row">
          <span class="hwc-setting-label">新しいエージェントをトーストで知らせる</span>
          <button
            type="button"
            role="switch"
            class="hwc-switch"
            aria-checked={toast}
            aria-label="新しいエージェントをトーストで知らせる"
            data-on={toast}
            onClick={() => set({ toast: !toast })}
          >
            <span class="hwc-switch-knob" />
          </button>
        </div>
      </div>
      <p class="hwc-section-note">
        エージェントが増えたとき、そのグループを表示しているセルの隣に表示します。4
        枚を超えた分はタブに追加します。自動で表示しなかったときは画面を動かさず、トーストで知らせます。
      </p>
      <p class="hwc-section-note">
        トーストは押すとそのペインを開きます。自動分割もトーストも、PC だけで働きます。
      </p>

      <p class="hwc-subtitle">分割の動き</p>
      <Segmented
        label="分割の動き"
        options={SPLIT_MOTIONS}
        value={motion}
        disabled={!autoSplit}
        onChange={(next) => set({ motion: next })}
      />
      <p class="hwc-section-note">
        分割線が動く時間です。端末で「動きを減らす」を選んでいるときは、この設定より優先して止めます。
      </p>
    </section>
  );
}

import { useState } from "preact/hooks";
import { DialogShell } from "./Dialog";
import { renameFailureNotice } from "./failure-text";
import { renamePane } from "./requests/panes";

type RenamePaneProps = {
  paneId: string;
  // 開いた時点の名前。名前を付けていないペインは空。
  label: string;
  onClose: () => void;
};

// 名前の正は Herdr。ここは入力を集めて頼むだけで、結果は SSE の状態で画面に戻ってくる。
export function RenamePane(props: RenamePaneProps) {
  const [name, setName] = useState(props.label);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const changed = name.trim() !== props.label;

  // 結果を受け取るまで閉じない。閉じると、失敗を見失う。
  const close = () => {
    if (busy || !open) return;
    setOpen(false);
  };

  const submit = async (event: Event) => {
    event.preventDefault();
    if (busy || !open || !changed) return;
    setBusy(true);
    setError(null);
    const trimmed = name.trim();
    const result = await renamePane(props.paneId, trimmed === "" ? null : trimmed);
    if (result.ok) {
      setOpen(false);
      return;
    }
    setBusy(false);
    setError(renameFailureNotice(result.status));
  };

  return (
    <DialogShell
      role="dialog"
      className="hwc-create-dialog"
      labelledBy="hwc-rename-title"
      describedBy={error === null ? "hwc-rename-note" : "hwc-rename-note hwc-rename-error"}
      open={open}
      onClose={close}
      onExited={props.onClose}
    >
      <form onSubmit={(event) => void submit(event)}>
        <h2 class="hwc-dialog-title" id="hwc-rename-title">
          ペイン名を変更
        </h2>
        <p class="hwc-dialog-text" id="hwc-rename-note">
          ペイン <span class="hwc-dialog-id">{props.paneId}</span>{" "}
          の名前を変えます。空にすると名前を外し、既定の表示に戻します。
        </p>

        <label class="hwc-create-field">
          <span class="hwc-create-label">ペイン名</span>
          <input
            class="hwc-create-input"
            type="text"
            maxLength={80}
            value={name}
            placeholder="例: 実装"
            autocomplete="off"
            spellcheck={false}
            enterkeyhint="done"
            data-autofocus
            disabled={busy}
            onInput={(event) => setName(event.currentTarget.value)}
          />
        </label>

        {error === null ? null : (
          <p class="hwc-dialog-error" id="hwc-rename-error" role="alert">
            {error}
          </p>
        )}

        <div class="hwc-dialog-actions hwc-create-actions">
          <button
            type="button"
            class="hwc-dialog-button hwc-dialog-cancel"
            disabled={busy}
            onClick={close}
          >
            キャンセル
          </button>
          <button
            type="submit"
            class="hwc-dialog-button hwc-dialog-primary"
            disabled={busy || !changed}
            aria-busy={busy}
          >
            {busy ? (
              <>
                <span class="hwc-spinner" aria-hidden="true" />
                変更中…
              </>
            ) : (
              "変更"
            )}
          </button>
        </div>
      </form>
    </DialogShell>
  );
}

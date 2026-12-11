import { useState } from "preact/hooks";
import type { EffortSwitchAgent } from "../shared/effort-switch";
import { CreatePaneEffort } from "./CreatePaneEffort";
import { DialogShell } from "./Dialog";
import { effortChoicesNote, effortFailureNotice } from "./effort-switch";
import { useEffortChoices } from "./launch-candidates";
import { chooseSwitchEffort } from "./model-switch";
import { switchEffort } from "./requests/chat";

// 端末の入力欄に下書きがあると、送った `/thinking` がその続きになる。OpenCode は API で書くので
// 入力欄に触れない。
const NOTES: Record<EffortSwitchAgent, string> = {
  pi: "端末の入力欄が空のときだけ切り替えられます。",
  opencode: "モデルは変わりません。次の応答から切り替わります。",
};

// pi と OpenCode のエフォートだけを切り替える（docs/adr/agent-input.md）。モデルは変えないので、
// 会話のキャッシュは残る。選べる値と現在のモデルは、BFF がセッションから引いて返す。
export function EffortSwitchDialog(props: {
  paneId: string;
  agent: EffortSwitchAgent;
  // 切り替えが済んだ。会話を取り直し、切り替えた値を画面に出す。
  onSwitched: () => void;
  onClose: () => void;
}) {
  // 利用者が選んだ値だけを持つ。選択中の値は、候補と現在の値から描画中に導く。
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const choices = useEffortChoices(props.paneId);
  const loaded = choices.read?.ok === true ? choices.read.choices : undefined;
  const effort =
    loaded === undefined ? null : chooseSwitchEffort(loaded.efforts, chosen, loaded.effort);
  const changed = loaded !== undefined && effort !== null && effort !== loaded.effort;

  // 結果を受け取るまで閉じない。閉じると、切り替えたかどうかを見失う。
  const close = () => {
    if (busy || !open) return;
    setOpen(false);
  };

  const submit = async () => {
    if (busy || !open || effort === null || !changed) return;
    setBusy(true);
    setError(null);
    const result = await switchEffort(props.paneId, { effort });
    if (result.ok) {
      props.onSwitched();
      setOpen(false);
      return;
    }
    setBusy(false);
    setError(effortFailureNotice(result.status, result.error));
  };

  return (
    <DialogShell
      role="dialog"
      className="hwc-create-dialog"
      labelledBy="hwc-effort-title"
      describedBy={error === null ? undefined : "hwc-effort-error"}
      open={open}
      onClose={close}
      onExited={props.onClose}
    >
      <h2 class="hwc-dialog-title" id="hwc-effort-title">
        エフォートを変更
      </h2>
      <p class="hwc-dialog-text">
        ペイン <span class="hwc-dialog-id">{props.paneId}</span>{" "}
        の会話とモデルを保ったまま、エフォートだけを切り替えます。
      </p>

      {choices.read?.ok === false ? (
        <div class="hwc-create-note-row">
          <p class="hwc-create-note" role="status">
            {effortChoicesNote(choices.read.status)}
          </p>
          <button type="button" class="hwc-create-retry" onClick={choices.reload}>
            再取得
          </button>
        </div>
      ) : (
        <>
          {loaded === undefined ? null : (
            <p class="hwc-dialog-text">
              モデル <span class="hwc-dialog-id">{loaded.model.id}</span>
            </p>
          )}
          <CreatePaneEffort
            model={loaded?.model ?? null}
            candidates={loaded?.efforts}
            effort={effort}
            savedEffort={null}
            disabled={busy}
            onChange={setChosen}
            onRetry={choices.reload}
          />
        </>
      )}

      <p class="hwc-create-note">{NOTES[props.agent]}</p>

      {error === null ? null : (
        <p class="hwc-dialog-error" id="hwc-effort-error" role="alert">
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
          type="button"
          class="hwc-dialog-button hwc-dialog-primary"
          disabled={busy || !changed}
          aria-busy={busy}
          onClick={submit}
        >
          {busy ? (
            <>
              <span class="hwc-spinner" aria-hidden="true" />
              切り替え中…
            </>
          ) : (
            "切り替える"
          )}
        </button>
      </div>
    </DialogShell>
  );
}

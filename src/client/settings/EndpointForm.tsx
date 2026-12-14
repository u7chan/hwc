import { useState } from "preact/hooks";
import {
  ENDPOINT_EFFORTS,
  type EndpointInput,
  type EndpointModel,
  type EndpointView,
  MAX_ENDPOINT_MODELS,
} from "../../shared/endpoints";
import { Confirm } from "../Confirm";
import { draftOf, endpointErrorText, needsKey, readDraft, toggleEffort } from "../endpoints";
import { CloseIcon, EyeIcon, EyeOffIcon, PlusIcon } from "../icons";

type EndpointFormProps = {
  // 追加では null。
  endpoint: EndpointView | null;
  canEnterKey: boolean;
  busy: boolean;
  message: string | null;
  onSave: (input: EndpointInput) => void;
  onCancel: () => void;
  onDelete: () => void;
};

export function EndpointForm(props: EndpointFormProps) {
  const { endpoint, canEnterKey, busy } = props;
  const [draft, setDraft] = useState(() => draftOf(endpoint));
  const [showKey, setShowKey] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const read = readDraft(draft, endpoint);
  // 開いた直後の空のフォームに、未入力の指摘を並べない。
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(endpoint));
  const keyRequired = needsKey(endpoint, draft.url);

  const setModel = (index: number, model: EndpointModel) =>
    setDraft({
      ...draft,
      models: draft.models.map((item, at) => (at === index ? model : item)),
    });

  return (
    <>
      <div class="hwc-setting-group">
        <form
          class="hwc-template-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && dirty && "input" in read) props.onSave(read.input);
          }}
        >
          <label class="hwc-template-label" for="hwc-endpoint-name">
            名前
          </label>
          <input
            id="hwc-endpoint-name"
            class="hwc-setting-input"
            type="text"
            autocomplete="off"
            value={draft.name}
            disabled={busy}
            onInput={(event) => setDraft({ ...draft, name: event.currentTarget.value })}
          />

          {canEnterKey ? (
            <>
              <label class="hwc-template-label hwc-role-label" for="hwc-endpoint-url">
                URL
              </label>
              <input
                id="hwc-endpoint-url"
                class="hwc-setting-input"
                type="url"
                inputmode="url"
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                placeholder="https://api.example.com"
                value={draft.url}
                disabled={busy}
                onInput={(event) => setDraft({ ...draft, url: event.currentTarget.value })}
              />
            </>
          ) : (
            // URL を変えるにはキーの入れ直しが要るので、キーと一緒に閉じる。
            <>
              <span class="hwc-template-label hwc-role-label">URL</span>
              <span class="hwc-role-static">{draft.url}</span>
            </>
          )}

          {canEnterKey ? (
            <>
              <label class="hwc-template-label hwc-role-label" for="hwc-endpoint-key">
                キー
              </label>
              <div class="hwc-endpoint-key">
                {/* Preact の input の型は type の値ごとに分かれていて、切り替えの union を受けない。 */}
                <input
                  id="hwc-endpoint-key"
                  class="hwc-setting-input"
                  type={(showKey ? "text" : "password") as "password"}
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck={false}
                  placeholder={keyRequired ? "API キー" : "変えるときだけ入力"}
                  value={draft.key}
                  disabled={busy}
                  onInput={(event) => setDraft({ ...draft, key: event.currentTarget.value })}
                />
                <button
                  type="button"
                  class="hwc-icon-button"
                  aria-label={showKey ? "キーを隠す" : "キーを表示"}
                  disabled={busy}
                  onClick={() => setShowKey(!showKey)}
                >
                  {showKey ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
            </>
          ) : (
            <span class="hwc-template-label hwc-role-label">キー</span>
          )}
          {endpoint === null ? null : endpoint.keyHint === null ? (
            <p class="hwc-role-note" data-tone="attention">
              保存したキーを読めません。入れ直してください。
            </p>
          ) : (
            <p class="hwc-role-note">登録済み（{endpoint.keyHint}）</p>
          )}
          {canEnterKey ? null : (
            <p class="hwc-role-note">
              URL とキーは、作業機で localhost を開いたときだけ変えられます。
            </p>
          )}

          <span class="hwc-template-label hwc-role-label">モデル</span>
          {draft.models.map((model, index) => (
            <div class="hwc-endpoint-model" key={index}>
              <div class="hwc-endpoint-model-head">
                <input
                  class="hwc-setting-input"
                  type="text"
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck={false}
                  aria-label={`モデル ${index + 1} の ID`}
                  placeholder="モデル ID"
                  value={model.id}
                  disabled={busy}
                  onInput={(event) => setModel(index, { ...model, id: event.currentTarget.value })}
                />
                {draft.models.length === 1 ? null : (
                  <button
                    type="button"
                    class="hwc-icon-button"
                    aria-label={`モデル ${index + 1} を外す`}
                    disabled={busy}
                    onClick={() =>
                      setDraft({ ...draft, models: draft.models.filter((_, at) => at !== index) })
                    }
                  >
                    <CloseIcon />
                  </button>
                )}
              </div>
              <div
                class="hwc-endpoint-efforts"
                role="group"
                aria-label={`モデル ${index + 1} の対応エフォート`}
              >
                {ENDPOINT_EFFORTS.map((effort) => (
                  <button
                    key={effort}
                    type="button"
                    class="hwc-setting-button hwc-endpoint-effort"
                    aria-pressed={model.efforts.includes(effort)}
                    disabled={busy}
                    onClick={() =>
                      setModel(index, { ...model, efforts: toggleEffort(model.efforts, effort) })
                    }
                  >
                    {effort}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <div class="hwc-setting-actions">
            <button
              type="button"
              class="hwc-setting-button"
              disabled={busy || draft.models.length >= MAX_ENDPOINT_MODELS}
              onClick={() =>
                setDraft({ ...draft, models: [...draft.models, { id: "", efforts: [] }] })
              }
            >
              <PlusIcon size={16} />
              モデルを追加
            </button>
          </div>
          <p class="hwc-role-note">
            エフォートは、モデルが対応するものだけを選びます。対応していないモデルは、何も選びません。
          </p>

          {dirty && "error" in read ? (
            <p class="hwc-role-note" data-tone="attention" role="status">
              {endpointErrorText(read.error)}
            </p>
          ) : null}
          {props.message === null ? null : (
            <p class="hwc-setting-result" data-ok={false} role="alert">
              {props.message}
            </p>
          )}

          <div class="hwc-setting-actions">
            <button
              type="submit"
              class="hwc-setting-button hwc-setting-primary"
              disabled={busy || !dirty || !("input" in read)}
            >
              保存
            </button>
            <button
              type="button"
              class="hwc-setting-button"
              disabled={busy}
              onClick={props.onCancel}
            >
              キャンセル
            </button>
            {endpoint === null ? null : (
              <button
                type="button"
                class="hwc-setting-button hwc-template-delete"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
              >
                削除
              </button>
            )}
          </div>
        </form>
      </div>
      {confirmDelete && endpoint !== null ? (
        <Confirm
          title="接続先を削除"
          description={`「${endpoint.name}」と、保存したキーを削除します。`}
          confirmLabel="削除"
          busy={busy}
          onConfirm={() => {
            setConfirmDelete(false);
            props.onDelete();
          }}
          onCancel={() => setConfirmDelete(false)}
        />
      ) : null}
    </>
  );
}

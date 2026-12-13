import { useState } from "preact/hooks";
import {
  AGENT_LABELS,
  type AgentInstalls,
  type ModelLabels,
  modelKey,
  modelLabel,
} from "../../shared/agents";
import {
  collapseRoleName,
  type DelegateRole,
  hintFromName,
  isPresetRole,
  isPresetUnchanged,
  MAX_ROLE_HINT_LENGTH,
  MAX_ROLE_PROMPT_LENGTH,
  normalizeRole,
  PRESET_ROLE_NAMES,
  presetRole,
  ROLE_PROVIDERS,
} from "../../shared/delegate-roles";
import type { EndpointView } from "../../shared/endpoints";
import type { LaunchDefaults } from "../../shared/launch-defaults";
import { characterCount } from "../../shared/templates";
import { Confirm } from "../Confirm";
import { CreatePaneEndpoint } from "../CreatePaneEndpoint";
import { CreatePaneSelect } from "../CreatePaneSelect";
import {
  defaultEffortName,
  defaultModelName,
  isEffortSettled,
  isEndpointSettled,
  isSameRole,
  providerChoiceNote,
  roleEffort,
  roleEndpointError,
  roleNameError,
  withProvider,
} from "../delegate-roles";
import { AgentGlyphIcon } from "../icons";
import { useEffortCandidates, useModelCandidates } from "../launch-candidates";
import { endpointEfforts, endpointModels, isAgentInstalled, sameModel } from "../launch-choice";
import { modelOptions } from "../model-options";
import { Segmented } from "../Segmented";

type RoleFormProps = {
  // 編集を始めた時点の値。追加では、空の下書き。
  role: DelegateRole;
  isNew: boolean;
  roles: DelegateRole[];
  defaults: LaunchDefaults;
  labels: ModelLabels | null;
  installs: AgentInstalls | null;
  // undefined は取得中、null は取得失敗。
  endpoints: EndpointView[] | null | undefined;
  onReloadEndpoints: () => void;
  busy: boolean;
  message: string | null;
  onSave: (role: DelegateRole) => void;
  onCancel: () => void;
  onDelete: () => void;
};

export function RoleForm(props: RoleFormProps) {
  const [draft, setDraft] = useState(props.role);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const preset = !props.isNew && isPresetRole(props.role.name);
  const editing = props.isNew ? null : props.role.name;
  const saved = props.defaults[draft.provider] ?? null;

  // 設定画面にはペインが無いので、候補は BFF がホームディレクトリで読む。
  const models = useModelCandidates(null, draft.provider);
  // 接続先を選んでいる間は、候補を CLI でなく登録から引く。
  const custom = draft.endpoint !== null;
  const efforts = useEffortCandidates(null, draft.provider, custom ? null : draft.model);
  const endpoint = props.endpoints?.find((item) => item.id === draft.endpoint) ?? null;
  // 接続先の指定は、登録から外れても別の値に置き換えない。
  const effort = custom ? draft.effort : roleEffort(efforts.read, draft.model, saved, draft.effort);
  const next = normalizeRole({ ...draft, effort });
  const nameError = roleNameError(props.roles, draft.name, editing);
  const canSave =
    !props.busy &&
    next !== null &&
    nameError === null &&
    (custom
      ? isEndpointSettled(props.endpoints, next, props.role)
      : isEffortSettled(efforts.read, next, props.role)) &&
    (props.isNew || !isSameRole(next, props.role));

  const cliCandidates = Array.isArray(models.read) ? models.read : [];
  const candidates = !custom ? cliCandidates : endpoint === null ? [] : endpointModels(endpoint);
  const model = draft.model;
  // 保存済みのモデルは、候補に無くても選んだままにする。黙って別の値にしない。
  const missing = model !== null && !candidates.some((candidate) => sameModel(candidate, model));
  const cliModelNote =
    models.read === null
      ? "モデルを取得できませんでした。"
      : missing && Array.isArray(models.read)
        ? "このモデルは、いまの候補にありません。"
        : model === null && saved === null
          ? `エージェント画面の「${AGENT_LABELS[draft.provider]}」に既定がありません。CLI の既定で起動します。`
          : `既定は、エージェント画面の「${AGENT_LABELS[draft.provider]}」の既定に合わせます。`;
  const endpointModelNote =
    missing && endpoint !== null ? "このモデルは、接続先の登録にありません。" : null;
  const modelNote = custom ? endpointModelNote : cliModelNote;

  const efficient = endpoint === null ? [] : endpointEfforts(endpoint, model);
  const effortCandidates = custom ? efficient : Array.isArray(efforts.read) ? efforts.read : [];
  // まだ選んでいないエフォートは、合わない指定として扱わない。
  const unfit =
    custom && props.endpoints != null && model !== null && effort !== null
      ? roleEndpointError(props.endpoints, { ...draft, effort }) === "endpoint_model_unavailable"
      : false;
  const effortNote = custom
    ? unfit && !missing
      ? "接続先の登録に合わないエフォートです。選び直してください。"
      : null
    : model === null
      ? "モデルが既定のときは、エフォートも既定に合わせます。"
      : efforts.read === null
        ? "エフォートを取得できませんでした。"
        : efforts.read?.length === 0
          ? "このモデルはエフォート指定に対応していません。"
          : null;
  // 接続先のモデルがエフォートを持たないときは、欄ごと出さない。
  const effortless = custom && model !== null && effort === null && effortCandidates.length === 0;
  // 対応をやめたモデルに残ったエフォートは、「なし」を選んで外せるようにする。
  const clearable = endpoint !== null && effort !== null && effortCandidates.length === 0;

  const name = collapseRoleName(draft.name);
  const hintLength = characterCount(draft.hint);
  const promptLength = characterCount(draft.prompt);

  return (
    <>
      <div class="hwc-setting-group">
        <form
          class="hwc-template-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave && next !== null) props.onSave(next);
          }}
        >
          {preset ? (
            <>
              <span class="hwc-template-label">名前</span>
              <span class="hwc-role-static">{props.role.name}</span>
            </>
          ) : (
            <>
              <label class="hwc-template-label" for="hwc-role-name">
                名前
              </label>
              <input
                id="hwc-role-name"
                class="hwc-setting-input"
                type="text"
                value={draft.name}
                autocomplete="off"
                aria-invalid={nameError !== null}
                disabled={props.busy}
                onInput={(event) => setDraft({ ...draft, name: event.currentTarget.value })}
              />
              {nameError === null ? null : (
                <p class="hwc-role-note" data-tone="danger" role="alert">
                  {nameError}
                </p>
              )}
            </>
          )}

          <label class="hwc-template-label hwc-role-label" for="hwc-role-hint">
            使いどころ（任意）
          </label>
          <textarea
            id="hwc-role-hint"
            class="hwc-template-body"
            value={draft.hint}
            rows={4}
            placeholder="空のままでも使えます"
            disabled={props.busy}
            onInput={(event) => setDraft({ ...draft, hint: event.currentTarget.value })}
          />
          {hintLength > MAX_ROLE_HINT_LENGTH ? (
            <span class="hwc-template-counter" data-over="true">
              {hintLength} / {MAX_ROLE_HINT_LENGTH}
            </span>
          ) : null}
          <div class="hwc-setting-actions">
            <button
              type="button"
              class="hwc-setting-button"
              disabled={props.busy || name === ""}
              onClick={() => setDraft({ ...draft, hint: hintFromName(name) })}
            >
              名前から作る
            </button>
          </div>
          <p class="hwc-role-note">
            エージェントがロールを選ぶ手がかりです。「名前から作る」で、名前を差し込んだ定型の文を入れます。
          </p>

          <span class="hwc-template-label hwc-role-label">プロバイダー</span>
          <Segmented
            label="プロバイダー"
            wrap
            value={draft.provider}
            disabled={props.busy}
            options={ROLE_PROVIDERS.map((provider) => {
              const installed = isAgentInstalled(props.installs, provider);
              return {
                id: provider,
                label: AGENT_LABELS[provider],
                icon: (
                  <span class="hwc-role-icon" data-agent={provider}>
                    <AgentGlyphIcon agent={provider} size={16} />
                  </span>
                ),
                note: providerChoiceNote(provider, editing, installed) ?? undefined,
                disabled: !installed,
              };
            })}
            onChange={(provider) => setDraft(withProvider(draft, provider))}
          />

          {draft.provider === "claude" ? (
            <CreatePaneEndpoint
              endpoints={props.endpoints}
              selected={draft.endpoint}
              unavailable={
                custom &&
                props.endpoints != null &&
                (endpoint === null || endpoint.keyHint === null)
              }
              disabled={props.busy}
              onChange={(next) => setDraft({ ...draft, endpoint: next, model: null, effort: null })}
              onRetry={props.onReloadEndpoints}
            />
          ) : null}

          <div class="hwc-create-model">
            <CreatePaneSelect
              label="モデル"
              noteId="hwc-role-model-note"
              note={modelNote}
              loading={custom ? props.endpoints === undefined : models.read === undefined}
              value={model === null ? "" : modelKey(model)}
              disabled={props.busy}
              onRetry={!custom && models.read === null && !props.busy ? models.reload : undefined}
              onChange={(value) => {
                const selected = candidates.find((candidate) => modelKey(candidate) === value);
                if (value !== "" && selected === undefined) return;
                setDraft({
                  ...draft,
                  model:
                    selected === undefined
                      ? null
                      : { provider: selected.provider, id: selected.id },
                  effort: null,
                });
              }}
            >
              <option value="">
                {custom
                  ? "モデルを選択"
                  : `既定（${defaultModelName(draft.provider, props.defaults, props.labels)}）`}
              </option>
              {missing ? (
                <option value={modelKey(model)}>
                  {modelLabel(draft.provider, model, custom ? null : props.labels)}
                </option>
              ) : null}
              {modelOptions(draft.provider, candidates, custom ? null : props.labels).map(
                (option) => (
                  <option key={modelKey(option.model)} value={modelKey(option.model)}>
                    {option.label}
                  </option>
                ),
              )}
            </CreatePaneSelect>
          </div>

          {effortless ? null : (
            <div class="hwc-create-effort">
              <CreatePaneSelect
                label="エフォート"
                noteId="hwc-role-effort-note"
                note={effortNote}
                loading={!custom && model !== null && efforts.read === undefined}
                value={effort ?? ""}
                disabled={
                  props.busy || model === null || (effortCandidates.length === 0 && !clearable)
                }
                onRetry={
                  !custom && model !== null && efforts.read === null && !props.busy
                    ? efforts.reload
                    : undefined
                }
                onChange={(value) => {
                  if (clearable && value === "") setDraft({ ...draft, effort: null });
                  else if (effortCandidates.includes(value)) setDraft({ ...draft, effort: value });
                }}
              >
                {model === null && !custom ? (
                  <option value="">
                    既定（{defaultEffortName(draft.provider, props.defaults)}）
                  </option>
                ) : (
                  <>
                    {effort === null ? (
                      <option value="">
                        {!custom && efforts.read?.length === 0 ? "なし" : "エフォートを選択"}
                      </option>
                    ) : effortCandidates.includes(effort) ? null : (
                      <option value={effort}>{effort}</option>
                    )}
                    {clearable ? <option value="">なし</option> : null}
                    {effortCandidates.map((candidate) => (
                      <option key={candidate} value={candidate}>
                        {candidate}
                      </option>
                    ))}
                  </>
                )}
              </CreatePaneSelect>
            </div>
          )}

          <label class="hwc-template-label hwc-role-label" for="hwc-role-prompt">
            差し込むプロンプト（任意）
          </label>
          <textarea
            id="hwc-role-prompt"
            class="hwc-template-body"
            value={draft.prompt}
            rows={5}
            placeholder="このロールで起動したエージェントに、最初から伝えておくこと"
            disabled={props.busy}
            onInput={(event) => setDraft({ ...draft, prompt: event.currentTarget.value })}
          />
          <span class="hwc-template-counter" data-over={promptLength > MAX_ROLE_PROMPT_LENGTH}>
            {promptLength} / {MAX_ROLE_PROMPT_LENGTH}
          </span>

          {props.message === null ? null : (
            <p class="hwc-setting-result" data-ok={false} role="alert">
              {props.message}
            </p>
          )}

          <div class="hwc-setting-actions">
            <button
              type="submit"
              class="hwc-setting-button hwc-setting-primary"
              disabled={!canSave}
            >
              保存
            </button>
            <button
              type="button"
              class="hwc-setting-button"
              disabled={props.busy}
              onClick={props.onCancel}
            >
              キャンセル
            </button>
            {preset ? (
              // フォームを戻すだけで、反映は保存を押したとき。取り消せるので確認は挟まない。
              <button
                type="button"
                class="hwc-setting-button hwc-template-delete"
                disabled={props.busy || isPresetUnchanged(draft)}
                onClick={() => {
                  const initial = PRESET_ROLE_NAMES.find((item) => item === props.role.name);
                  if (initial !== undefined) setDraft(presetRole(initial));
                }}
              >
                初期値に戻す
              </button>
            ) : props.isNew ? null : (
              <button
                type="button"
                class="hwc-setting-button hwc-template-delete"
                disabled={props.busy}
                onClick={() => setConfirmDelete(true)}
              >
                削除
              </button>
            )}
          </div>
        </form>
      </div>
      {preset ? (
        <p class="hwc-section-note">
          初期のロールは、名前を変えたり削除したりできません。プロンプトは起動時にシステムプロンプトの末尾へ足し、会話には表示されません。
        </p>
      ) : null}
      {confirmDelete ? (
        <Confirm
          title="ロールを削除"
          description={`「${props.role.name}」を削除します。この名前で launch_agent を呼ぶと、呼び出し元と同じエージェントで起動するようになります。起動済みのペインはそのまま動きます。`}
          confirmLabel="削除"
          busy={props.busy}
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

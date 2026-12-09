import { useEffect, useState } from "preact/hooks";
import {
  enabledPrompts,
  initialPromptId,
  isBuiltinPrompt,
  MAX_SYSTEM_PROMPT_BODY_LENGTH,
  MAX_SYSTEM_PROMPT_NAME_LENGTH,
  MAX_SYSTEM_PROMPTS,
  type SystemPrompt,
  type SystemPromptList,
} from "../../shared/system-prompts";
import { characterCount } from "../../shared/templates";
import { Confirm } from "../Confirm";
import { PlusIcon } from "../icons";
import {
  fetchSystemPrompts,
  saveSystemPrompts,
  type SystemPromptsSaveResult,
} from "../requests/settings";
import { newTemplateId, templatePreview } from "../templates";

type Editing = { kind: "new" } | { kind: "edit"; id: string };

function saveErrorText(error: string | null): string {
  if (error === "invalid_request") return "入力が条件を満たしていません。";
  return "保存できませんでした。";
}

// 一覧は BFF が正。開いたときに読み、保存の応答で丸ごと置き換える
// （docs/adr/bff-client-transport.md）。スイッチも既定も、変えるたびに一覧ごと保存する。
export function PromptSettings(props: {
  onEditingTitleChange: (title: string | null) => void;
  onSaved: () => void;
}) {
  const [list, setList] = useState<SystemPromptList | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    void fetchSystemPrompts(controller.signal).then((read) => {
      if (controller.signal.aborted) return;
      // 読めないまま初期の一覧を出して保存させると、保存済みの文面を上書きする。
      if (read === null) setFailed(true);
      else setList(read);
    });
    return () => controller.abort();
  }, [reloadKey]);

  const applySave = (result: SystemPromptsSaveResult): boolean => {
    if (!result.ok) {
      setMessage(saveErrorText(result.error));
      return false;
    }
    setList(result.list);
    setMessage(null);
    props.onSaved();
    return true;
  };

  const save = async (next: SystemPromptList): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    const saved = applySave(await saveSystemPrompts(next));
    setBusy(false);
    return saved;
  };

  const open = (next: Editing | null, prompt?: SystemPrompt) => {
    setEditing(next);
    setName(prompt?.name ?? "");
    setBody(prompt?.body ?? "");
    setMessage(null);
    props.onEditingTitleChange(
      next === null
        ? null
        : next.kind === "new"
          ? "プロンプトを追加"
          : prompt !== undefined && isBuiltinPrompt(prompt.id)
            ? "組み込みのプロンプト"
            : "プロンプトを編集",
    );
  };

  if (list === null) {
    return (
      <section>
        {failed ? (
          <div class="hwc-setting-failure">
            <p class="hwc-section-note" role="alert">
              システムプロンプトを読み込めませんでした。
            </p>
            <button
              type="button"
              class="hwc-setting-button"
              onClick={() => setReloadKey((key) => key + 1)}
            >
              再試行
            </button>
          </div>
        ) : (
          <p class="hwc-section-note">システムプロンプトを読み込んでいます。</p>
        )}
      </section>
    );
  }

  const target =
    editing?.kind === "edit"
      ? (list.prompts.find((prompt) => prompt.id === editing.id) ?? null)
      : null;

  if (editing !== null && (editing.kind === "new" || target !== null)) {
    const builtin = target !== null && isBuiltinPrompt(target.id);
    const nameValue = name.trim().replace(/\s+/g, " ");
    const bodyValue = body.replace(/\r\n/g, "\n").trim();
    const bodyOver = characterCount(body) > MAX_SYSTEM_PROMPT_BODY_LENGTH;
    const canSave = !busy && nameValue !== "" && bodyValue !== "";

    const submit = async () => {
      if (!canSave) return;
      if (characterCount(nameValue) > MAX_SYSTEM_PROMPT_NAME_LENGTH) {
        setMessage(`名前は ${MAX_SYSTEM_PROMPT_NAME_LENGTH} 文字までです。`);
        return;
      }
      if (characterCount(bodyValue) > MAX_SYSTEM_PROMPT_BODY_LENGTH) {
        setMessage(`本文は ${MAX_SYSTEM_PROMPT_BODY_LENGTH} 文字までです。`);
        return;
      }
      if (list.prompts.some((prompt) => prompt.name === nameValue && prompt.id !== target?.id)) {
        setMessage("同じ名前のプロンプトがあります。");
        return;
      }
      const prompts =
        target === null
          ? [
              ...list.prompts,
              { id: newTemplateId(), name: nameValue, body: bodyValue, enabled: true },
            ]
          : list.prompts.map((prompt) =>
              prompt.id === target.id ? { ...prompt, name: nameValue, body: bodyValue } : prompt,
            );
      if (await save({ ...list, prompts })) open(null);
    };

    const remove = async (id: string) => {
      setConfirmDelete(false);
      const next = {
        prompts: list.prompts.filter((prompt) => prompt.id !== id),
        defaultId: list.defaultId === id ? null : list.defaultId,
      };
      if (await save(next)) open(null);
    };

    return (
      <section>
        <div class="hwc-setting-group">
          <form
            class="hwc-template-form"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <label class="hwc-template-label" for="hwc-prompt-name">
              名前
            </label>
            <input
              id="hwc-prompt-name"
              class="hwc-setting-input"
              type="text"
              value={name}
              autocomplete="off"
              disabled={busy || builtin}
              onInput={(event) => setName(event.currentTarget.value)}
            />
            <label class="hwc-template-label" for="hwc-prompt-body">
              本文
            </label>
            <textarea
              id="hwc-prompt-body"
              class="hwc-template-body"
              value={body}
              rows={8}
              readOnly={builtin}
              disabled={busy}
              onInput={(event) => setBody(event.currentTarget.value)}
            />
            {builtin ? null : (
              <span class="hwc-template-counter" data-over={bodyOver}>
                {characterCount(body)} / {MAX_SYSTEM_PROMPT_BODY_LENGTH}
              </span>
            )}
            {builtin ? (
              <p class="hwc-section-note">
                組み込みの文面は、書き換えも削除もできません。一覧のスイッチで、起動ダイアログに出すかを切り替えます。
              </p>
            ) : null}

            {message === null ? null : (
              <p class="hwc-setting-result" data-ok={false} role="alert">
                {message}
              </p>
            )}

            <div class="hwc-setting-actions">
              {builtin ? null : (
                <button
                  type="submit"
                  class="hwc-setting-button hwc-setting-primary"
                  disabled={!canSave}
                >
                  保存
                </button>
              )}
              <button
                type="button"
                class="hwc-setting-button"
                disabled={busy}
                onClick={() => open(null)}
              >
                {builtin ? "閉じる" : "キャンセル"}
              </button>
              {target === null || builtin ? null : (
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
        {confirmDelete && target !== null ? (
          <Confirm
            title="プロンプトを削除"
            description={`「${target.name}」を削除します。起動ダイアログから選べなくなります。`}
            confirmLabel="削除"
            busy={busy}
            onConfirm={() => void remove(target.id)}
            onCancel={() => setConfirmDelete(false)}
          />
        ) : null}
      </section>
    );
  }

  const toggle = (id: string) =>
    save({
      ...list,
      prompts: list.prompts.map((prompt) =>
        prompt.id === id ? { ...prompt, enabled: !prompt.enabled } : prompt,
      ),
    });

  return (
    <section>
      <div class="hwc-setting-group">
        <label class="hwc-setting-row">
          <span class="hwc-setting-label">起動時の既定</span>
          <select
            class="hwc-create-input hwc-prompt-default"
            value={initialPromptId(list) ?? ""}
            disabled={busy}
            onChange={(event) =>
              void save({ ...list, defaultId: event.currentTarget.value || null })
            }
          >
            <option value="">なし</option>
            {enabledPrompts(list).map((prompt) => (
              <option key={prompt.id} value={prompt.id}>
                {prompt.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div class="hwc-setting-group hwc-prompt-list">
        {list.prompts.map((prompt) => (
          <div class="hwc-prompt-row" key={prompt.id} data-off={!prompt.enabled}>
            <button
              type="button"
              class="hwc-template-row"
              disabled={busy}
              onClick={() => open({ kind: "edit", id: prompt.id }, prompt)}
            >
              <span class="hwc-template-row-text">
                <span class="hwc-role-name">
                  <span class="hwc-template-row-name">{prompt.name}</span>
                  {isBuiltinPrompt(prompt.id) ? <span class="hwc-role-tag">組み込み</span> : null}
                </span>
                <span class="hwc-template-row-preview">{templatePreview(prompt.body)}</span>
              </span>
            </button>
            <button
              type="button"
              role="switch"
              class="hwc-switch"
              aria-checked={prompt.enabled}
              aria-label={`${prompt.name}を起動ダイアログに出す`}
              data-on={prompt.enabled}
              disabled={busy}
              onClick={() => void toggle(prompt.id)}
            >
              <span class="hwc-switch-knob" />
            </button>
          </div>
        ))}
      </div>

      <div class="hwc-setting-actions">
        <button
          type="button"
          class="hwc-setting-button"
          disabled={busy || list.prompts.length >= MAX_SYSTEM_PROMPTS}
          onClick={() => open({ kind: "new" })}
        >
          <PlusIcon size={16} />
          プロンプトを追加
        </button>
      </div>
      {message === null ? null : (
        <p class="hwc-setting-result" data-ok="false" role="alert">
          {message}
        </p>
      )}
      <p class="hwc-section-note">
        スイッチがオンのものだけが、エージェントの起動ダイアログのプルダウンに並びます。選んだ文面は、Herdr
        ペインの作法を書いたノートの前に足されます。起動済みのペインには反映されません。
      </p>
      <p class="hwc-section-note">
        {MAX_SYSTEM_PROMPTS} 件・名前 {MAX_SYSTEM_PROMPT_NAME_LENGTH} 文字・本文{" "}
        {MAX_SYSTEM_PROMPT_BODY_LENGTH} 文字まで。委譲ロールで起動したエージェントには付きません。
      </p>
    </section>
  );
}

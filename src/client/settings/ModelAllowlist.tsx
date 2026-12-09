import { useEffect, useState } from "preact/hooks";
import { type AgentModel, type ChatAgentKind, modelKey } from "../../shared/agents";
import {
  allowlistDraft,
  allowlistValue,
  groupModels,
  hiddenInUse,
  isAllowlistDirty,
  matchesModelQuery,
  staleKeys,
} from "../model-allowlist";
import { ChevronRightIcon } from "../icons";
import {
  type ModelAllowlistView,
  readModelAllowlist,
  saveModelAllowlist,
} from "../requests/settings";

type Load = "loading" | "ready" | "failed";

// 一覧に出すモデルを、プロバイダーごとに選ぶ。外したモデルは、作成ダイアログ・委譲ロール・
// 起動の指定から消え、委譲の起動も断られる（docs/adr/agent-launch.md）。
export function ModelAllowlistSettings(props: {
  agent: ChatAgentKind;
  // 保存できたときに呼ぶ。既定の候補を読み直すために使う。
  onSaved: () => void;
}) {
  const [view, setView] = useState<ModelAllowlistView | null>(null);
  const [load, setLoad] = useState<Load>("loading");
  const [reloadKey, setReloadKey] = useState(0);
  const [restricted, setRestricted] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoad("loading");
    setQuery("");
    setCollapsed(new Set());
    setMessage(null);
    void readModelAllowlist(props.agent, controller.signal).then((read) => {
      if (controller.signal.aborted) return;
      if (read === null) {
        setLoad("failed");
        return;
      }
      const draft = allowlistDraft(read.allowed);
      setView(read);
      setRestricted(draft.restricted);
      setPicked(draft.picked);
      setLoad("ready");
    });
    return () => controller.abort();
  }, [props.agent, reloadKey]);

  const retry = () => setReloadKey((key) => key + 1);

  if (load === "loading") {
    return (
      <section>
        <p class="hwc-subtitle">一覧に出すモデル</p>
        <p class="hwc-section-note">読み込んでいます。</p>
      </section>
    );
  }
  if (load === "failed" || view === null) {
    return (
      <section>
        <p class="hwc-subtitle">一覧に出すモデル</p>
        <p class="hwc-section-note" role="alert">
          設定を読み込めませんでした。
        </p>
        <div class="hwc-setting-actions">
          <button type="button" class="hwc-setting-button" onClick={retry}>
            再試行
          </button>
        </div>
      </section>
    );
  }

  const models = view.models ?? [];
  const total = models.length;
  const selected = models.filter((model) => picked.has(modelKey(model))).length;
  const stale = staleKeys([...picked], models);
  const hidden = hiddenInUse(view.usedBy, picked, restricted);
  const dirty = isAllowlistDirty(view.allowed, restricted, picked);
  const canSave = dirty && !busy && (!restricted || picked.size > 0);

  const toggle = (key: string, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(key);
    else next.delete(key);
    setPicked(next);
  };

  const toggleGroup = (group: AgentModel[]) => {
    const keys = group.map(modelKey);
    const all = keys.every((key) => picked.has(key));
    const next = new Set(picked);
    for (const key of keys) {
      if (all) next.delete(key);
      else next.add(key);
    }
    setPicked(next);
  };

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    const result = await saveModelAllowlist(props.agent, allowlistValue(restricted, picked));
    setBusy(false);
    if (!result.ok) {
      setMessage("保存できませんでした。");
      return;
    }
    const next = allowlistDraft(result.allowed);
    setView({ ...view, allowed: result.allowed });
    setRestricted(next.restricted);
    setPicked(next.picked);
    setMessage(null);
    props.onSaved();
  };

  const groups = groupModels(models);

  return (
    <section>
      <p class="hwc-subtitle">一覧に出すモデル</p>
      <div class="hwc-setting-group">
        <div class="hwc-setting-row">
          <span class="hwc-setting-label">使用するモデルだけにする</span>
          <button
            type="button"
            role="switch"
            class="hwc-switch"
            aria-checked={restricted}
            aria-label="使用するモデルだけにする"
            data-on={restricted}
            disabled={busy}
            onClick={() => {
              setRestricted(!restricted);
              setMessage(null);
            }}
          >
            <span class="hwc-switch-knob" />
          </button>
        </div>
      </div>

      {restricted ? (
        <div class="hwc-allow">
          <input
            type="search"
            class="hwc-setting-input hwc-allow-search"
            placeholder="モデルを絞り込む"
            aria-label="モデルを絞り込む"
            value={query}
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
          <p class="hwc-allow-summary">
            {view.models === null
              ? `候補を読み込めないため、保存済みの ${picked.size} 件を表示しています。`
              : `${selected} / ${total} 件を一覧に出します。`}
          </p>

          {groups.map((group) => {
            const visible = group.models.filter((model) => matchesModelQuery(model, query));
            if (visible.length === 0) return null;
            const open = query.trim() !== "" || !collapsed.has(group.provider);
            const keys = group.models.map(modelKey);
            const chosen = keys.filter((key) => picked.has(key)).length;
            return (
              <div class="hwc-allow-group" key={group.provider}>
                <div class="hwc-allow-head">
                  <button
                    type="button"
                    class="hwc-allow-toggle"
                    aria-expanded={open}
                    onClick={() => {
                      const next = new Set(collapsed);
                      if (next.has(group.provider)) next.delete(group.provider);
                      else next.add(group.provider);
                      setCollapsed(next);
                    }}
                  >
                    <span class="hwc-allow-chevron" data-open={open}>
                      <ChevronRightIcon size={14} />
                    </span>
                    <span class="hwc-allow-provider">{group.provider}</span>
                    <span class="hwc-allow-count">
                      {chosen} / {keys.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    class="hwc-setting-button hwc-allow-all"
                    disabled={busy}
                    aria-label={
                      chosen === keys.length
                        ? `${group.provider} の選択をすべて解除`
                        : `${group.provider} をすべて選ぶ`
                    }
                    onClick={() => toggleGroup(group.models)}
                  >
                    {chosen === keys.length ? "解除" : "すべて"}
                  </button>
                </div>
                {open ? (
                  <div class="hwc-allow-rows">
                    {visible.map((model) => {
                      const key = modelKey(model);
                      const users = view.usedBy[key];
                      return (
                        <label class="hwc-allow-row" key={key}>
                          <input
                            type="checkbox"
                            class="hwc-allow-check"
                            checked={picked.has(key)}
                            disabled={busy}
                            onChange={(event) => toggle(key, event.currentTarget.checked)}
                          />
                          <span class="hwc-allow-name">{model.id}</span>
                          {users === undefined ? null : (
                            <span class="hwc-allow-tag" title={users.join(" / ")}>
                              使用中
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}

          {stale.length === 0 ? null : (
            <div class="hwc-allow-group">
              <div class="hwc-allow-head">
                <span class="hwc-allow-provider">いまの候補に無いモデル</span>
              </div>
              <div class="hwc-allow-rows">
                {stale.map((key) => (
                  <label class="hwc-allow-row" key={key}>
                    <input
                      type="checkbox"
                      class="hwc-allow-check"
                      checked={picked.has(key)}
                      disabled={busy}
                      onChange={(event) => toggle(key, event.currentTarget.checked)}
                    />
                    <span class="hwc-allow-name">{key}</span>
                    {view.usedBy[key] === undefined ? null : (
                      <span class="hwc-allow-tag" title={view.usedBy[key].join(" / ")}>
                        使用中
                      </span>
                    )}
                  </label>
                ))}
              </div>
            </div>
          )}

          {hidden.length === 0 ? null : (
            <p class="hwc-section-note hwc-allow-warning" role="alert">
              非表示にすると起動できなくなる設定があります:{" "}
              {[...new Set(hidden.flatMap((entry) => entry.users))].join("、")}。
            </p>
          )}
        </div>
      ) : view.models === null ? null : (
        <p class="hwc-section-note">
          {total === 0
            ? "すべてのモデルを一覧に出しています。"
            : `すべてのモデルを一覧に出しています（${total} 件）。`}
        </p>
      )}

      {view.models === null ? (
        <p class="hwc-section-note" role="alert">
          モデルの候補を読み込めませんでした。保存済みの設定は変更できます。
        </p>
      ) : null}

      {restricted && picked.size === 0 ? (
        <p class="hwc-section-note" role="alert">
          1 つ以上選んでください。すべて外すと、このエージェントを起動できなくなります。
        </p>
      ) : null}

      {/* 制限の有無にかかわらず、下書きは保存できる。オフへ戻す保存（allowed: null）を
          ここに置かないと、解除できなくなる。 */}
      <div class="hwc-setting-actions hwc-allow-actions">
        <button
          type="button"
          class="hwc-setting-button hwc-setting-primary"
          disabled={!canSave}
          onClick={() => void save()}
        >
          保存
        </button>
        <button
          type="button"
          class="hwc-setting-button"
          disabled={busy || !dirty}
          onClick={() => {
            const draft = allowlistDraft(view.allowed);
            setRestricted(draft.restricted);
            setPicked(draft.picked);
            setMessage(null);
          }}
        >
          元に戻す
        </button>
      </div>
      {message === null ? null : (
        <p class="hwc-setting-result" data-ok={false} role="alert">
          {message}
        </p>
      )}

      {view.models === null ? (
        <div class="hwc-setting-actions hwc-allow-actions">
          <button type="button" class="hwc-setting-button" disabled={busy} onClick={retry}>
            再取得
          </button>
        </div>
      ) : null}
      <p class="hwc-section-note">
        一覧から外したモデルは、新しいペインの作成・委譲ロール・起動の指定から選べなくなり、委譲の起動も断られます。実行中のペインのモデルは変わりません。
      </p>
      <p class="hwc-section-note">
        すべての端末で共通です。候補はホームディレクトリで読むので、ペインのフォルダで候補が変わると、この一覧と一致しないことがあります。
      </p>
    </section>
  );
}

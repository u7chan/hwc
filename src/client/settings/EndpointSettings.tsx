import { useEffect, useState } from "preact/hooks";
import {
  type EndpointInput,
  type EndpointView,
  isLoopbackHost,
  MAX_ENDPOINTS,
} from "../../shared/endpoints";
import { endpointErrorText, endpointSummary } from "../endpoints";
import { ChevronRightIcon, PlusIcon } from "../icons";
import {
  type EndpointSaveResult,
  fetchEndpoints,
  removeEndpoint,
  saveEndpoint,
} from "../requests/settings";
import { EndpointForm } from "./EndpointForm";

// id が null なら追加中。
type Editing = { id: string | null };

// 一覧は BFF が正。開いたときに読み、保存の応答で丸ごと置き換える
// （docs/adr/bff-client-transport.md）。
export function EndpointSettings(props: {
  onEditingTitleChange: (title: string | null) => void;
  onSaved: () => void;
}) {
  const [endpoints, setEndpoints] = useState<EndpointView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // キーの打ち間違いを防ぐための出し分け。防御ではない（docs/adr/model-endpoints.md）。
  const canEnterKey = isLoopbackHost(location.hostname);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    void fetchEndpoints(controller.signal).then((next) => {
      if (controller.signal.aborted) return;
      if (next === null) setFailed(true);
      else setEndpoints(next);
    });
    return () => controller.abort();
  }, [reloadKey]);

  const open = (next: Editing | null) => {
    setEditing(next);
    setMessage(null);
    props.onEditingTitleChange(
      next === null ? null : next.id === null ? "接続先を追加" : "接続先を編集",
    );
  };

  const apply = async (request: () => Promise<EndpointSaveResult>) => {
    if (busy) return;
    setBusy(true);
    const result = await request();
    setBusy(false);
    if (!result.ok) {
      setMessage(endpointErrorText(result.error));
      return;
    }
    setEndpoints(result.endpoints);
    open(null);
    props.onSaved();
  };

  if (endpoints === null) {
    return (
      <section>
        {failed ? (
          <div class="hwc-setting-failure">
            <p class="hwc-section-note" role="alert">
              接続先を読み込めませんでした。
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
          <p class="hwc-section-note">接続先を読み込んでいます。</p>
        )}
      </section>
    );
  }

  if (editing !== null) {
    const { id } = editing;
    const target = id === null ? null : (endpoints.find((item) => item.id === id) ?? null);
    return (
      <section>
        <EndpointForm
          key={id ?? ""}
          endpoint={target}
          canEnterKey={canEnterKey}
          busy={busy}
          message={message}
          onSave={(input: EndpointInput) => void apply(() => saveEndpoint(id, input))}
          onCancel={() => open(null)}
          onDelete={() => {
            if (id !== null) void apply(() => removeEndpoint(id));
          }}
        />
      </section>
    );
  }

  return (
    <section>
      {endpoints.length === 0 ? null : (
        <div class="hwc-setting-group">
          {endpoints.map((endpoint) => (
            <button
              key={endpoint.id}
              type="button"
              class="hwc-template-row"
              onClick={() => open({ id: endpoint.id })}
            >
              <span class="hwc-template-row-text">
                <span class="hwc-template-row-name">{endpoint.name}</span>
                <span class="hwc-template-row-preview">{endpointSummary(endpoint)}</span>
                {endpoint.keyHint === null ? (
                  <span class="hwc-role-note" data-tone="attention">
                    キーを読めません
                  </span>
                ) : null}
              </span>
              <ChevronRightIcon size={16} />
            </button>
          ))}
        </div>
      )}
      {canEnterKey ? (
        <div class="hwc-setting-actions">
          <button
            type="button"
            class="hwc-setting-button"
            disabled={endpoints.length >= MAX_ENDPOINTS}
            onClick={() => open({ id: null })}
          >
            <PlusIcon size={16} />
            接続先を追加
          </button>
        </div>
      ) : (
        <p class="hwc-section-note">接続先の追加は、作業機で localhost を開いて行います。</p>
      )}
      <p class="hwc-section-note">
        Claude Code を Claude 以外のモデルで動かすための接続先です。キーは hwc
        のサーバーに暗号化して保存します。会話とコードは接続先へ送られます。
      </p>
    </section>
  );
}

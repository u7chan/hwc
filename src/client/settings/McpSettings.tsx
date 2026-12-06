import { useEffect, useState } from "preact/hooks";
import { MCP_SERVERS, type McpServer, type McpSettings as McpSettingsView } from "../../shared/mcp";
import { fetchMcpSettings, saveMcpSetting } from "../requests/settings";

type LoadState = "loading" | "ready" | "failed";

// 提供元の注記は hwc にだけ付ける。ほかの MCP を足すときは、必要なものだけが持つ。
const NOTES: Partial<Record<McpServer, string>> = {
  hwc: "このサーバーが提供する MCP です。他の MCP クライアントからも接続できますが、利用は想定していません。",
};

// 設定は BFF が正。変更後の応答でスナップショットを丸ごと置き換える。
export function McpSettings(props: { onSaved?: () => void }) {
  const [view, setView] = useState<McpSettingsView | null>(null);
  const [load, setLoad] = useState<LoadState>("loading");
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoad("loading");
    fetchMcpSettings(controller.signal).then(
      (next) => {
        setView(next);
        setLoad("ready");
      },
      () => {
        // 読み込めないまま「無効」と出すと、有効の設定を切ったように見える。
        if (!controller.signal.aborted) setLoad("failed");
      },
    );
    return () => controller.abort();
  }, [reloadKey]);

  const toggle = async (server: McpServer) => {
    if (busy || view === null) return;
    setBusy(true);
    const saved = await saveMcpSetting(server, !view[server]);
    if (saved.ok) {
      setView(saved.view);
      setFailed(false);
      props.onSaved?.();
    } else {
      setFailed(true);
    }
    setBusy(false);
  };

  if (load === "loading") {
    return (
      <section>
        <p class="hwc-section-note">MCP の設定を読み込んでいます。</p>
      </section>
    );
  }
  if (load === "failed" || view === null) {
    return (
      <section>
        <div class="hwc-setting-failure">
          <p class="hwc-section-note" role="alert">
            MCP の設定を読み込めませんでした。
          </p>
          <button
            type="button"
            class="hwc-setting-button"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            再試行
          </button>
        </div>
      </section>
    );
  }

  return (
    <>
      {MCP_SERVERS.map((server) => (
        <section key={server}>
          <div class="hwc-setting-group">
            <div class="hwc-setting-row">
              <span class="hwc-setting-label">{server}</span>
              <button
                type="button"
                role="switch"
                class="hwc-switch"
                aria-checked={view[server]}
                aria-label={server}
                data-on={view[server]}
                disabled={busy}
                onClick={() => void toggle(server)}
              >
                <span class="hwc-switch-knob" />
              </button>
            </div>
          </div>
          {NOTES[server] === undefined ? null : <p class="hwc-section-note">{NOTES[server]}</p>}
        </section>
      ))}
      {failed ? (
        <p class="hwc-setting-result" data-ok={false} role="alert">
          設定を保存できませんでした。
        </p>
      ) : null}
    </>
  );
}

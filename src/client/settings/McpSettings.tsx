import { useState } from "preact/hooks";
import { MCP_SERVERS, type McpServer, type McpSettings as McpSettingsView } from "../../shared/mcp";
import { saveMcpSetting } from "../requests/settings";

// 提供元の注記は hwc にだけ付ける。ほかの MCP を足すときは、必要なものだけが持つ。
const NOTES: Partial<Record<McpServer, string>> = {
  hwc: "このサーバーが提供する MCP です。他の MCP クライアントからも接続できますが、利用は想定していません。",
};

// 反映は SSE の状態でしか受け取れない。状態を読めていない間と、つながっていない間は、保存しても
// 結果が見えないので押せなくする。保存の応答は状態に使わないので、保存中も次の保存を待たせる。
export function McpSettings(props: { settings: McpSettingsView | null; live: boolean }) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const { settings } = props;
  const locked = settings === null || !props.live || saving;

  const toggle = async (server: McpServer) => {
    if (settings === null || locked) return;
    setSaving(true);
    setFailed(!(await saveMcpSetting(server, !settings[server])));
    setSaving(false);
  };

  return (
    <>
      {MCP_SERVERS.map((server) => {
        const on = settings?.[server] ?? false;
        return (
          <section key={server}>
            <div class="hwc-setting-group">
              <div class="hwc-setting-row">
                <span class="hwc-setting-label">{server}</span>
                <button
                  type="button"
                  role="switch"
                  class="hwc-switch"
                  aria-checked={on}
                  aria-label={server}
                  data-on={on}
                  disabled={locked}
                  onClick={() => void toggle(server)}
                >
                  <span class="hwc-switch-knob" />
                </button>
              </div>
            </div>
            {NOTES[server] === undefined ? null : <p class="hwc-section-note">{NOTES[server]}</p>}
          </section>
        );
      })}
      {settings === null ? (
        <p class="hwc-section-note" role="alert">
          設定を読み込めていません。
        </p>
      ) : !props.live ? (
        <p class="hwc-section-note" role="alert">
          接続が切れている間は変更できません。
        </p>
      ) : failed ? (
        <p class="hwc-section-note" role="alert">
          設定を保存できませんでした。
        </p>
      ) : null}
    </>
  );
}

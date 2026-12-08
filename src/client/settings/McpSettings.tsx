import { useEffect, useState } from "preact/hooks";
import {
  MCP_SERVERS,
  type McpCallEntry,
  type McpServer,
  type McpSettings as McpSettingsView,
  type McpToolInfo,
  type McpTools,
} from "../../shared/mcp";
import { ChevronRightIcon } from "../icons";
import { callDetail, callHead, callResultLabel, callTimeLabel, callTitle } from "../mcp-calls";
import { readMcpCalls, readMcpTools, saveMcpSetting } from "../requests/settings";
import { DescribedRow } from "./DescribedRow";

// 提供元の注記は hwc にだけ付ける。ほかの MCP を足すときは、必要なものだけが持つ。
const NOTES: Partial<Record<McpServer, string>> = {
  hwc: "このサーバーが提供する MCP です。他の MCP クライアントからも接続できますが、利用は想定していません。",
};

type ToolsRead =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; tools: McpTools };

function toolsSummary(read: ToolsRead, tools: McpToolInfo[] | null): string {
  if (read.status === "failed") return "ツールを読み込めません";
  if (tools === null) return "読み込み中";
  return tools.length === 0 ? "ツールなし" : `ツール ${tools.length} 件`;
}

// MCP 1 つ分の見出しとスイッチ、その下に提供するツール。ツールは読み取り専用で、押せるのは
// MCP の開閉と、説明を持つ行の開閉だけ。無効のときは、ツール名を薄くする。
function McpServerGroup(props: {
  server: McpServer;
  on: boolean;
  locked: boolean;
  read: ToolsRead;
  onToggle: () => void;
}) {
  const { server, on, read } = props;
  const [open, setOpen] = useState(false);
  // 説明を開いている行のツール名。同時に開くのは 1 行だけにする。
  const [expanded, setExpanded] = useState<string | null>(null);
  const tools = read.status === "ready" ? read.tools[server] : null;
  const openable = tools !== null && tools.length > 0;

  const text = (
    <span class="hwc-mcp-text">
      <span class="hwc-setting-label">{server}</span>
      <span class="hwc-mcp-count">{toolsSummary(read, tools)}</span>
    </span>
  );
  const chevron = (
    <span class="hwc-skill-chevron" data-open={open}>
      <ChevronRightIcon size={16} />
    </span>
  );

  return (
    <section>
      <div class="hwc-setting-group">
        <div class="hwc-setting-row hwc-mcp-row">
          {openable ? (
            <button
              type="button"
              class="hwc-mcp-head"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
            >
              {chevron}
              {text}
            </button>
          ) : (
            // 開くものが無いので矢印は出さない。名前の頭は、ほかの MCP とそろえる。
            <div class="hwc-mcp-head">
              <span class="hwc-mcp-gap" aria-hidden="true">
                {chevron}
              </span>
              {text}
            </div>
          )}
          <button
            type="button"
            role="switch"
            class="hwc-switch"
            aria-checked={on}
            aria-label={server}
            data-on={on}
            disabled={props.locked}
            onClick={props.onToggle}
          >
            <span class="hwc-switch-knob" />
          </button>
        </div>
        {open && openable ? (
          <div class="hwc-skill-group hwc-mcp-tools">
            <ul class="hwc-skill-rows">
              {tools.map((tool) => (
                <DescribedRow
                  key={tool.name}
                  name={tool.name}
                  description={tool.description === "" ? null : tool.description}
                  muted={!on}
                  expanded={expanded === tool.name}
                  onToggle={() =>
                    setExpanded((current) => (current === tool.name ? null : tool.name))
                  }
                />
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      {NOTES[server] === undefined ? null : <p class="hwc-section-note">{NOTES[server]}</p>}
    </section>
  );
}

// 反映は SSE の状態でしか受け取れない。状態を読めていない間と、つながっていない間は、保存しても
// 結果が見えないので押せなくする。保存の応答は状態に使わないので、保存中も次の保存を待たせる。
export function McpSettings(props: { settings: McpSettingsView | null; live: boolean }) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [read, setRead] = useState<ToolsRead>({ status: "loading" });
  const { settings } = props;
  const locked = settings === null || !props.live || saving;

  const toggle = async (server: McpServer) => {
    if (settings === null || locked) return;
    setSaving(true);
    setFailed(!(await saveMcpSetting(server, !settings[server])));
    setSaving(false);
  };

  // ツールの定義は変わらないので、画面を開いたときに 1 度だけ読む。
  useEffect(() => {
    const controller = new AbortController();
    void readMcpTools(controller.signal).then((tools) => {
      if (controller.signal.aborted) return;
      setRead(tools === null ? { status: "failed" } : { status: "ready", tools });
    });
    return () => controller.abort();
  }, []);

  return (
    <>
      {MCP_SERVERS.map((server) => (
        <McpServerGroup
          key={server}
          server={server}
          on={settings?.[server] ?? false}
          locked={locked}
          read={read}
          onToggle={() => void toggle(server)}
        />
      ))}
      <McpCallHistory />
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

type CallsRead =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; calls: McpCallEntry[] };

function callsSummary(read: CallsRead): string {
  if (read.status === "failed") return "読み込めません";
  if (read.status === "loading") return "読み込み中";
  return read.calls.length === 0 ? "記録なし" : `${read.calls.length} 件`;
}

function CallRow(props: { entry: McpCallEntry; now: number }) {
  const { entry } = props;
  const detail = callDetail(entry);
  const head = callHead(entry);
  return (
    <li class="hwc-mcp-call">
      <div class="hwc-mcp-call-head">
        <span class="hwc-mcp-call-time">{callTimeLabel(entry.at, props.now)}</span>
        <span class="hwc-mcp-call-tool">{callTitle(entry)}</span>
        <span class="hwc-mcp-call-result" data-ok={entry.ok}>
          {callResultLabel(entry)}
        </span>
      </div>
      <div class="hwc-mcp-call-meta">
        <span class="hwc-mcp-call-caller">{entry.pane ?? "呼び出し元不明"}</span>
        {detail === null ? null : <span>{detail}</span>}
      </div>
      {head === null ? null : <p class="hwc-mcp-call-text">{head}</p>}
    </li>
  );
}

// 呼び出しの記録は hwc だけが持つ（docs/adr/mcp-server.md）。読み取り専用で、開いたときと
// 更新を押したときに読む。状態ではないので SSE には載せない。
function McpCallHistory() {
  const [read, setRead] = useState<CallsRead>({ status: "loading" });
  const [open, setOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void readMcpCalls(controller.signal).then((calls) => {
      if (controller.signal.aborted) return;
      setRead(calls === null ? { status: "failed" } : { status: "ready", calls });
    });
    return () => controller.abort();
  }, [reloadKey]);

  const calls = read.status === "ready" ? read.calls : null;
  const now = Date.now();

  return (
    <section>
      <div class="hwc-setting-group">
        <div class="hwc-setting-row hwc-mcp-row">
          <button
            type="button"
            class="hwc-mcp-head"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            <span class="hwc-skill-chevron" data-open={open}>
              <ChevronRightIcon size={16} />
            </span>
            <span class="hwc-mcp-text">
              <span class="hwc-setting-label">呼び出し履歴</span>
              <span class="hwc-mcp-count">{callsSummary(read)}</span>
            </span>
          </button>
        </div>
        {open ? (
          <div class="hwc-skill-group hwc-mcp-calls">
            {calls === null ? (
              <p class="hwc-section-note hwc-mcp-call-empty">
                {read.status === "failed" ? "呼び出し履歴を読み込めませんでした。" : "読み込み中"}
              </p>
            ) : calls.length === 0 ? (
              <p class="hwc-section-note hwc-mcp-call-empty">まだ呼び出しはありません。</p>
            ) : (
              <ul class="hwc-mcp-call-rows">
                {calls.map((entry, index) => (
                  <CallRow key={`${entry.at}:${index}`} entry={entry} now={now} />
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </div>
      {open ? (
        <div class="hwc-setting-actions">
          <button
            type="button"
            class="hwc-setting-button"
            onClick={() => {
              setRead({ status: "loading" });
              setReloadKey((key) => key + 1);
            }}
          >
            更新
          </button>
        </div>
      ) : null}
    </section>
  );
}

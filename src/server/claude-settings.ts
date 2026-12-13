import { createHash } from "node:crypto";
import { chmod, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { HWC_MCP_SERVER, type McpEntrance } from "../shared/mcp";
import { endpointSessionRoot } from "./chat/claude-endpoint";
import { sidecarRoot } from "./chat/claude-sidecar";
import { claudeLiveRoot } from "./chat/claude-live";
import { switchRoot } from "./chat/claude-switch";
import type { EndpointLaunch } from "./endpoint-launch";
import { ensureStateFileOnce } from "./state-file";

// hook を足すイベント。tool の hook は PermissionRequest を承認待ちの合図にし、残りは
// sidecar を消す契機に使う。PreModelSwitch / PostModelSwitch は、hwc からのモデルの切り替えを
// 許可して記録する（docs/adr/claude-integration.md）。
const HOOK_EVENTS = [
  "PreToolUse",
  "PermissionRequest",
  "PostToolUse",
  "PostToolUseFailure",
  "UserPromptSubmit",
  "Stop",
  "SessionEnd",
  "PreModelSwitch",
  "PostModelSwitch",
] as const;

// 起動のたびに呼ぶ。内容が同じなら書かない。
// pluginDir はこのリポに同梱する mod。無ければ Claude は hook だけで起動する。
// mcpConfig は --mcp-config に渡す JSON。null なら MCP を差し込まない。
export type ClaudeLaunch = { settings: string; pluginDir: string | null; mcpConfig: string | null };

export async function ensureClaudeSettings(
  stateRoot: string,
  mcp: McpEntrance | null = null,
  endpoint: EndpointLaunch | null = null,
): Promise<ClaudeLaunch> {
  const live = claudeLiveRoot(stateRoot);
  // settingsPath は接続先の起動設定だけが使う。
  const render = (settingsPath: string) =>
    claudeSettingsJson({
      runtime: process.execPath,
      script: join(import.meta.dir, "claude-hook.ts"),
      root: sidecarRoot(stateRoot),
      switches: switchRoot(stateRoot),
      live,
      mcp: mcp !== null,
      ...(endpoint === null
        ? {}
        : {
            endpoint: {
              ...endpoint,
              keyScript: join(import.meta.dir, "endpoint-key.ts"),
              stateRoot,
              sessions: endpointSessionRoot(stateRoot),
              settingsPath,
            },
          }),
    });
  await mkdir(join(stateRoot, "claude"), { recursive: true, mode: 0o700 });
  const path =
    endpoint === null
      ? await writeSharedSettings(stateRoot, render(""))
      : writeEndpointSettings(stateRoot, render);
  // mod は親ディレクトリを作らない。起動前に空の置き場を用意する。作れなくても、
  // 速度と使用量が出ないだけで hook は使えるようにする。
  await mkdir(live, { recursive: true, mode: 0o700 }).catch(() => {});
  // writeFile の mode は作るときだけ効く。既に別のモードで作られたファイルは、内容が同じで
  // 書き直さなくても、sidecar と同じ 0600 に直す。
  await chmod(path, 0o600);
  return {
    settings: path,
    pluginDir: await bundledModDir(),
    mcpConfig: mcp === null ? null : claudeMcpConfigJson(mcp.url),
  };
}

async function writeSharedSettings(stateRoot: string, content: string): Promise<string> {
  const path = join(stateRoot, "claude", "settings.json");
  const existing = await readFile(path, "utf8").catch(() => null);
  if (existing !== content) await writeFile(path, content, { mode: 0o600 });
  return path;
}

// 接続先の起動設定は、内容ごとに別のファイルにする。1 本を書き換えると、動いているペインの宛先が、
// 後から起動したペインのものに変わる。復元コマンドのために内容が自分のパスを持つので、名前は
// パスを空にした内容から決める。
function writeEndpointSettings(stateRoot: string, render: (path: string) => string): string {
  const name = createHash("sha256").update(render("")).digest("hex").slice(0, 32);
  const path = join(stateRoot, "claude", "endpoint-settings", `${name}.json`);
  ensureStateFileOnce(path, render(path), 0o600);
  return path;
}

async function bundledModDir(): Promise<string | null> {
  const dir = join(import.meta.dir, "../../claude-mod");
  const info = await stat(dir).catch(() => null);
  return info?.isDirectory() === true ? dir : null;
}

type EndpointSettings = EndpointLaunch & {
  keyScript: string;
  stateRoot: string;
  sessions: string;
  // この起動設定自身のパス。
  settingsPath: string;
};

export function claudeSettingsJson(props: {
  runtime: string;
  script: string;
  root: string;
  switches: string;
  live: string;
  mcp?: boolean;
  endpoint?: EndpointSettings;
}): string {
  const { endpoint } = props;
  // hook のコマンドはシェルが解釈する。パスに空白や記号があっても 1 語になるよう引用する。
  const command = [
    props.runtime,
    props.script,
    props.root,
    props.switches,
    ...(endpoint === undefined ? [] : [endpoint.sessions, endpoint.settingsPath, endpoint.model]),
  ]
    .map(shellQuote)
    .join(" ");
  const entry = [{ hooks: [{ type: "command", command, timeout: 5 }] }];
  const events = endpoint === undefined ? HOOK_EVENTS : [...HOOK_EVENTS, "SessionStart"];
  const hooks = Object.fromEntries(events.map((event) => [event, entry]));
  // 承認は Web から答えられないので、hwc の MCP のツールは起動の設定で先に許可する。
  const permissions = props.mcp === true ? { allow: [`mcp__${HWC_MCP_SERVER}`] } : undefined;
  const env = {
    HWC_CLAUDE_LIVE_DIR: props.live,
    ...(endpoint === undefined ? {} : endpointEnv(endpoint)),
  };
  const apiKeyHelper =
    endpoint === undefined ? undefined : keyHelperCommand(props.runtime, endpoint);
  const settings = { hooks, env, permissions, apiKeyHelper };
  return `${JSON.stringify(settings, null, 2)}\n`;
}

// Bun は起動した場所の bunfig.toml と .env を読む。作業中のプロジェクトのものを読ませないよう、
// 状態ディレクトリへ移ってから動かす。
function keyHelperCommand(runtime: string, endpoint: EndpointSettings): string {
  const run = [runtime, endpoint.keyScript, endpoint.stateRoot, endpoint.endpointId, endpoint.url]
    .map(shellQuote)
    .join(" ");
  return `cd ${shellQuote(endpoint.stateRoot)} && ${run}`;
}

// 設定の env はシェルの同じ名前の変数より強いが、消すことはできない。打ち消すものは空文字にする。
// シェルの認証情報は apiKeyHelper より優先して接続先へ送られ、エフォートの指定は起動の指定を
// 上書きする（docs/adr/model-endpoints.md）。
function endpointEnv(endpoint: EndpointSettings): Record<string, string> {
  const { model, effort } = endpoint;
  return {
    ANTHROPIC_BASE_URL: endpoint.url,
    ANTHROPIC_API_KEY: "",
    ANTHROPIC_AUTH_TOKEN: "",
    ANTHROPIC_CUSTOM_HEADERS: "",
    CLAUDE_CODE_EXTRA_BODY: "",
    CLAUDE_CODE_USE_BEDROCK: "",
    CLAUDE_CODE_USE_VERTEX: "",
    CLAUDE_CODE_USE_FOUNDRY: "",
    CLAUDE_CODE_USE_MANTLE: "",
    CLAUDE_CODE_USE_ANTHROPIC_AWS: "",
    CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD: "",
    // サブエージェントや裏の要求も、選んだモデル以外を頼まない。
    ANTHROPIC_MODEL: model,
    ANTHROPIC_DEFAULT_FABLE_MODEL: model,
    ANTHROPIC_DEFAULT_OPUS_MODEL: model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
    ANTHROPIC_SMALL_FAST_MODEL: model,
    CLAUDE_CODE_SUBAGENT_MODEL: model,
    CLAUDE_CODE_SUBAGENT_MODEL_FORCE: "1",
    CLAUDE_CODE_AUTO_MODE_MODEL: model,
    CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1",
    // unset はエフォートを送らない指定。指定を省くだけでは CLI の既定が送られる。
    CLAUDE_CODE_EFFORT_LEVEL: effort ?? "unset",
    CLAUDE_CODE_SUBAGENT_EFFORT: effort ?? "",
  };
}

// ヘッダの ${HERDR_PANE_ID} は、Claude が自分の環境変数から展開する。入口は呼び出し元をここから知る。
export function claudeMcpConfigJson(url: string): string {
  const headers = { "X-Hwc-Pane": "${HERDR_PANE_ID}" };
  return JSON.stringify({ mcpServers: { [HWC_MCP_SERVER]: { type: "http", url, headers } } });
}

// 入口を載せたアドレスへ、同じホストの Claude が届く URL。0.0.0.0 や :: は宛先にならない。
export function mcpEntranceUrl(hostname: string, port: number): string {
  const host =
    hostname === "0.0.0.0"
      ? "127.0.0.1"
      : hostname === "::"
        ? "[::1]"
        : hostname.includes(":")
          ? `[${hostname}]`
          : hostname;
  return `http://${host}:${port}/mcp`;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

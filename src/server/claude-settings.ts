import { chmod, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { McpServer } from "../shared/mcp";
import { sidecarRoot } from "./chat/claude-sidecar";
import { claudeLiveRoot } from "./chat/claude-live";
import { switchRoot } from "./chat/claude-switch";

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

// 設定画面の MCP の名前。サーバー名は、ツールの名前（mcp__<名前>__<ツール>）と許可ルールにも出る。
const MCP_NAME: McpServer = "hwc";

// 起動のたびに呼ぶ。内容が同じなら書かない。
// pluginDir はこのリポに同梱する mod。無ければ Claude は hook だけで起動する。
// mcpConfig は --mcp-config に渡す JSON。null なら MCP を差し込まない。
export type ClaudeLaunch = { settings: string; pluginDir: string | null; mcpConfig: string | null };

// 差し込む入口の URL。スイッチが有効で、待ち受けた後にだけ渡す。
export type ClaudeMcp = { url: string };

export async function ensureClaudeSettings(
  stateRoot: string,
  mcp: ClaudeMcp | null = null,
): Promise<ClaudeLaunch> {
  const path = join(stateRoot, "claude", "settings.json");
  const live = claudeLiveRoot(stateRoot);
  const content = claudeSettingsJson({
    runtime: process.execPath,
    script: join(import.meta.dir, "claude-hook.ts"),
    root: sidecarRoot(stateRoot),
    switches: switchRoot(stateRoot),
    live,
    mcp: mcp !== null,
  });
  const existing = await readFile(path, "utf8").catch(() => null);
  if (existing !== content) {
    await mkdir(join(stateRoot, "claude"), { recursive: true, mode: 0o700 });
    await writeFile(path, content, { mode: 0o600 });
  }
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

async function bundledModDir(): Promise<string | null> {
  const dir = join(import.meta.dir, "../../claude-mod");
  const info = await stat(dir).catch(() => null);
  return info?.isDirectory() === true ? dir : null;
}

export function claudeSettingsJson(props: {
  runtime: string;
  script: string;
  root: string;
  switches: string;
  live: string;
  mcp?: boolean;
}): string {
  // hook のコマンドはシェルが解釈する。パスに空白や記号があっても 1 語になるよう引用する。
  const command = [props.runtime, props.script, props.root, props.switches]
    .map(shellQuote)
    .join(" ");
  const entry = [{ hooks: [{ type: "command", command, timeout: 5 }] }];
  const hooks = Object.fromEntries(HOOK_EVENTS.map((event) => [event, entry]));
  // 承認は Web から答えられないので、hwc の MCP のツールは起動の設定で先に許可する。
  const permissions = props.mcp === true ? { allow: [`mcp__${MCP_NAME}`] } : undefined;
  const settings = { hooks, env: { HWC_CLAUDE_LIVE_DIR: props.live }, permissions };
  return `${JSON.stringify(settings, null, 2)}\n`;
}

// ヘッダの ${HERDR_PANE_ID} は、Claude が自分の環境変数から展開する。入口は呼び出し元をここから知る。
export function claudeMcpConfigJson(url: string): string {
  const headers = { "X-Hwc-Pane": "${HERDR_PANE_ID}" };
  return JSON.stringify({ mcpServers: { [MCP_NAME]: { type: "http", url, headers } } });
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

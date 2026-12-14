import {
  AGENT_KINDS,
  AGENT_LABELS,
  type AgentInstalls,
  type ChatAgentKind,
  type ModelLabels,
  modelLabel,
  supportsModelSelection,
} from "../../shared/agents";
import type { LaunchDefaults } from "../../shared/launch-defaults";
import { HWC_MCP_SERVER, type McpSettings } from "../../shared/mcp";
import { USAGE_AGENTS, type UsageProviders } from "../../shared/usage-providers";
import { connectionLabel, type ConnectionStatus } from "../connection";
import { isAgentInstalled, NOT_INSTALLED_LABEL } from "../launch-choice";
import { liveUpdateLabel, type LiveUpdateInterval } from "../live-update";
import { themeLabel, type ThemePreference } from "../theme";

// エージェントごとの画面。新しいペインの既定モデル・effort を持ち、その CLI が認識する
// グローバルスキルを読み取り専用で見せる（docs/adr/agent-launch.md、docs/adr/agent-skills.md）。
export type AgentCategoryId = `agent-${ChatAgentKind}`;

export type SettingsCategoryId =
  | "display"
  | "split"
  | "live"
  | "templates"
  | "notifications"
  | "usage"
  | "restart"
  | "mcp"
  | "roles"
  | "endpoints"
  | "prompts"
  | AgentCategoryId
  | "connection"
  | "build";

export type SettingsCategory = {
  id: SettingsCategoryId;
  label: string;
  group: "settings" | "agents" | "app";
};

export function agentOfCategory(id: SettingsCategoryId): ChatAgentKind | null {
  if (!id.startsWith("agent-")) return null;
  const agent = id.slice("agent-".length);
  return supportsModelSelection(agent) ? agent : null;
}

// 操作する設定と、状態を見るだけの項目を分ける。並びは変える頻度の高い順。エージェントは
// 作成ダイアログのカードと同じ順に並べる。
export const SETTINGS_CATEGORIES: readonly SettingsCategory[] = [
  { id: "display", label: "表示", group: "settings" },
  { id: "split", label: "ペイン分割", group: "settings" },
  { id: "live", label: "ライブ更新", group: "settings" },
  { id: "templates", label: "定型文", group: "settings" },
  { id: "notifications", label: "通知", group: "settings" },
  { id: "usage", label: "利用枠", group: "settings" },
  { id: "restart", label: "再起動", group: "settings" },
  { id: "mcp", label: "HWC MCP", group: "settings" },
  { id: "roles", label: "委譲ロール", group: "settings" },
  { id: "prompts", label: "システムプロンプト", group: "settings" },
  { id: "endpoints", label: "接続先", group: "settings" },
  ...AGENT_KINDS.filter(supportsModelSelection).map((agent): SettingsCategory => ({
    id: `agent-${agent}`,
    label: AGENT_LABELS[agent],
    group: "agents",
  })),
  { id: "connection", label: "接続", group: "app" },
  { id: "build", label: "バージョン", group: "app" },
];

export const SETTINGS_GROUP_LABELS: Record<
  Exclude<SettingsCategory["group"], "settings">,
  string
> = {
  agents: "エージェント",
  app: "アプリ",
};

export function settingsCategoryLabel(id: SettingsCategoryId): string {
  return SETTINGS_CATEGORIES.find((category) => category.id === id)?.label ?? "";
}

export type SettingsCategoryValues = {
  theme: ThemePreference;
  split: boolean | null;
  liveUpdate: LiveUpdateInterval;
  connection: ConnectionStatus;
  revision: string | null;
  templates: number | null;
  notifications: boolean | null;
  restart: boolean | null;
  mcp: McpSettings | null;
  delegateRoles: number | null;
  endpoints: number | null;
  // 起動ダイアログに並ぶ（スイッチ ON の）数と、一覧の全体の数。
  systemPrompts: { enabled: number; total: number } | null;
  usage: UsageProviders | null;
  launchDefaults: LaunchDefaults | null;
  // 読めていないときは null で、全エージェントを入っているものとして扱う。
  installs: AgentInstalls | null;
  modelLabels: ModelLabels | null;
};

// CLI の入っていないエージェントは、開いても候補を読めず、使える設定が無い。
export function settingsCategoryDisabled(
  id: SettingsCategoryId,
  values: SettingsCategoryValues,
): boolean {
  const agent = agentOfCategory(id);
  return agent !== null && !isAgentInstalled(values.installs, agent);
}

// オンかオフしかない行は、一覧では記号で出す。「オン」「オフ」は 1 文字違いで見分けにくい。
export function settingsCategoryToggle(
  id: SettingsCategoryId,
  values: SettingsCategoryValues,
): boolean | null {
  switch (id) {
    case "split":
      return values.split;
    case "notifications":
      return values.notifications;
    case "mcp":
      return values.mcp?.[HWC_MCP_SERVER] ?? null;
    default:
      return null;
  }
}

// 一覧の行に出す現在値。読めていない値は null にして、行には何も出さない。
// 詳細を開かなくても「いまどうなっているか」だけが分かればよく、内容は繰り返さない。
export function settingsCategoryValue(
  id: SettingsCategoryId,
  values: SettingsCategoryValues,
): string | null {
  const toggle = settingsCategoryToggle(id, values);
  if (toggle !== null) return toggle ? "オン" : "オフ";
  switch (id) {
    case "display":
      return themeLabel(values.theme);
    case "live":
      return liveUpdateLabel(values.liveUpdate);
    case "templates":
      return values.templates === null ? null : `${values.templates} 件`;
    case "usage":
      return values.usage === null
        ? null
        : `${USAGE_AGENTS.filter((agent) => values.usage?.[agent]).length} / ${USAGE_AGENTS.length}`;
    case "restart":
      return values.restart === null ? null : values.restart ? "設定済み" : "未設定";
    case "roles":
      return values.delegateRoles === null ? null : `${values.delegateRoles} 件`;
    case "endpoints":
      return values.endpoints === null ? null : `${values.endpoints} 件`;
    case "prompts":
      return values.systemPrompts === null
        ? null
        : `${values.systemPrompts.enabled} / ${values.systemPrompts.total} 件オン`;
    case "connection":
      return connectionLabel(values.connection);
    case "build":
      return values.revision;
    default: {
      const agent = agentOfCategory(id);
      if (agent !== null && !isAgentInstalled(values.installs, agent)) return NOT_INSTALLED_LABEL;
      if (agent === null || values.launchDefaults === null) return null;
      const saved = values.launchDefaults[agent];
      return saved === undefined ? "未設定" : modelLabel(agent, saved.model, values.modelLabels);
    }
  }
}

// 現在値の右に札で添える値。エージェントの行の effort だけが持つ。
export function settingsCategoryBadge(
  id: SettingsCategoryId,
  values: SettingsCategoryValues,
): string | null {
  const agent = agentOfCategory(id);
  if (agent === null || values.launchDefaults === null) return null;
  if (!isAgentInstalled(values.installs, agent)) return null;
  return values.launchDefaults[agent]?.effort ?? null;
}

import type { ConnectionStatus } from "../connection";
import type { ModelLabels } from "../../shared/agents";
import type { McpSettings } from "../../shared/mcp";
import type { UsageProviders } from "../../shared/usage-providers";
import {
  AgentGlyphIcon,
  AgentIcon,
  BellIcon,
  CheckIcon,
  ChevronRightIcon,
  ClockIcon,
  CommitIcon,
  LinkIcon,
  MinusIcon,
  PencilIcon,
  PlugIcon,
  SplitIcon,
  ReloadIcon,
  ServerIcon,
  TemplateIcon,
  ThemeIcon,
  UsageIcon,
} from "../icons";
import type { ThemePreference } from "../theme";
import type { LiveUpdateInterval } from "../live-update";
import {
  agentOfCategory,
  SETTINGS_CATEGORIES,
  SETTINGS_GROUP_LABELS,
  settingsCategoryBadge,
  settingsCategoryDisabled,
  settingsCategoryToggle,
  settingsCategoryValue,
  type SettingsCategory,
  type SettingsCategoryId,
  type SettingsCategoryValues,
} from "./categories";
import { useAgentInstalls } from "../launch-candidates";
import { useSettingsSummary } from "./use-summary";

type SettingsIndexProps = {
  theme: ThemePreference;
  split: boolean;
  liveUpdate: LiveUpdateInterval;
  usage: UsageProviders | null;
  mcp: McpSettings | null;
  connection: ConnectionStatus;
  revision: string | null;
  current: SettingsCategoryId | null;
  variant: "page" | "side";
  labels: ModelLabels | null;
  refreshKey: number;
  onOpen: (id: SettingsCategoryId) => void;
};

function CategoryIcon(props: { id: SettingsCategoryId }) {
  switch (props.id) {
    case "display":
      return <ThemeIcon size={20} />;
    case "split":
      return <SplitIcon size={20} />;
    case "live":
      return <ClockIcon size={20} />;
    case "templates":
      return <TemplateIcon size={20} />;
    case "notifications":
      return <BellIcon size={20} />;
    case "usage":
      return <UsageIcon size={20} />;
    case "restart":
      return <ReloadIcon size={20} />;
    case "mcp":
      return <PlugIcon size={20} />;
    case "roles":
      return <AgentIcon size={20} />;
    case "prompts":
      return <PencilIcon size={20} />;
    case "endpoints":
      return <ServerIcon size={20} />;
    case "connection":
      return <LinkIcon size={20} />;
    case "build":
      return <CommitIcon size={20} />;
    default:
      return <AgentGlyphIcon agent={agentOfCategory(props.id)} size={20} />;
  }
}

function CategoryRow(props: {
  category: SettingsCategory;
  value: string | null;
  badge: string | null;
  toggle: boolean | null;
  status: string | null;
  current: boolean;
  disabled: boolean;
  onOpen: () => void;
}) {
  const agent = agentOfCategory(props.category.id);

  return (
    <button
      type="button"
      class="hwc-settings-nav"
      aria-current={props.current ? "true" : undefined}
      disabled={props.disabled}
      onClick={props.onOpen}
    >
      <span class="hwc-settings-nav-icon" data-agent={agent ?? undefined}>
        <CategoryIcon id={props.category.id} />
      </span>
      <span class="hwc-settings-nav-label">{props.category.label}</span>
      {props.value === null ? null : props.toggle !== null ? (
        <span class="hwc-settings-nav-toggle" data-on={props.toggle}>
          {props.toggle ? <CheckIcon size={20} /> : <MinusIcon size={20} />}
          <span class="hwc-visually-hidden">{props.value}</span>
        </span>
      ) : (
        <span class="hwc-settings-nav-end">
          <span class="hwc-settings-nav-value" data-status={props.status ?? undefined}>
            {props.value}
          </span>
          {props.badge === null ? null : <span class="hwc-effort-badge">{props.badge}</span>}
        </span>
      )}
      <ChevronRightIcon size={16} />
    </button>
  );
}

// 設定の入口。行に現在値を出し、開かなくても状態が分かるようにする。
export function SettingsIndex(props: SettingsIndexProps) {
  const summary = useSettingsSummary(props.refreshKey);
  // 値の引き直し（refreshKey）には乗せず、一覧を開いたときに 1 回だけ読む。引き直しに乗せると、
  // 取得中の扱いが「前回の値を残す」か「全部使える」のどちらかになり、後者は広い画面で
  // カテゴリを移るたびに行が一瞬有効に戻る。
  const installs = useAgentInstalls();
  const values: SettingsCategoryValues = {
    theme: props.theme,
    split: props.split,
    liveUpdate: props.liveUpdate,
    connection: props.connection,
    revision: props.revision,
    templates: summary.templates,
    notifications: summary.notifications,
    restart: summary.restart,
    mcp: props.mcp,
    delegateRoles: summary.delegateRoles,
    endpoints: summary.endpoints,
    systemPrompts: summary.systemPrompts,
    usage: props.usage,
    launchDefaults: summary.launchDefaults,
    installs,
    modelLabels: props.labels,
  };

  const rows = (group: SettingsCategory["group"]) =>
    SETTINGS_CATEGORIES.filter((category) => category.group === group).map((category) => (
      <CategoryRow
        key={category.id}
        category={category}
        value={settingsCategoryValue(category.id, values)}
        badge={settingsCategoryBadge(category.id, values)}
        toggle={settingsCategoryToggle(category.id, values)}
        status={props.variant === "page" && category.id === "connection" ? props.connection : null}
        current={props.current === category.id}
        disabled={settingsCategoryDisabled(category.id, values)}
        onOpen={() => props.onOpen(category.id)}
      />
    ));

  // 見出しは上部バーが持つ。左の列は行だけで始め、グループの切れ目だけをラベルで示す。
  if (props.variant === "side") {
    return (
      <nav class="hwc-settings-side" aria-label="設定のカテゴリ">
        {rows("settings")}
        <p class="hwc-settings-group-label">{SETTINGS_GROUP_LABELS.agents}</p>
        {rows("agents")}
        <p class="hwc-settings-group-label">{SETTINGS_GROUP_LABELS.app}</p>
        {rows("app")}
      </nav>
    );
  }

  return (
    <div class="hwc-settings hwc-settings-index">
      <section>
        <div class="hwc-setting-group">{rows("settings")}</div>
      </section>
      <section>
        <p class="hwc-settings-group-label">{SETTINGS_GROUP_LABELS.agents}</p>
        <div class="hwc-setting-group">{rows("agents")}</div>
      </section>
      <section>
        <p class="hwc-settings-group-label">{SETTINGS_GROUP_LABELS.app}</p>
        <div class="hwc-setting-group">{rows("app")}</div>
      </section>
    </div>
  );
}

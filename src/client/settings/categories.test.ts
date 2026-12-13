import { expect, test } from "bun:test";
import {
  agentOfCategory,
  SETTINGS_CATEGORIES,
  settingsCategoryBadge,
  settingsCategoryDisabled,
  settingsCategoryLabel,
  settingsCategoryToggle,
  settingsCategoryValue,
} from "./categories";

const loaded = {
  theme: "system" as const,
  split: true,
  liveUpdate: "3s" as const,
  connection: "live" as const,
  revision: "abc1234",
  templates: 3,
  notifications: true,
  restart: true,
  mcp: { hwc: false },
  delegateRoles: 3,
  endpoints: 2,
  systemPrompts: { enabled: 2, total: 3 },
  usage: { claude: true, codex: false, opencode: true, agy: true },
  modelLabels: null,
  installs: null,
  launchDefaults: {
    claude: { model: { provider: "claude", id: "sonnet" }, effort: "high" },
    pi: { model: { provider: "example", id: "beam-small" }, effort: "low" },
    opencode: { model: { provider: "example", id: "@demo/beam-small" }, effort: null },
  },
};

test("each row shows the current value without opening the screen", () => {
  expect(settingsCategoryValue("display", loaded)).toBe("システム");
  expect(settingsCategoryValue("display", { ...loaded, theme: "nord" })).toBe("Nord");
  expect(settingsCategoryValue("split", loaded)).toBe("オン");
  expect(settingsCategoryValue("split", { ...loaded, split: false })).toBe("オフ");
  expect(settingsCategoryValue("live", loaded)).toBe("3 秒");
  expect(settingsCategoryValue("live", { ...loaded, liveUpdate: "off" })).toBe("オフ");
  expect(settingsCategoryValue("templates", loaded)).toBe("3 件");
  expect(settingsCategoryValue("notifications", loaded)).toBe("オン");
  expect(settingsCategoryValue("notifications", { ...loaded, notifications: false })).toBe("オフ");
  expect(settingsCategoryValue("usage", loaded)).toBe("3 / 4");
  expect(settingsCategoryValue("usage", { ...loaded, usage: null })).toBeNull();
  expect(settingsCategoryValue("restart", loaded)).toBe("設定済み");
  expect(settingsCategoryValue("restart", { ...loaded, restart: false })).toBe("未設定");
  expect(settingsCategoryValue("mcp", loaded)).toBe("オフ");
  expect(settingsCategoryValue("mcp", { ...loaded, mcp: { hwc: true } })).toBe("オン");
  expect(settingsCategoryValue("roles", loaded)).toBe("3 件");
  expect(settingsCategoryValue("endpoints", loaded)).toBe("2 件");
  expect(settingsCategoryValue("prompts", loaded)).toBe("2 / 3 件オン");
  expect(settingsCategoryValue("connection", loaded)).toBe("接続済み");
  expect(settingsCategoryValue("connection", { ...loaded, connection: "unavailable" })).toBe(
    "Herdr 未接続",
  );
  expect(settingsCategoryValue("build", loaded)).toBe("abc1234");
});

test("only the rows that are either on or off are drawn as a mark", () => {
  const toggles = SETTINGS_CATEGORIES.filter(
    ({ id }) => settingsCategoryToggle(id, loaded) !== null,
  );
  expect(toggles.map(({ id }) => id)).toEqual(["split", "notifications", "mcp"]);
  expect(settingsCategoryToggle("mcp", loaded)).toBe(false);
  expect(settingsCategoryToggle("notifications", loaded)).toBe(true);
  expect(settingsCategoryToggle("notifications", { ...loaded, notifications: null })).toBeNull();
});

test("each agent row shows its default model, with the effort as a separate badge", () => {
  expect(settingsCategoryValue("agent-claude", loaded)).toBe("Sonnet");
  expect(
    settingsCategoryValue("agent-claude", {
      ...loaded,
      modelLabels: { "claude/sonnet": "Sonnet 5.5" },
    }),
  ).toBe("Sonnet 5.5");
  expect(settingsCategoryBadge("agent-claude", loaded)).toBe("high");
  // effort に対応しないモデルは、モデルだけを出す。
  expect(settingsCategoryValue("agent-opencode", loaded)).toBe("@demo/beam-small");
  expect(settingsCategoryBadge("agent-opencode", loaded)).toBeNull();
  expect(settingsCategoryValue("agent-codex", loaded)).toBe("未設定");
  expect(settingsCategoryBadge("agent-codex", loaded)).toBeNull();
});

test("only Pi keeps the provider, since the row already names the other agents", () => {
  expect(settingsCategoryValue("agent-pi", loaded)).toBe("example/beam-small");
  expect(settingsCategoryBadge("agent-pi", loaded)).toBe("low");
});

test("a value that has not loaded stays empty instead of guessing", () => {
  expect(settingsCategoryValue("split", { ...loaded, split: null })).toBeNull();
  expect(settingsCategoryValue("templates", { ...loaded, templates: null })).toBeNull();
  expect(settingsCategoryValue("notifications", { ...loaded, notifications: null })).toBeNull();
  expect(settingsCategoryValue("restart", { ...loaded, restart: null })).toBeNull();
  expect(settingsCategoryValue("mcp", { ...loaded, mcp: null })).toBeNull();
  expect(settingsCategoryValue("roles", { ...loaded, delegateRoles: null })).toBeNull();
  expect(settingsCategoryValue("prompts", { ...loaded, systemPrompts: null })).toBeNull();
  expect(settingsCategoryValue("build", { ...loaded, revision: null })).toBeNull();
  expect(settingsCategoryValue("agent-pi", { ...loaded, launchDefaults: null })).toBeNull();
  expect(settingsCategoryBadge("agent-pi", { ...loaded, launchDefaults: null })).toBeNull();
});

test("rows other than the agents have no badge", () => {
  expect(settingsCategoryBadge("display", loaded)).toBeNull();
  expect(settingsCategoryBadge("build", loaded)).toBeNull();
});

test("rows are split into the settings you change, the agents, and the app state you read", () => {
  expect(SETTINGS_CATEGORIES.map((category) => category.id)).toEqual([
    "display",
    "split",
    "live",
    "templates",
    "notifications",
    "usage",
    "restart",
    "mcp",
    "roles",
    "prompts",
    "endpoints",
    "agent-claude",
    "agent-codex",
    "agent-agy",
    "agent-opencode",
    "agent-pi",
    "connection",
    "build",
  ]);
  expect(SETTINGS_CATEGORIES.filter((category) => category.group === "settings")).toHaveLength(11);
  expect(SETTINGS_CATEGORIES.filter((category) => category.group === "agents")).toHaveLength(5);
  expect(SETTINGS_CATEGORIES.filter((category) => category.group === "app")).toHaveLength(2);
});

test("an agent row opens that agent's screen", () => {
  expect(agentOfCategory("agent-claude")).toBe("claude");
  expect(agentOfCategory("templates")).toBeNull();
});

test("the screen title uses the row label", () => {
  expect(settingsCategoryLabel("split")).toBe("ペイン分割");
  expect(settingsCategoryLabel("live")).toBe("ライブ更新");
  expect(settingsCategoryLabel("mcp")).toBe("HWC MCP");
  expect(settingsCategoryLabel("templates")).toBe("定型文");
  expect(settingsCategoryLabel("build")).toBe("バージョン");
  expect(settingsCategoryLabel("agent-opencode")).toBe("OpenCode");
});

test("an agent whose CLI is not installed is marked 未導入 and cannot be opened", () => {
  const installs = { pi: true, claude: false, codex: true, opencode: true, agy: true };
  const values = { ...loaded, installs };

  expect(settingsCategoryValue("agent-claude", values)).toBe("未導入");
  // 保存済みの既定があっても、入っていない間は値も effort も出さない。
  expect(settingsCategoryBadge("agent-claude", values)).toBeNull();
  expect(settingsCategoryDisabled("agent-claude", values)).toBe(true);

  expect(settingsCategoryValue("agent-pi", values)).toBe("example/beam-small");
  expect(settingsCategoryDisabled("agent-pi", values)).toBe(false);
});

test("rows other than agents are never disabled by the install state", () => {
  const none = { pi: false, claude: false, codex: false, opencode: false, agy: false };
  for (const category of SETTINGS_CATEGORIES.filter(({ group }) => group !== "agents")) {
    expect(settingsCategoryDisabled(category.id, { ...loaded, installs: none })).toBe(false);
  }
});

test("when the install state could not be read, every agent row stays usable", () => {
  for (const category of SETTINGS_CATEGORIES) {
    expect(settingsCategoryDisabled(category.id, loaded)).toBe(false);
  }
  expect(settingsCategoryValue("agent-codex", loaded)).toBe("未設定");
});

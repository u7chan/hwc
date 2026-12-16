import type { AgentSkills } from "../../shared/agent-skills";
import {
  AGENT_KINDS,
  type AgentInstalls,
  type AgentModel,
  type ChatAgentKind,
  type ModelLabels,
  type SkillAgentKind,
  isAgentEffort,
  isAgentModel,
} from "../../shared/agents";
import { type DelegateRole, parseRoles } from "../../shared/delegate-roles";
import { type EndpointInput, type EndpointView, parseEndpointViews } from "../../shared/endpoints";
import { parseSystemPromptList, type SystemPromptList } from "../../shared/system-prompts";
import {
  type LaunchDefault,
  type LaunchDefaults,
  parseLaunchDefaults,
} from "../../shared/launch-defaults";
import { isAllowedModelKey, parseAllowedModels } from "../../shared/model-allowlist";
import {
  type NotificationScope,
  type NotificationView,
  parseNotificationView,
} from "../../shared/notifications";
import type { McpCallEntry, McpServer, McpTools } from "../../shared/mcp";
import { parseRestartSettings, type RestartSettings } from "../../shared/restart";
import { parseTemplates, type Template } from "../../shared/templates";
import type { UsageRefreshMode } from "../../shared/usage";
import type { UsageAgent } from "../../shared/usage-providers";
import { asRecord, type BodyResponse, client, paneParam, toErrorText, withJson } from "../api";

// 画面が使うのは provider・id と無料の印だけ。ほかのフィールドは BFF から漏らさない。
export function toAgentModels(value: unknown): AgentModel[] | null {
  if (typeof value !== "object" || value === null) return null;
  const models = (value as { models?: unknown }).models;
  if (!Array.isArray(models) || !models.every(isAgentModel)) return null;
  return models.map(({ provider, id, free }) =>
    free === true ? { provider, id, free } : { provider, id },
  );
}

export type AgentModelsRead = AgentModel[] | "opencode_not_running" | null;

export function agentModelsOutcome(status: number, value: unknown): AgentModelsRead {
  if (
    status === 502 &&
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    value.error === "opencode_not_running"
  )
    return "opencode_not_running";
  return status >= 200 && status < 300 ? toAgentModels(value) : null;
}

export function toModelLabels(value: unknown): ModelLabels | null {
  if (typeof value !== "object" || value === null) return null;
  const labels = (value as { labels?: unknown }).labels;
  if (labels === null) return null;
  if (typeof labels !== "object" || Array.isArray(labels)) return null;
  const parsed: ModelLabels = {};
  for (const [key, label] of Object.entries(labels)) {
    if (key !== "" && typeof label === "string" && label !== "") parsed[key] = label;
  }
  return parsed;
}

// Claude の alias を表示名に解決する。候補とは別の口なので、読めなくても選べる。
export async function readModelLabels(signal: AbortSignal): Promise<ModelLabels | null> {
  try {
    const init = { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) };
    const response = await client.api["model-labels"].$get(
      { query: { agent: "claude" } },
      { init },
    );
    return response.status === 200 ? toModelLabels(await response.json()) : null;
  } catch {
    return null;
  }
}

// paneId が null のときは設定画面の候補で、BFF がホームディレクトリで読む。
export async function readAgentModels(
  paneId: string | null,
  agent: ChatAgentKind,
  signal: AbortSignal,
  refresh = false,
): Promise<AgentModelsRead> {
  try {
    const init = { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) };
    const query = { query: { agent, ...(refresh ? { refresh: "1" } : {}) } };
    const response =
      paneId === null
        ? await client.api.models.$get(query, { init })
        : await client.api.panes[":id"].models.$get({ ...paneParam(paneId), ...query }, { init });
    return agentModelsOutcome(response.status, await response.json());
  } catch {
    return null;
  }
}

export function toAgentEfforts(value: unknown): string[] | null {
  if (typeof value !== "object" || value === null) return null;
  const efforts = (value as { efforts?: unknown }).efforts;
  if (!Array.isArray(efforts) || !efforts.every(isAgentEffort)) return null;
  return [...new Set(efforts)];
}

export async function readAgentEfforts(
  paneId: string | null,
  agent: ChatAgentKind,
  model: AgentModel,
  signal: AbortSignal,
  refresh = false,
): Promise<string[] | null> {
  try {
    const init = { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) };
    const query = {
      query: {
        agent,
        provider: model.provider,
        model: model.id,
        ...(refresh ? { refresh: "1" } : {}),
      },
    };
    const response =
      paneId === null
        ? await client.api.efforts.$get(query, { init })
        : await client.api.panes[":id"].efforts.$get({ ...paneParam(paneId), ...query }, { init });
    if (!response.ok) return null;
    return toAgentEfforts(await response.json());
  } catch {
    return null;
  }
}

export function toAgentInstalls(value: unknown): AgentInstalls | null {
  if (typeof value !== "object" || value === null) return null;
  const installs = (value as { installs?: unknown }).installs;
  if (typeof installs !== "object" || installs === null) return null;
  const record = installs as Record<string, unknown>;
  if (!AGENT_KINDS.every((kind) => typeof record[kind] === "boolean")) return null;
  return Object.fromEntries(AGENT_KINDS.map((kind) => [kind, record[kind]])) as AgentInstalls;
}

// 読めなかったときは null。呼び出し側は全エージェントを使えるものとして扱う（検出の失敗で
// 使えるはずの CLI を塞がない）。
export async function readAgentInstalls(signal: AbortSignal): Promise<AgentInstalls | null> {
  try {
    const response = await client.api.agents.$get(
      {},
      { init: { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) } },
    );
    if (!response.ok) return null;
    return toAgentInstalls(await response.json());
  } catch {
    return null;
  }
}

export function toLaunchDefaults(value: unknown): LaunchDefaults | null {
  if (typeof value !== "object" || value === null) return null;
  const defaults = (value as { defaults?: unknown }).defaults;
  if (typeof defaults !== "object" || defaults === null || Array.isArray(defaults)) return null;
  return parseLaunchDefaults(defaults);
}

// 読めなかったときは null。作成ダイアログは既定なしとして開く。
export async function readLaunchDefaults(signal: AbortSignal): Promise<LaunchDefaults | null> {
  try {
    const response = await client.api["launch-defaults"].$get(
      {},
      { init: { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) } },
    );
    if (!response.ok) return null;
    return toLaunchDefaults(await response.json());
  } catch {
    return null;
  }
}

export type LaunchDefaultSaveResult = { ok: true; defaults: LaunchDefaults } | { ok: false };

// 一覧に出すモデルの設定。models は絞る前の候補で、読めなかったときは null
// （空の候補と区別する）。usedBy は非表示にすると起動できなくなる設定の名前。
export type ModelAllowlistView = {
  models: AgentModel[] | null;
  allowed: string[] | null;
  usedBy: Record<string, string[]>;
};

export function toModelAllowlistView(value: unknown): ModelAllowlistView | null {
  const record = asRecord(value);
  if (record === null) return null;
  const rawModels = record.models;
  if (rawModels !== null && !(Array.isArray(rawModels) && rawModels.every(isAgentModel)))
    return null;
  let allowed: string[] | null;
  if (record.allowed === null) allowed = null;
  else {
    const parsed = parseAllowedModels(record.allowed);
    if (parsed === null) return null;
    allowed = parsed;
  }
  const usedBy: Record<string, string[]> = {};
  for (const [key, users] of Object.entries(asRecord(record.usedBy) ?? {})) {
    if (
      isAllowedModelKey(key) &&
      Array.isArray(users) &&
      users.every((user) => typeof user === "string")
    )
      usedBy[key] = users;
  }
  return {
    models: rawModels === null ? null : rawModels.map(({ provider, id }) => ({ provider, id })),
    allowed,
    usedBy,
  };
}

// 読めなかったときは null。設定画面は「絞れていない」と取り違えないよう、編集を閉じる。
export async function readModelAllowlist(
  agent: ChatAgentKind,
  signal: AbortSignal,
): Promise<ModelAllowlistView | null> {
  try {
    const response = await client.api["model-allowlist"].$get(
      { query: { agent } },
      { init: { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) } },
    );
    if (!response.ok) return null;
    return toModelAllowlistView(await response.json());
  } catch {
    return null;
  }
}

export type ModelAllowlistSaveResult = { ok: true; allowed: string[] | null } | { ok: false };

// allowed が null なら、そのエージェントの制限を外す。
export async function saveModelAllowlist(
  agent: ChatAgentKind,
  allowed: string[] | null,
): Promise<ModelAllowlistSaveResult> {
  try {
    const response = await client.api["model-allowlist"].$put({ json: { agent, allowed } });
    if (!response.ok) return { ok: false };
    const value = asRecord(await response.json())?.allowed;
    if (value === null) return { ok: true, allowed: null };
    const parsed = parseAllowedModels(value);
    return parsed === null ? { ok: false } : { ok: true, allowed: parsed };
  } catch {
    return { ok: false };
  }
}

// その CLI がグローバルに認識するスキル。読めなかったときは null（保存値ではなく、毎回読む）。
export async function readAgentSkills(
  agent: SkillAgentKind,
  signal: AbortSignal,
): Promise<AgentSkills | null> {
  try {
    const response = await client.api.agents[":agent"].skills.$get(
      { param: { agent } },
      { init: { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) } },
    );
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

// value が null なら、そのエージェントの既定を解除する。
export async function saveLaunchDefault(
  agent: ChatAgentKind,
  value: LaunchDefault | null,
): Promise<LaunchDefaultSaveResult> {
  try {
    const response = await client.api["launch-defaults"].$put({ json: { agent, value } });
    if (!response.ok) return { ok: false };
    const defaults = toLaunchDefaults(await response.json());
    return defaults === null ? { ok: false } : { ok: true, defaults };
  } catch {
    return { ok: false };
  }
}

export type NotificationSaveResult =
  | { ok: true; view: NotificationView }
  | { ok: false; error: string | null };

// テスト送信は BFF が Discord の応答を待つ。BFF に届かないときにボタンが送信中のまま
// 残らないよう、外側にもう少し長い期限を置く。
export const TEST_NOTIFICATION_TIMEOUT_MS = 15_000;

async function toSaveResult(response: BodyResponse): Promise<NotificationSaveResult> {
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const view = parseNotificationView(body);
    return view === null ? { ok: false, error: null } : { ok: true, view };
  }
  return { ok: false, error: toErrorText(body, null) };
}

export async function fetchNotifications(signal?: AbortSignal): Promise<NotificationView> {
  const response = await client.api.notifications.$get({}, { init: { signal } });
  if (!response.ok) throw new Error(`notifications: ${response.status}`);
  const view = parseNotificationView(await response.json().catch(() => null));
  if (view === null) throw new Error("notifications: unexpected body");
  return view;
}

export async function saveNotificationSettings(input: {
  enabled: boolean;
  scope: NotificationScope;
}): Promise<NotificationSaveResult> {
  try {
    const response = await client.api.notifications.$put({ json: input });
    return await toSaveResult(response);
  } catch {
    return { ok: false, error: null };
  }
}

export async function saveDiscordWebhook(url: string): Promise<NotificationSaveResult> {
  try {
    const response = await client.api.notifications.discord.$put({ json: { url } });
    return await toSaveResult(response);
  } catch {
    return { ok: false, error: null };
  }
}

export async function removeDiscordWebhook(): Promise<NotificationSaveResult> {
  try {
    const response = await client.api.notifications.discord.$delete({});
    return await toSaveResult(response);
  } catch {
    return { ok: false, error: null };
  }
}

export type NotificationTestResult = { ok: true } | { ok: false; error: string };

// 状態ではなく BFF が返す error コードで文言を決める。BFF の 404 と Discord の 404 は
// 別物で、ここではどちらもコードに畳まれている。
export async function testDiscordWebhook(): Promise<NotificationTestResult> {
  try {
    // body は読まれないが、415 を避けて application/json を付ける。
    const response = await client.api.notifications.discord.test.$post(
      {},
      {
        headers: { "content-type": "application/json" },
        init: { signal: AbortSignal.timeout(TEST_NOTIFICATION_TIMEOUT_MS) },
      },
    );
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) return { ok: true };
    return { ok: false, error: toErrorText(body, "unknown") };
  } catch {
    // 期限切れと接続失敗はクライアント側でしか分からない。文言はコードで選ぶ。
    return { ok: false, error: "unreachable" };
  }
}

export async function fetchRestartSettings(signal?: AbortSignal): Promise<RestartSettings> {
  const response = await client.api.restart.$get({}, { init: { signal } });
  if (!response.ok) throw new Error(`restart: ${response.status}`);
  return parseRestartSettings(await response.json().catch(() => null));
}

export type RestartSaveResult =
  | { ok: true; view: RestartSettings }
  | { ok: false; error: string | null };

export async function saveRestartSettings(input: {
  command: string | null;
  afterPull: boolean;
}): Promise<RestartSaveResult> {
  try {
    const response = await client.api.restart.$put({ json: input });
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) return { ok: true, view: parseRestartSettings(body) };
    return { ok: false, error: toErrorText(body, null) };
  } catch {
    return { ok: false, error: null };
  }
}

export type RunRestartResult = "started" | "not_configured" | "not_executable" | "unreachable";

// 起動したかどうかだけを返す。コマンドが HWC を再起動する構成なら、この応答の直後に
// 接続が切れ、ページは自動で読み直される。
export async function runRestart(): Promise<RunRestartResult> {
  try {
    // body は読まれないが、BFF は application/json 以外を 415 で弾く。
    const response = await client.api.restart.$post({ json: {} });
    if (response.ok) return "started";
    const error = toErrorText(await response.json().catch(() => null), null);
    if (error === "command_not_configured") return "not_configured";
    if (error === "command_not_executable") return "not_executable";
    return "unreachable";
  } catch {
    return "unreachable";
  }
}

// 応答は状態ではなく、新しい設定は SSE で届く。
export async function saveMcpSetting(server: McpServer, enabled: boolean): Promise<boolean> {
  try {
    const response = await client.api.mcp.$put({ json: { server, enabled } });
    return response.ok;
  } catch {
    return false;
  }
}

// MCP ごとのツール。読めなかったときは null（設定ではなく定義なので、毎回読む）。
export async function readMcpTools(signal: AbortSignal): Promise<McpTools | null> {
  try {
    const response = await client.api.mcp.tools.$get(
      {},
      { init: { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) } },
    );
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

// 呼び出しの記録も、開いたときに読む（docs/adr/mcp-server.md）。
export async function readMcpCalls(signal: AbortSignal): Promise<McpCallEntry[] | null> {
  try {
    const response = await client.api.mcp.calls.$get(
      {},
      { init: { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) } },
    );
    if (!response.ok) return null;
    const body = (await response.json()) as { calls?: unknown };
    return Array.isArray(body.calls) ? (body.calls as McpCallEntry[]) : null;
  } catch {
    return null;
  }
}

export async function fetchTemplates(signal?: AbortSignal): Promise<Template[] | null> {
  try {
    const response = await client.api.templates.$get({}, { init: { signal } });
    if (!response.ok) return null;
    const body = (await response.json()) as { templates?: unknown };
    return parseTemplates(body.templates);
  } catch {
    return null;
  }
}

export type TemplateSaveResult =
  | { ok: true; templates: Template[] }
  | { ok: false; error: string | null };

export async function saveTemplates(templates: Template[]): Promise<TemplateSaveResult> {
  try {
    const response = await client.api.templates.$put({ json: { templates } });
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) {
      const parsed =
        typeof body === "object" && body !== null
          ? parseTemplates((body as { templates?: unknown }).templates)
          : null;
      return parsed === null ? { ok: false, error: null } : { ok: true, templates: parsed };
    }
    return { ok: false, error: toErrorText(body, null) };
  } catch {
    return { ok: false, error: null };
  }
}

export async function fetchDelegateRoles(signal?: AbortSignal): Promise<DelegateRole[] | null> {
  try {
    const response = await client.api["delegate-roles"].$get({}, { init: { signal } });
    if (!response.ok) return null;
    const body = (await response.json()) as { roles?: unknown };
    return parseRoles(body.roles);
  } catch {
    return null;
  }
}

export type DelegateRolesSaveResult =
  | { ok: true; roles: DelegateRole[] }
  | { ok: false; error: string | null };

export async function saveDelegateRoles(roles: DelegateRole[]): Promise<DelegateRolesSaveResult> {
  try {
    const response = await client.api["delegate-roles"].$put({ json: { roles } });
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) {
      const parsed =
        typeof body === "object" && body !== null
          ? parseRoles((body as { roles?: unknown }).roles)
          : null;
      return parsed === null ? { ok: false, error: null } : { ok: true, roles: parsed };
    }
    return { ok: false, error: toErrorText(body, null) };
  } catch {
    return { ok: false, error: null };
  }
}

export async function fetchEndpoints(signal?: AbortSignal): Promise<EndpointView[] | null> {
  try {
    const response = await client.api.endpoints.$get({}, { init: { signal } });
    return response.ok ? parseEndpointViews(await response.json()) : null;
  } catch {
    return null;
  }
}

export type EndpointSaveResult =
  | { ok: true; endpoints: EndpointView[] }
  | { ok: false; error: string | null };

async function toEndpointSaveResult(
  request: () => Promise<BodyResponse>,
): Promise<EndpointSaveResult> {
  try {
    const response = await request();
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) return { ok: false, error: toErrorText(body, null) };
    const endpoints = parseEndpointViews(body);
    return endpoints === null ? { ok: false, error: null } : { ok: true, endpoints };
  } catch {
    return { ok: false, error: null };
  }
}

// id が null なら追加する。
export function saveEndpoint(id: string | null, input: EndpointInput): Promise<EndpointSaveResult> {
  return toEndpointSaveResult(() =>
    id === null
      ? client.api.endpoints.$post({ json: input })
      : client.api.endpoints[":id"].$put(withJson({ param: { id } }, input)),
  );
}

export function removeEndpoint(id: string): Promise<EndpointSaveResult> {
  return toEndpointSaveResult(() => client.api.endpoints[":id"].$delete({ param: { id } }));
}

export async function fetchSystemPrompts(signal?: AbortSignal): Promise<SystemPromptList | null> {
  try {
    const response = await client.api["system-prompts"].$get({}, { init: { signal } });
    if (!response.ok) return null;
    return parseSystemPromptList(await response.json());
  } catch {
    return null;
  }
}

export type SystemPromptsSaveResult =
  | { ok: true; list: SystemPromptList }
  | { ok: false; error: string | null };

export async function saveSystemPrompts(list: SystemPromptList): Promise<SystemPromptsSaveResult> {
  try {
    const response = await client.api["system-prompts"].$put({ json: list });
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) {
      const parsed = parseSystemPromptList(body);
      return parsed === null ? { ok: false, error: null } : { ok: true, list: parsed };
    }
    return { ok: false, error: toErrorText(body, null) };
  } catch {
    return { ok: false, error: null };
  }
}

// 応答は状態ではない。新しい設定は SSE で届くので、ここでは成否だけを見る
// （docs/adr/bff-client-transport.md）。
export async function saveUsageProvider(agent: UsageAgent, enabled: boolean): Promise<boolean> {
  try {
    const response = await client.api["usage-providers"].$put({ json: { agent, enabled } });
    return response.ok;
  } catch {
    return false;
  }
}

// 取得の依頼を送るだけ。応答は状態ではなく、値は SSE で届く。間隔内なら BFF が何もしない。
// 失敗は握る。取れなくても、今の値が出続けるだけで、画面から直せることが無い。
export async function requestUsageRefresh(mode: UsageRefreshMode): Promise<void> {
  try {
    await client.api.usage.refresh.$post({ json: { mode } });
  } catch {
    // 次の契機でもう一度頼む。
  }
}

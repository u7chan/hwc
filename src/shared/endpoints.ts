import { isAgentModel } from "./agents";
import { characterCount } from "./templates";

// Claude Code を Claude 以外の API で起動するための接続先。BFF が正で、キーは暗号化して持ち、
// 画面へは末尾だけを返す（docs/adr/model-endpoints.md）。

export const ENDPOINT_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

export type EndpointEffort = (typeof ENDPOINT_EFFORTS)[number];

// efforts が空のモデルは、エフォートに対応しない。並びは ENDPOINT_EFFORTS の順。
export type EndpointModel = { id: string; efforts: EndpointEffort[] };

export type Endpoint = { id: string; name: string; url: string; models: EndpointModel[] };

// keyHint はキーの末尾。null は、保存したキーを読めず、入れ直しが要る。
export type EndpointView = Endpoint & { keyHint: string | null };

// key が null なら、保存済みのキーを使い続ける。
export type EndpointInput = Omit<Endpoint, "id"> & { key: string | null };

export const MAX_ENDPOINTS = 10;
export const MAX_ENDPOINT_NAME_LENGTH = 30;
export const MAX_ENDPOINT_MODELS = 20;
export const MAX_ENDPOINT_URL_LENGTH = 512;
export const MIN_API_KEY_LENGTH = 8;
export const MAX_API_KEY_LENGTH = 1024;

export const OPENCODE_GO_URL = "https://opencode.ai/inference/go";

export function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "::1" ||
    hostname === "[::1]" ||
    /^127(\.\d{1,3}){3}$/.test(hostname)
  );
}

// 平文の http は、同じ機器の中だけに許す。ほかの宛先では、キーと会話がそのまま経路に流れる。
export function normalizeEndpointUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (raw === "" || raw.length > MAX_ENDPOINT_URL_LENGTH) return null;
  if (/[\s?#@\\]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const secure =
    url.protocol === "https:" || (url.protocol === "http:" && isLoopbackHost(url.hostname));
  if (!secure || url.username !== "" || url.password !== "") return null;
  const normalized = `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  // 保存するのは変換後の形。非 ASCII はパーセント表記で伸びるので、超えたまま保存すると次に読めない。
  return normalized.length > MAX_ENDPOINT_URL_LENGTH ? null : normalized;
}

// 利用枠の取得も同じキーを使うので、OpenCode Go の接続先は 1 つだけにする。
export function isOpencodeGoUrl(url: string): boolean {
  return url === OPENCODE_GO_URL || url.startsWith(`${OPENCODE_GO_URL}/`);
}

// ヘッダーにそのまま載るので、空白や制御文字を含むものは受けない。
export function normalizeApiKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const key = value.trim();
  if (key.length < MIN_API_KEY_LENGTH || key.length > MAX_API_KEY_LENGTH) return null;
  return /^[\x21-\x7e]+$/.test(key) ? key : null;
}

export function apiKeyHint(key: string): string {
  return `…${key.slice(-4)}`;
}

function normalizeName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/\s+/g, " ");
  if (name === "" || characterCount(name) > MAX_ENDPOINT_NAME_LENGTH) return null;
  return /\p{Cc}/u.test(name) ? null : name;
}

function isEndpointEffort(value: unknown): value is EndpointEffort {
  return (ENDPOINT_EFFORTS as readonly unknown[]).includes(value);
}

function parseModel(value: unknown): EndpointModel | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { id, efforts } = value as { id?: unknown; efforts?: unknown };
  // 起動の --model に渡すので、モデル id の規則はほかのエージェントと同じにする。
  if (typeof id !== "string" || !isAgentModel({ provider: "claude", id })) return null;
  if (!Array.isArray(efforts) || !efforts.every(isEndpointEffort)) return null;
  return { id, efforts: ENDPOINT_EFFORTS.filter((effort) => efforts.includes(effort)) };
}

export function parseEndpointModels(value: unknown): EndpointModel[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ENDPOINT_MODELS) {
    return null;
  }
  const models: EndpointModel[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    const model = parseModel(item);
    if (model === null || ids.has(model.id)) return null;
    ids.add(model.id);
    models.push(model);
  }
  return models;
}

export type EndpointInputError = "invalid_name" | "invalid_url" | "invalid_models" | "invalid_key";

export type EndpointInputRead = { input: EndpointInput } | { error: EndpointInputError };

export function parseEndpointInput(value: unknown): EndpointInputRead | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const raw = value as { name?: unknown; url?: unknown; models?: unknown; key?: unknown };
  const name = normalizeName(raw.name);
  if (name === null) return { error: "invalid_name" };
  const url = normalizeEndpointUrl(raw.url);
  if (url === null) return { error: "invalid_url" };
  const models = parseEndpointModels(raw.models);
  if (models === null) return { error: "invalid_models" };
  if (raw.key === undefined || raw.key === null) return { input: { name, url, models, key: null } };
  const key = normalizeApiKey(raw.key);
  if (key === null) return { error: "invalid_key" };
  return { input: { name, url, models, key } };
}

export function isEndpointId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9]{1,32}$/.test(value);
}

// 起動と委譲ロールが持つ、接続先の指定。
export type EndpointSelection = { endpointId: string; model: string; effort: string | null };

export type EndpointSelectionError =
  | "endpoint_not_found"
  | "endpoint_key_unavailable"
  | "endpoint_model_unavailable";

// 登録に無いモデルやエフォートは、黙って近いものに置き換えない。エフォートを持つモデルは指定が必要で、
// 持たないモデルは指定を受けない。
export function matchEndpoint(
  endpoints: readonly EndpointView[],
  selection: EndpointSelection,
): { endpoint: EndpointView } | { error: EndpointSelectionError } {
  const found = endpoints.find((endpoint) => endpoint.id === selection.endpointId);
  if (found === undefined) return { error: "endpoint_not_found" };
  if (found.keyHint === null) return { error: "endpoint_key_unavailable" };
  const model = found.models.find((item) => item.id === selection.model);
  const effortFits =
    model !== undefined &&
    (model.efforts.length === 0
      ? selection.effort === null
      : (model.efforts as readonly string[]).includes(selection.effort ?? ""));
  return effortFits ? { endpoint: found } : { error: "endpoint_model_unavailable" };
}

// 保存ファイルと応答の両方で使う。keyHint やキーの欄は見ない。
export function parseEndpoint(value: unknown): Endpoint | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const raw = value as { id?: unknown; name?: unknown; url?: unknown; models?: unknown };
  if (!isEndpointId(raw.id)) return null;
  const name = normalizeName(raw.name);
  const url = normalizeEndpointUrl(raw.url);
  const models = parseEndpointModels(raw.models);
  if (name === null || url === null || models === null) return null;
  return { id: raw.id, name, url, models };
}

// 応答の形が違えば一覧として扱わない。壊れた応答で、登録済みの接続先が無いように見せない。
export function parseEndpointViews(value: unknown): EndpointView[] | null {
  if (typeof value !== "object" || value === null) return null;
  const { endpoints } = value as { endpoints?: unknown };
  if (!Array.isArray(endpoints)) return null;
  const views: EndpointView[] = [];
  for (const item of endpoints) {
    const endpoint = parseEndpoint(item);
    const keyHint = (item as { keyHint?: unknown } | null)?.keyHint;
    if (endpoint === null || (keyHint !== null && typeof keyHint !== "string")) return null;
    views.push({ ...endpoint, keyHint });
  }
  return views;
}

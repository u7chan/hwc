import {
  ENDPOINT_EFFORTS,
  type EndpointEffort,
  type EndpointInput,
  type EndpointInputError,
  type EndpointModel,
  type EndpointView,
  MAX_ENDPOINT_NAME_LENGTH,
  MAX_ENDPOINTS,
  MIN_API_KEY_LENGTH,
  normalizeEndpointUrl,
  parseEndpointInput,
} from "../shared/endpoints";

// フォームの入力そのまま。key は空なら「変えない」。
export type EndpointDraft = { name: string; url: string; key: string; models: EndpointModel[] };

export function draftOf(endpoint: EndpointView | null): EndpointDraft {
  if (endpoint === null) return { name: "", url: "", key: "", models: [{ id: "", efforts: [] }] };
  const { name, url, models } = endpoint;
  return { name, url, key: "", models };
}

export function toggleEffort(
  efforts: readonly EndpointEffort[],
  effort: EndpointEffort,
): EndpointEffort[] {
  return ENDPOINT_EFFORTS.filter((item) => (item === effort) !== efforts.includes(item));
}

// 保存済みのキーを使い続けられないとき。URL を変えると、キーは入れ直しになる。
export function needsKey(current: EndpointView | null, url: string): boolean {
  return current === null || current.keyHint === null || normalizeEndpointUrl(url) !== current.url;
}

export type DraftRead = { input: EndpointInput } | { error: EndpointInputError | "key_required" };

export function readDraft(draft: EndpointDraft, current: EndpointView | null): DraftRead {
  const read = parseEndpointInput({
    name: draft.name,
    url: draft.url,
    models: draft.models.map((model) => ({ ...model, id: model.id.trim() })),
    key: draft.key === "" ? null : draft.key,
  });
  if (read === null || "error" in read) return read ?? { error: "invalid_name" };
  return read.input.key === null && needsKey(current, draft.url) ? { error: "key_required" } : read;
}

const ERROR_TEXTS = new Map<string, string>([
  ["invalid_name", `名前は 1〜${MAX_ENDPOINT_NAME_LENGTH} 文字で入力してください。`],
  ["invalid_url", "URL は https で入力してください。http は localhost だけです。"],
  ["invalid_models", "モデル ID を入力してください。同じ ID は 2 回登録できません。"],
  ["invalid_key", `キーは、空白を含まない ${MIN_API_KEY_LENGTH} 文字以上で入力してください。`],
  ["key_required", "キーを入力してください。"],
  ["duplicate_name", "同じ名前の接続先があります。"],
  ["duplicate_opencode_go", "OpenCode Go の接続先は 1 つだけです。"],
  ["too_many", `接続先は ${MAX_ENDPOINTS} 件までです。`],
  ["not_found", "この接続先は削除されています。"],
]);

export function endpointErrorText(error: string | null): string {
  return ERROR_TEXTS.get(error ?? "") ?? "保存できませんでした。";
}

export function endpointSummary(endpoint: EndpointView): string {
  return `${new URL(endpoint.url).host} · ${endpoint.models.map((model) => model.id).join("、")}`;
}

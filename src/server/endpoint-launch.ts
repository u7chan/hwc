import type { EndpointView } from "../shared/endpoints";

// 接続先を指定した起動の要求（docs/adr/model-endpoints.md）。
export type EndpointSelection = { endpointId: string; model: string; effort: string | null };

// 保存されている接続先と突き合わせた後の指定。
export type EndpointLaunch = EndpointSelection & { url: string };

export type EndpointLaunchError =
  | "endpoint_not_found"
  | "endpoint_key_unavailable"
  | "endpoint_model_unavailable";

// 登録に無いモデルやエフォートは、黙って近いものに置き換えない。エフォートを持つモデルは指定が必要で、
// 持たないモデルは指定を受けない。
export function resolveEndpointLaunch(
  endpoints: readonly EndpointView[],
  selection: EndpointSelection,
): { endpoint: EndpointLaunch } | { error: EndpointLaunchError } {
  const found = endpoints.find((endpoint) => endpoint.id === selection.endpointId);
  if (found === undefined) return { error: "endpoint_not_found" };
  if (found.keyHint === null) return { error: "endpoint_key_unavailable" };
  const model = found.models.find((item) => item.id === selection.model);
  const effortFits =
    model !== undefined &&
    (model.efforts.length === 0
      ? selection.effort === null
      : (model.efforts as readonly string[]).includes(selection.effort ?? ""));
  if (!effortFits) return { error: "endpoint_model_unavailable" };
  return { endpoint: { ...selection, url: found.url } };
}

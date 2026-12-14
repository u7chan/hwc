import {
  type EndpointSelection,
  type EndpointSelectionError,
  type EndpointView,
  matchEndpoint,
} from "../shared/endpoints";

// 保存されている接続先と突き合わせた後の指定。
export type EndpointLaunch = EndpointSelection & { url: string };

export function resolveEndpointLaunch(
  endpoints: readonly EndpointView[],
  selection: EndpointSelection,
): { endpoint: EndpointLaunch } | { error: EndpointSelectionError } {
  const match = matchEndpoint(endpoints, selection);
  return "error" in match ? match : { endpoint: { ...selection, url: match.endpoint.url } };
}

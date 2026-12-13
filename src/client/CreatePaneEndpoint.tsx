import type { EndpointView } from "../shared/endpoints";
import { CreatePaneSelect } from "./CreatePaneSelect";

// 登録が無ければ欄ごと出さない。選んだ後は、選び直せるように残す。
export function CreatePaneEndpoint(props: {
  // undefined は取得中、null は取得失敗。
  endpoints: EndpointView[] | null | undefined;
  selected: string | null;
  // 選んだ接続先をいま使えない。
  unavailable: boolean;
  disabled: boolean;
  onChange: (endpointId: string | null) => void;
  onRetry: () => void;
}) {
  const { endpoints, selected } = props;
  if (selected === null && (endpoints === undefined || endpoints?.length === 0)) return null;

  const loading = endpoints === undefined;
  // 一覧に無い選択も選択肢に残す。無いと、欄が空で描かれる。
  const missing = selected !== null && !endpoints?.some((endpoint) => endpoint.id === selected);
  const note =
    endpoints === null
      ? "接続先を取得できませんでした。"
      : props.unavailable
        ? "選んだ接続先を使えません。選び直すか「なし」を選んでください。"
        : null;

  return (
    <div class="hwc-create-endpoint">
      <CreatePaneSelect
        label="接続先（任意）"
        noteId="hwc-create-endpoint-note"
        note={loading ? null : note}
        loading={loading}
        value={selected ?? ""}
        disabled={props.disabled || loading || (endpoints === null && selected === null)}
        onRetry={endpoints === null && !props.disabled ? props.onRetry : undefined}
        onChange={(value) => props.onChange(value === "" ? null : value)}
      >
        <option value="">なし</option>
        {missing ? (
          <option value={selected} disabled>
            選んでいた接続先
          </option>
        ) : null}
        {endpoints?.map((endpoint) => (
          <option key={endpoint.id} value={endpoint.id} disabled={endpoint.keyHint === null}>
            {endpoint.keyHint === null ? `${endpoint.name}（キーを読めません）` : endpoint.name}
          </option>
        ))}
      </CreatePaneSelect>
    </div>
  );
}

import type { EndpointView } from "../shared/endpoints";
import { CreatePaneSelect } from "./CreatePaneSelect";

// 登録が無ければ欄ごと出さない。
export function CreatePaneEndpoint(props: {
  // undefined は取得中、null は取得失敗。
  endpoints: EndpointView[] | null | undefined;
  selected: string | null;
  disabled: boolean;
  onChange: (endpointId: string | null) => void;
  onRetry: () => void;
}) {
  const { endpoints } = props;
  if (endpoints === undefined || endpoints?.length === 0) return null;

  return (
    <div class="hwc-create-endpoint">
      <CreatePaneSelect
        label="接続先（任意）"
        noteId="hwc-create-endpoint-note"
        note={endpoints === null ? "接続先を取得できませんでした。" : null}
        loading={false}
        value={props.selected ?? ""}
        disabled={props.disabled || endpoints === null}
        onRetry={endpoints === null && !props.disabled ? props.onRetry : undefined}
        onChange={(value) => props.onChange(value === "" ? null : value)}
      >
        <option value="">なし</option>
        {endpoints?.map((endpoint) => (
          <option key={endpoint.id} value={endpoint.id} disabled={endpoint.keyHint === null}>
            {endpoint.keyHint === null ? `${endpoint.name}（キーを読めません）` : endpoint.name}
          </option>
        ))}
      </CreatePaneSelect>
    </div>
  );
}

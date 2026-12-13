import { useRef, useState } from "preact/hooks";
import { type AgentModel, type ModelLabels, modelLabel } from "../../shared/agents";
import {
  type DelegateRole,
  exportRoles,
  parseRoleExport,
  type RoleProvider,
} from "../../shared/delegate-roles";
import { useCopy } from "../copy";
import type { EndpointView } from "../../shared/endpoints";
import { diffRoles, roleEndpointError, rolesWithoutCandidateModels } from "../delegate-roles";
import { CopyGlyph } from "../icons";
import { useModelCandidatesFor } from "../launch-candidates";

export function RoleExport(props: { roles: DelegateRole[]; onClose: () => void }) {
  const text = exportRoles(props.roles);
  const { copiedId, copy } = useCopy();

  // HTTP では File System Access API を使えないので、Blob と a[download] で保存する。
  const saveFile = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "hwc-delegate-roles.json";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  return (
    <section>
      <div class="hwc-setting-group">
        <div class="hwc-template-form">
          <label class="hwc-template-label" for="hwc-role-export">
            書き出した内容
          </label>
          <textarea
            id="hwc-role-export"
            class="hwc-template-body hwc-role-transfer-text"
            value={text}
            rows={12}
            readonly
            onFocus={(event) => event.currentTarget.select()}
          />
        </div>
      </div>
      <div class="hwc-setting-actions">
        <button type="button" class="hwc-setting-button hwc-setting-primary" onClick={saveFile}>
          ファイルに保存
        </button>
        <button type="button" class="hwc-setting-button" onClick={() => copy("roles", text)}>
          <CopyGlyph copied={copiedId === "roles"} size={16} />
          {copiedId === "roles" ? "コピーしました" : "コピー"}
        </button>
        <button type="button" class="hwc-setting-button" onClick={props.onClose}>
          閉じる
        </button>
      </div>
      <p class="hwc-section-note">
        ファイルに保存すると、控えや別の PC
        への移行に使えます。テキストをコピーして貼り付けることもできます。モデルとエフォートも含みます。接続先の登録とキーは含まないので、別の
        PC では接続先を選び直してください。
      </p>
    </section>
  );
}

function roleNames(roles: DelegateRole[]): string {
  return roles.map((role) => role.name).join("、");
}

function modelLists(
  read: Partial<Record<string, AgentModel[] | null>> | undefined,
): Partial<Record<RoleProvider, AgentModel[] | null>> {
  return Object.fromEntries(
    Object.entries(read ?? {}).map(([provider, models]) => [
      provider,
      Array.isArray(models) ? models : null,
    ]),
  ) as Partial<Record<RoleProvider, AgentModel[] | null>>;
}

export function RoleImport(props: {
  current: DelegateRole[];
  labels: ModelLabels | null;
  // undefined は取得中、null は取得失敗。
  endpoints: EndpointView[] | null | undefined;
  busy: boolean;
  failure: string | null;
  onImport: (roles: DelegateRole[]) => void;
  onCancel: () => void;
  onDraftChange: () => void;
}) {
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<DelegateRole[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // 接続先を使うロールは、CLI の候補でなく接続先の登録と突き合わせる。
  const cliRoles = preview?.filter((role) => role.endpoint === null) ?? [];
  const providers = [...new Set(cliRoles.map((role) => role.provider))];
  const candidates = useModelCandidatesFor(null, providers);
  const lists = modelLists(candidates.read);
  const missing = preview === null ? [] : rolesWithoutCandidateModels(preview, lists);
  const diff = preview === null ? null : diffRoles(props.current, preview);
  const changed =
    diff !== null &&
    (diff.added.length > 0 || diff.updated.length > 0 || diff.removed.length > 0 || diff.reordered);
  const checking = cliRoles.some((role) => role.model !== null) && candidates.read === undefined;
  const unavailable = cliRoles.some((role) => role.model !== null && lists[role.provider] === null);
  const endpoints = props.endpoints;
  const unlaunchable =
    preview === null || endpoints == null
      ? []
      : preview.filter((role) => roleEndpointError(endpoints, role) !== null);

  const showPreview = (value: string) => {
    const result = parseRoleExport(value);
    if (!result.ok) {
      setPreview(null);
      setError(result.error);
      return;
    }
    setError(null);
    setPreview(result.roles);
  };

  const readFile = async (file: File) => {
    try {
      const content = await file.text();
      setText(content);
      props.onDraftChange();
      // ファイルは選んだ時点で中身が確定する。貼り付けと違い、そのまま差分まで出す。
      showPreview(content);
    } catch {
      setPreview(null);
      setError("ファイルを読み込めませんでした。");
    }
  };

  return (
    <section>
      <div class="hwc-setting-group">
        <div class="hwc-template-form">
          <label class="hwc-template-label" for="hwc-role-import">
            書き出したテキスト
          </label>
          <textarea
            id="hwc-role-import"
            class="hwc-template-body hwc-role-transfer-text"
            value={text}
            rows={8}
            placeholder="ここに書き出したテキストを貼り付けます"
            disabled={props.busy}
            onInput={(event) => {
              setText(event.currentTarget.value);
              setPreview(null);
              setError(null);
              props.onDraftChange();
            }}
          />
        </div>
      </div>
      <div class="hwc-setting-actions">
        <button
          type="button"
          class="hwc-setting-button"
          disabled={props.busy}
          onClick={() => fileInput.current?.click()}
        >
          ファイルを選ぶ
        </button>
        {preview === null ? (
          <button
            type="button"
            class="hwc-setting-button hwc-setting-primary"
            disabled={props.busy || text.trim() === ""}
            onClick={() => showPreview(text)}
          >
            確認
          </button>
        ) : (
          <button
            type="button"
            class="hwc-setting-button hwc-setting-primary"
            disabled={props.busy}
            onClick={() => props.onImport(preview)}
          >
            取り込む
          </button>
        )}
        <button
          type="button"
          class="hwc-setting-button"
          disabled={props.busy}
          onClick={props.onCancel}
        >
          キャンセル
        </button>
      </div>
      <input
        ref={fileInput}
        class="hwc-visually-hidden"
        type="file"
        accept=".json,application/json"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file !== undefined) void readFile(file);
        }}
      />
      {error === null && props.failure === null ? null : (
        <p class="hwc-setting-result" data-ok={false} role="alert">
          {error ?? props.failure}
        </p>
      )}
      {preview === null ? (
        <p class="hwc-section-note">
          ファイルを選ぶと、いまのロールとの違いが出ます。貼り付けたときは「確認」を押してください。取り込むと一覧は丸ごと置き換わります。
        </p>
      ) : diff === null ? null : (
        <div class="hwc-role-transfer-notes">
          <p class="hwc-role-note">取り込むロールは {preview.length} 件です。</p>
          {diff.added.length > 0 ? (
            <p class="hwc-role-note">追加: {roleNames(diff.added)}</p>
          ) : null}
          {diff.updated.length > 0 ? (
            <p class="hwc-role-note" data-tone="attention">
              上書き: {roleNames(diff.updated.map((change) => change.after))}
            </p>
          ) : null}
          {diff.removed.length > 0 ? (
            <p class="hwc-role-note" data-tone="danger">
              削除: {roleNames(diff.removed)}
            </p>
          ) : null}
          {diff.reordered ? (
            <p class="hwc-role-note" data-tone="attention">
              並び順が変わります。
            </p>
          ) : null}
          {changed ? null : <p class="hwc-role-note">いまのロールと同じです。</p>}
          {checking ? <p class="hwc-role-note">モデルを確認しています。</p> : null}
          {unavailable ? (
            <p class="hwc-role-note">モデルを確認できませんでした。値は変えずに取り込みます。</p>
          ) : null}
          {unlaunchable.length > 0 ? (
            <p class="hwc-role-note" data-tone="attention">
              いまの接続先の登録では起動できないロール: {roleNames(unlaunchable)}
              は、そのまま取り込みます。取り込んだ後に選び直してください。
            </p>
          ) : null}
          {missing.length > 0 ? (
            <p class="hwc-role-note" data-tone="attention">
              いまの候補に無いモデル:{" "}
              {missing
                .map((role) =>
                  role.model === null
                    ? role.name
                    : `${role.name}（${modelLabel(role.provider, role.model, props.labels)}）`,
                )
                .join("、")}
              は、そのまま取り込みます。
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}

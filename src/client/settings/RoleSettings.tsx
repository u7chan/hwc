import { useEffect, useState } from "preact/hooks";
import type { ModelLabels } from "../../shared/agents";
import { type DelegateRole, isPresetRole, MAX_ROLES } from "../../shared/delegate-roles";
import type { EndpointView } from "../../shared/endpoints";
import type { LaunchDefaults } from "../../shared/launch-defaults";
import type { McpSettings } from "../../shared/mcp";
import { newRole, replaceRole, roleSummary } from "../delegate-roles";
import { AgentGlyphIcon, PlusIcon } from "../icons";
import { useAgentInstalls } from "../launch-candidates";
import {
  fetchDelegateRoles,
  fetchEndpoints,
  readLaunchDefaults,
  saveDelegateRoles,
} from "../requests/settings";
import { OrderList } from "./OrderList";
import { RoleForm } from "./RoleForm";
import { RoleExport, RoleImport } from "./RoleTransfer";

type Editing = { kind: "new" } | { kind: "edit"; name: string };

type Transfer = { kind: "export" } | { kind: "import" };

type View = { roles: DelegateRole[]; defaults: LaunchDefaults };

// 一覧は BFF が正。開いたときに読み、保存の応答で丸ごと置き換える
// （docs/adr/bff-client-transport.md）。
export function RoleSettings(props: {
  mcp: McpSettings | null;
  labels: ModelLabels | null;
  onEditingTitleChange: (title: string | null) => void;
  onSaved: () => void;
}) {
  const [view, setView] = useState<View | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  // 接続先は一覧と別に読む。読めなくても、ロールの本文は直せる。undefined は取得中、null は取得失敗。
  const [endpoints, setEndpoints] = useState<EndpointView[] | null | undefined>(undefined);
  const [endpointsAttempt, setEndpointsAttempt] = useState(0);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const installs = useAgentInstalls();

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    void Promise.all([
      fetchDelegateRoles(controller.signal),
      readLaunchDefaults(controller.signal),
    ]).then(([roles, defaults]) => {
      if (controller.signal.aborted) return;
      // 読めないまま初期の一覧を出して保存させると、保存済みのロールを上書きする。
      if (roles === null || defaults === null) setFailed(true);
      else setView({ roles, defaults });
    });
    return () => controller.abort();
  }, [reloadKey]);

  useEffect(() => {
    const controller = new AbortController();
    setEndpoints(undefined);
    void fetchEndpoints(controller.signal).then((read) => {
      if (!controller.signal.aborted) setEndpoints(read);
    });
    return () => controller.abort();
  }, [endpointsAttempt]);

  const open = (next: Editing | null) => {
    setEditing(next);
    setTransfer(null);
    setMessage(null);
    setNotice(null);
    props.onEditingTitleChange(
      next === null ? null : next.kind === "new" ? "ロールを追加" : "ロールを編集",
    );
  };

  const startTransfer = (kind: Transfer["kind"]) => {
    setEditing(null);
    setTransfer({ kind });
    setMessage(null);
    setNotice(null);
    props.onEditingTitleChange(kind === "export" ? "ロールを書き出す" : "ロールを取り込む");
  };

  const save = async (roles: DelegateRole[]) => {
    if (busy) return;
    setBusy(true);
    const result = await saveDelegateRoles(roles);
    setBusy(false);
    if (!result.ok) {
      setMessage(
        result.error === "invalid_request"
          ? "入力が条件を満たしていません。"
          : "保存できませんでした。",
      );
      return;
    }
    setView((current) => (current === null ? null : { ...current, roles: result.roles }));
    open(null);
    props.onSaved();
  };

  const importRoles = async (roles: DelegateRole[]) => {
    if (busy) return;
    setBusy(true);
    const result = await saveDelegateRoles(roles);
    setBusy(false);
    if (!result.ok) {
      setMessage(
        result.error === "invalid_request"
          ? "取り込み内容が条件を満たしていません。"
          : "取り込めませんでした。",
      );
      return;
    }
    setView((current) => (current === null ? null : { ...current, roles: result.roles }));
    open(null);
    setNotice(`${result.roles.length} 件のロールを取り込みました。`);
    props.onSaved();
  };

  const reorder = async (roles: DelegateRole[]) => {
    setMessage(null);
    setNotice(null);
    setBusy(true);
    const result = await saveDelegateRoles(roles);
    setBusy(false);
    if (!result.ok) {
      setMessage("保存できませんでした。");
      return false;
    }
    setView((current) => (current === null ? null : { ...current, roles: result.roles }));
    props.onSaved();
    return true;
  };

  if (view === null) {
    return (
      <section>
        {failed ? (
          <div class="hwc-setting-failure">
            <p class="hwc-section-note" role="alert">
              委譲ロールを読み込めませんでした。
            </p>
            <button
              type="button"
              class="hwc-setting-button"
              onClick={() => setReloadKey((key) => key + 1)}
            >
              再試行
            </button>
          </div>
        ) : (
          <p class="hwc-section-note">委譲ロールを読み込んでいます。</p>
        )}
      </section>
    );
  }

  const { roles, defaults } = view;

  if (transfer !== null) {
    return transfer.kind === "export" ? (
      <RoleExport roles={roles} onClose={() => open(null)} />
    ) : (
      <RoleImport
        current={roles}
        labels={props.labels}
        endpoints={endpoints}
        busy={busy}
        failure={message}
        onImport={(next) => void importRoles(next)}
        onCancel={() => open(null)}
        onDraftChange={() => setMessage(null)}
      />
    );
  }

  const target =
    editing === null
      ? null
      : editing.kind === "new"
        ? newRole(installs)
        : (roles.find((role) => role.name === editing.name) ?? null);

  if (editing !== null && target !== null) {
    const name = editing.kind === "new" ? null : editing.name;
    return (
      <section>
        <RoleForm
          key={name ?? ""}
          role={target}
          isNew={name === null}
          roles={roles}
          defaults={defaults}
          labels={props.labels}
          installs={installs}
          endpoints={endpoints}
          onReloadEndpoints={() => setEndpointsAttempt((attempt) => attempt + 1)}
          busy={busy}
          message={message}
          onSave={(role) => void save(replaceRole(roles, name, role))}
          onCancel={() => open(null)}
          onDelete={() => void save(roles.filter((role) => role.name !== name))}
        />
      </section>
    );
  }

  return (
    <section>
      <OrderList
        items={roles}
        keyOf={(role) => role.name}
        labelOf={(role) => role.name}
        busy={busy}
        onOpen={(role) => open({ kind: "edit", name: role.name })}
        onReorder={reorder}
        renderRow={(role) => {
          const summary = roleSummary(role, defaults, props.labels, endpoints);
          return (
            <>
              <span class="hwc-role-icon" data-agent={role.provider}>
                <AgentGlyphIcon agent={role.provider} size={20} />
              </span>
              <span class="hwc-template-row-text">
                <span class="hwc-role-name">
                  <span class="hwc-template-row-name">{role.name}</span>
                  {isPresetRole(role.name) ? <span class="hwc-role-tag">初期</span> : null}
                </span>
                <span class="hwc-role-meta">
                  <span class="hwc-role-meta-text">{summary.text}</span>
                  {summary.effort === null ? null : (
                    <span class="hwc-effort-badge">{summary.effort}</span>
                  )}
                  {summary.hasPrompt ? (
                    <span class="hwc-role-meta-end">· プロンプトあり</span>
                  ) : null}
                </span>
              </span>
            </>
          );
        }}
      />
      <div class="hwc-setting-actions">
        <button
          type="button"
          class="hwc-setting-button"
          disabled={busy || roles.length >= MAX_ROLES}
          onClick={() => open({ kind: "new" })}
        >
          <PlusIcon size={16} />
          ロールを追加
        </button>
        <button
          type="button"
          class="hwc-setting-button"
          disabled={busy}
          onClick={() => startTransfer("export")}
        >
          書き出す
        </button>
        <button
          type="button"
          class="hwc-setting-button"
          disabled={busy}
          onClick={() => startTransfer("import")}
        >
          取り込む
        </button>
      </div>
      {notice === null ? null : (
        <p class="hwc-setting-result" data-ok="true" role="status">
          {notice}
        </p>
      )}
      {message === null ? null : (
        <p class="hwc-setting-result" data-ok="false" role="alert">
          {message}
        </p>
      )}
      {props.mcp?.hwc === false ? (
        <p class="hwc-section-note" data-tone="attention">
          MCP の hwc がオフなので、いまは使われません。編集はできます。
        </p>
      ) : (
        <p class="hwc-section-note">
          エージェントが launch_agent
          でロールの名前を渡すと、その設定で起動します。名前を省いたときと、無い名前のときは、呼び出し元と同じエージェントをエージェント画面の既定で起動します。
        </p>
      )}
      <p class="hwc-section-note">
        長押しまたはドラッグで並び替えられます。
        {roles.length >= MAX_ROLES ? ` ロールは ${MAX_ROLES} 件までです。` : ""}
      </p>
    </section>
  );
}

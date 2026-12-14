import { useEffect, useState } from "preact/hooks";
import { AGENT_LABELS, type AgentKind } from "../shared/agents";
import type { LaunchDefaults } from "../shared/launch-defaults";
import type { CreatePaneFailure } from "./requests/panes-decode";
import {
  createPane,
  createSpace,
  type CreatePaneRequest,
  type CreatePaneOutcome,
} from "./requests/create";
import { createWorktree } from "./requests/workspaces";
import { fetchEndpoints, fetchSystemPrompts, readLaunchDefaults } from "./requests/settings";
import { enabledPrompts, type SystemPromptList } from "../shared/system-prompts";
import type { EndpointView } from "../shared/endpoints";
import { ENDPOINT_NOTICES, INVALID_REQUEST_NOTICE, PANE_NOT_FOUND_NOTICE } from "./failure-text";
import {
  useAgentInstalls,
  useEffortCandidates,
  useModelCandidates,
  useModelLabels,
} from "./launch-candidates";
import {
  canLaunch,
  chooseAgent,
  chooseEffort,
  chooseEndpoint,
  chooseModel,
  choosePrompt,
  endpointEfforts,
  endpointModels,
  groupAgents,
  isAgentInstalled,
  NOT_INSTALLED_LABEL,
  type Picked,
  pickedFor,
  savedEffortFor,
} from "./launch-choice";
import { spaceFailureNotice } from "./space-create";
import { worktreeFailureNotice } from "./worktree-create";
import { ChoiceCard } from "./ChoiceCard";
import { DialogShell } from "./Dialog";
import { AgentGlyphIcon, AgentIcon, DelegateIcon, TerminalIcon } from "./icons";
import { CreatePaneModel } from "./CreatePaneModel";
import { CreatePaneEffort } from "./CreatePaneEffort";
import { CreatePaneEndpoint } from "./CreatePaneEndpoint";
import { CreatePaneSelect } from "./CreatePaneSelect";
import { Segmented } from "./Segmented";
import type { LaunchIntent } from "./starting";

// 何を作るか。tab は paneId のスペースに新しいタブを作る。start は既存のシェルペイン（paneId）で
// 起動し、ペインを作らないので名前と種類の切り替えは出さない。worktree と space は新しい
// スペースを作り、その root pane で起動する。space の path は paneId のツリーの根からの
// 相対パス。
export type CreateTarget =
  | { kind: "tab" }
  // tab と同じく新しいタブを作り、起動の後に paneId の会話を BFF が送る。シェルは選べない。
  | { kind: "handoff" }
  | { kind: "start" }
  | { kind: "worktree"; workspaceId: string }
  | { kind: "space"; path: string };

type CreatePaneProps = {
  // 作成・起動の対象のペイン。ワークツリーとスペースではモデル一覧の取得元。
  paneId: string;
  target: CreateTarget;
  // hwc の MCP が有効か。未取得の間は null。
  mcpEnabled: boolean | null;
  // エージェントの起動を頼む内容。シェルだけを作る場合は null。起動そのものは
  // ダイアログを閉じた後に App が行う。
  onCreated: (paneId: string, launch: LaunchIntent | null) => void;
  onClose: () => void;
};

type Mode = "agent" | "shell";

const TITLES: Record<CreateTarget["kind"], string> = {
  tab: "新しいペイン",
  handoff: "別のエージェントで続ける",
  start: "エージェントを起動",
  worktree: "新しいワークツリー",
  space: "新しいスペース",
};

// 失敗の見せ方。再試行できるかどうかで、フォームを残すか「閉じる」だけにするかが変わる。
type FailureView = { message: string; retry: boolean };

function failureMessage(error: CreatePaneFailure): string {
  switch (error) {
    case "timeout":
      return "作成できたか確認できませんでした。一覧を確認してから、必要ならもう一度お試しください。";
    case "pane_not_found":
      return PANE_NOT_FOUND_NOTICE;
    case "model_not_allowed":
      return "選んだモデルは一覧から外されています。設定で許可するか、別のモデルを選んでください。";
    case "invalid_request":
      return INVALID_REQUEST_NOTICE;
    case "endpoint_not_found":
    case "endpoint_key_unavailable":
    case "endpoint_model_unavailable":
      return ENDPOINT_NOTICES[error];
    default:
      return "ペインを作成できませんでした。もう一度お試しください。";
  }
}

function paneFailureView(result: Extract<CreatePaneOutcome, { ok: false }>): FailureView {
  return { message: failureMessage(result.error), retry: result.error !== "timeout" };
}

// ワークツリーとスペースは root pane ができるまで待つ。名前付けだけの失敗でも root pane は
// できているので、paneId があれば起動へ進む。
async function createRootPane(
  paneId: string,
  target: Extract<CreateTarget, { kind: "worktree" | "space" }>,
  name: string | null,
): Promise<{ paneId: string | null; failure: FailureView | null }> {
  if (target.kind === "worktree") {
    const result = await createWorktree(target.workspaceId, { name });
    return {
      paneId: result.paneId,
      failure: result.ok ? null : worktreeFailureNotice(result.error),
    };
  }
  const result = await createSpace(paneId, { path: target.path, name });
  return { paneId: result.paneId, failure: result.ok ? null : spaceFailureNotice(result.error) };
}

export function CreatePane(props: CreatePaneProps) {
  const { target } = props;
  const start = target.kind === "start";
  const [name, setName] = useState("");
  const [mode, setMode] = useState<Mode>("agent");
  // 利用者が選んだ値だけを持つ。起動するエージェントは、入っている CLI から描画中に導く。
  const [chosenAgent, setChosenAgent] = useState<AgentKind | null>(null);
  // 利用者が選んだ値だけを持つ。起動する値は、既定と候補から描画中に導く。
  const [picked, setPicked] = useState<Picked | null>(null);
  // 起動するたびに選ぶ。既定で自動にすると、気づかないまま無承認の作業が走る。
  const [autoReview, setAutoReview] = useState(false);
  // 開いたときの既定のスナップショット。読めなかったときは既定なしとして開く。
  const [defaults, setDefaults] = useState<LaunchDefaults>({});
  // 一覧は開くたびに BFF から読む。undefined は取得中、null は取得失敗。
  const [prompts, setPrompts] = useState<SystemPromptList | null | undefined>(undefined);
  const [promptsAttempt, setPromptsAttempt] = useState(0);
  // 利用者が選んだ値だけを持つ。undefined は未操作で既定に従い、null は「なし」を選んだ。
  const [chosenPrompt, setChosenPrompt] = useState<string | null | undefined>(undefined);
  // 接続先の一覧も開くたびに読む。undefined は取得中、null は取得失敗。
  const [endpoints, setEndpoints] = useState<EndpointView[] | null | undefined>(undefined);
  const [endpointsAttempt, setEndpointsAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(true);
  // 作成済みか結果不明で、再送できない状態。フィールドを閉じ、「閉じる」だけを出す。
  const [settled, setSettled] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void readLaunchDefaults(controller.signal).then((read) => {
      if (!controller.signal.aborted && read !== null) setDefaults(read);
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setPrompts(undefined);
    void fetchSystemPrompts(controller.signal).then((read) => {
      if (!controller.signal.aborted) setPrompts(read);
    });
    return () => controller.abort();
  }, [promptsAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    setEndpoints(undefined);
    void fetchEndpoints(controller.signal).then((read) => {
      if (!controller.signal.aborted) setEndpoints(read);
    });
    return () => controller.abort();
  }, [endpointsAttempt]);

  const installs = useAgentInstalls();
  const agentGroups = groupAgents();
  const agent = chooseAgent(installs, chosenAgent);
  const {
    endpoint: chosenEndpoint,
    model: chosenModel,
    effort: chosenEffort,
  } = pickedFor(agent, picked);
  const agentInstalled = isAgentInstalled(installs, agent);
  const resolved = chooseEndpoint(agent, endpoints, chosenEndpoint);
  const unavailable = resolved === "unavailable";
  const endpoint = resolved === "unavailable" ? null : resolved;
  // 既定のモデルは CLI の候補から選んだもので、接続先には持ち越さない。
  const saved = resolved === null ? (defaults[agent] ?? null) : null;
  const models = useModelCandidates(props.paneId, agent);
  const labels = useModelLabels(agent === "claude");
  // 使えない接続先を選んでいる間は、候補を持たせない。起動できるモデルが決まらない。
  const candidates = unavailable
    ? undefined
    : endpoint === null
      ? models.read
      : endpointModels(endpoint);
  const model = chooseModel(candidates, saved, chosenModel);
  const efforts = useEffortCandidates(props.paneId, agent, endpoint === null ? model : null);
  const effortCandidates = endpoint === null ? efforts.read : endpointEfforts(endpoint, model);
  const effort = chooseEffort(effortCandidates, model, saved, chosenEffort);
  // 接続先のモデルがエフォートを持たないときは、欄ごと出さない。
  const effortless = endpoint !== null && model !== null && effortCandidates?.length === 0;
  const launchable =
    mode === "shell" || (agentInstalled && canLaunch(model, effortCandidates, effort));
  const promptId = choosePrompt(prompts, chosenPrompt);
  // 1 つも ON でなければ、選ぶものが無いので欄ごと出さない。
  const promptChoices = prompts === undefined || prompts === null ? [] : enabledPrompts(prompts);
  const nothingToChoose = prompts !== undefined && prompts !== null && promptChoices.length === 0;

  // 結果を受け取るまで閉じない。閉じると、作成済みのペインとエラーを見失う。
  const close = () => {
    if (busy || !open) return;
    setOpen(false);
  };

  const intent = (waitForShell: boolean): LaunchIntent | null =>
    mode === "agent"
      ? {
          agent,
          model,
          effort,
          // Codex 以外へは送らない。BFF も受け取らない。
          autoReview: agent === "codex" && autoReview,
          promptId,
          endpoint: endpoint?.id ?? null,
          waitForShell,
          handoffFrom: target.kind === "handoff" ? props.paneId : null,
        }
      : null;

  const submit = async () => {
    if (busy || !open || !launchable) return;

    // 既存のシェルで起動する場合は、待たずに閉じる。起動は App が裏で行う。
    if (start) {
      setBusy(true);
      props.onCreated(props.paneId, intent(false));
      setOpen(false);
      return;
    }

    setBusy(true);
    setError(null);

    const request: CreatePaneRequest = {
      name: name.trim() === "" ? null : name.trim(),
      // 起動は作成の応答を待たない。予定のモデルだけ BFF に渡し、タブを作る前の検査に使う。
      agent: mode === "agent" ? agent : null,
      model: mode === "agent" ? model : null,
      effort: mode === "agent" ? effort : null,
      ...(mode === "agent" ? { deferStart: true } : {}),
      ...(mode === "agent" && endpoint !== null ? { endpoint: endpoint.id } : {}),
    };

    if (target.kind === "worktree" || target.kind === "space") {
      // 起動は分割と同じく、ペインがスナップショットに現れてから App が頼む。
      const result = await createRootPane(props.paneId, target, request.name);
      if (result.paneId !== null) {
        props.onCreated(result.paneId, intent(true));
        setOpen(false);
        return;
      }
      if (result.failure === null) return;
      setBusy(false);
      setSettled(!result.failure.retry);
      setError(result.failure.message);
      return;
    }

    const result = await createPane(props.paneId, request);
    // 名前の付け直しだけ失敗しても、ペインはできている。起動は止めない。
    const paneId = result.paneId;
    if (paneId !== null) {
      props.onCreated(paneId, intent(true));
      setOpen(false);
      return;
    }
    if (result.ok) return;
    setBusy(false);
    // 一覧が古いままだと、消えた接続先を選び直せてしまう。
    if (result.error in ENDPOINT_NOTICES) setEndpointsAttempt((attempt) => attempt + 1);
    const view = paneFailureView(result);
    setSettled(!view.retry);
    setError(view.message);
  };

  const renderAgentCard = (kind: AgentKind) => (
    <ChoiceCard
      key={kind}
      selected={agentInstalled && agent === kind}
      disabled={busy || settled}
      unavailable={isAgentInstalled(installs, kind) ? undefined : NOT_INSTALLED_LABEL}
      onSelect={() => {
        if (kind === agent) return;
        setChosenAgent(kind);
        setPicked(null);
      }}
      label={AGENT_LABELS[kind]}
    >
      <span class="hwc-choice-icon" data-agent={kind}>
        <AgentGlyphIcon agent={kind} size={18} />
      </span>
    </ChoiceCard>
  );

  return (
    <DialogShell
      role="dialog"
      className="hwc-create-dialog"
      labelledBy="hwc-create-title"
      describedBy={error === null ? undefined : "hwc-create-error"}
      open={open}
      onClose={close}
      onExited={props.onClose}
    >
      <h2 class="hwc-dialog-title" id="hwc-create-title">
        {TITLES[target.kind]}
      </h2>

      {target.kind === "start" ? (
        <p class="hwc-dialog-text">
          シェルペイン <span class="hwc-dialog-id">{props.paneId}</span>{" "}
          の上で、作業ディレクトリと履歴を保ったまま起動します。
        </p>
      ) : target.kind === "handoff" ? (
        <p class="hwc-dialog-text">
          同じ作業ディレクトリに新しいペインを作って起動し、この会話の抜粋と作業ツリーの状態を最初のメッセージとして送ります。
        </p>
      ) : target.kind === "space" ? (
        <p class="hwc-dialog-text">
          <span class="hwc-dialog-id">{target.path}</span>{" "}
          を作業ディレクトリにしたスペースを作ります。
        </p>
      ) : null}

      {start ? null : (
        <label class="hwc-create-field">
          <span class="hwc-create-label">ペイン名（任意）</span>
          <input
            class="hwc-create-input"
            type="text"
            maxLength={80}
            value={name}
            placeholder="例: 実装"
            autocomplete="off"
            spellcheck={false}
            disabled={busy || settled}
            onInput={(event) => setName(event.currentTarget.value)}
          />
        </label>
      )}

      {start || target.kind === "handoff" ? null : (
        <Segmented
          label="ペインの種類"
          value={mode}
          disabled={busy || settled}
          options={[
            { id: "agent", label: "エージェント", icon: <AgentIcon size={16} /> },
            { id: "shell", label: "シェル", icon: <TerminalIcon size={16} /> },
          ]}
          onChange={(next) => {
            setMode(next);
            // シェルの側に選ぶモデルとエフォートは無い。残すと、種類を戻したときに
            // 選んでいない値で起動してしまう。
            if (next === "shell") setPicked(null);
          }}
        />
      )}

      {mode === "agent" ? (
        <>
          <div class="hwc-agent-groups" role="radiogroup" aria-label="起動するエージェント">
            <div class="hwc-agent-group" role="group" aria-labelledby="hwc-agent-group-delegate">
              <div
                class="hwc-agent-group-head"
                id="hwc-agent-group-delegate"
                data-muted={props.mcpEnabled === false}
              >
                <span class="hwc-agent-group-icon">
                  <DelegateIcon size={14} />
                </span>
                <span>委譲可</span>
                {props.mcpEnabled === false ? (
                  <span class="hwc-agent-group-note">（MCP が無効）</span>
                ) : null}
              </div>
              <div class="hwc-choice-grid hwc-agent-grid">
                {agentGroups.delegatable.map(renderAgentCard)}
              </div>
            </div>
            <div class="hwc-agent-group" role="group" aria-labelledby="hwc-agent-group-others">
              <div class="hwc-agent-group-head" id="hwc-agent-group-others">
                <span>その他</span>
              </div>
              <div class="hwc-choice-grid hwc-agent-grid">
                {agentGroups.others.map(renderAgentCard)}
              </div>
            </div>
          </div>
          {agentInstalled ? (
            <>
              {agent === "claude" ? (
                <CreatePaneEndpoint
                  endpoints={endpoints}
                  selected={chosenEndpoint}
                  unavailable={unavailable}
                  disabled={busy || settled}
                  onChange={(next) =>
                    setPicked({ agent, endpoint: next, model: null, effort: null })
                  }
                  onRetry={() => setEndpointsAttempt((attempt) => attempt + 1)}
                />
              ) : null}
              {unavailable ? null : (
                <>
                  <CreatePaneModel
                    agent={agent}
                    candidates={candidates}
                    model={model}
                    labels={endpoint === null ? labels : null}
                    saved={saved}
                    disabled={busy || settled}
                    onChange={(selected) =>
                      setPicked({ agent, endpoint: chosenEndpoint, model: selected, effort: null })
                    }
                    onRetry={models.reload}
                  />
                  {effortless ? null : (
                    <CreatePaneEffort
                      model={model}
                      candidates={effortCandidates}
                      effort={effort}
                      savedEffort={savedEffortFor(model, saved)}
                      disabled={busy || settled}
                      onChange={(next) =>
                        setPicked({
                          agent,
                          endpoint: chosenEndpoint,
                          model: chosenModel,
                          effort: next,
                        })
                      }
                      onRetry={efforts.reload}
                    />
                  )}
                </>
              )}
              {nothingToChoose ? null : (
                <CreatePaneSelect
                  label="システムプロンプト（任意）"
                  noteId="hwc-create-prompt-note"
                  note={prompts === null ? "システムプロンプトを取得できませんでした。" : null}
                  loading={prompts === undefined}
                  value={promptId ?? ""}
                  disabled={busy || settled || prompts === null}
                  onRetry={
                    prompts === null && !busy && !settled
                      ? () => setPromptsAttempt((attempt) => attempt + 1)
                      : undefined
                  }
                  onChange={(value) => setChosenPrompt(value === "" ? null : value)}
                >
                  <option value="">なし</option>
                  {promptChoices.map((prompt) => (
                    <option key={prompt.id} value={prompt.id}>
                      {prompt.name}
                    </option>
                  ))}
                </CreatePaneSelect>
              )}
              {agent === "codex" ? (
                <div class="hwc-create-field hwc-create-toggle">
                  {/* 注記を label の外に置く。読み上げの名前を、選択肢の文言だけにする。 */}
                  <label class="hwc-create-toggle-row">
                    <input
                      type="checkbox"
                      checked={autoReview}
                      disabled={busy || settled}
                      onChange={(event) => setAutoReview(event.currentTarget.checked)}
                    />
                    <span class="hwc-create-label">承認を自動レビューに任せる</span>
                  </label>
                  <span class="hwc-create-note">
                    承認の要求を、人間の代わりに別のレビュアーが判定します。サンドボックスは外れず、危険と判断された操作は止まります。
                  </span>
                </div>
              ) : null}
            </>
          ) : (
            // 1 つも入っていないときだけ、選べるエージェントが無いまま残る。
            <p class="hwc-create-note">
              起動できるエージェントがありません。CLI を入れてください。
            </p>
          )}
        </>
      ) : (
        <p class="hwc-create-note">エージェントを起動せず、シェルだけを作ります。</p>
      )}

      {error === null ? null : (
        <p class="hwc-dialog-error" id="hwc-create-error" role="alert">
          {error}
        </p>
      )}

      <div class="hwc-dialog-actions hwc-create-actions">
        {settled ? (
          <button type="button" class="hwc-dialog-button hwc-dialog-primary" onClick={close}>
            閉じる
          </button>
        ) : (
          <>
            <button
              type="button"
              class="hwc-dialog-button hwc-dialog-cancel"
              disabled={busy}
              onClick={close}
            >
              キャンセル
            </button>
            <button
              type="button"
              class="hwc-dialog-button hwc-dialog-primary"
              disabled={busy || !launchable}
              aria-busy={busy}
              onClick={submit}
            >
              {busy ? (
                <>
                  <span class="hwc-spinner" aria-hidden="true" />
                  {start
                    ? "起動中…"
                    : (target.kind === "tab" || target.kind === "handoff") && mode === "agent"
                      ? "起動中…"
                      : "作成中…"}
                </>
              ) : start ? (
                "起動"
              ) : mode === "agent" ? (
                "作成して起動"
              ) : (
                "作成"
              )}
            </button>
          </>
        )}
      </div>
    </DialogShell>
  );
}
